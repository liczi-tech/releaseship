// The live page in a browser, signed in as mona: what it shows of GitHub. How a person gets there is in login.spec.ts.
import { readFile } from 'node:fs/promises';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import type { BoardConfig } from '../../src/contract.ts';
import { holdBack } from '../fake-github.ts';
import { file, harborShop, INFRA, kustomization, readyShop } from '../fixtures/harbor-shop.ts';
import { FILE, loaded, main, NOW, openShop, row, signIn, type Played, type Shop } from './shop.ts';

interface Live<S extends Played> {
  shop: Shop<S>;
  /** Lets the time pass for GitHub and for the page, which then asks again. */
  pass: (ms: number) => Promise<void>;
}
/**
 * Each test has a shop of its own, with Mona in front of it. Every message in the console fails it: a broken header shows
 * up there. So does a token that goes anywhere but to GitHub and into the request that ends it.
 */
const inFrontOf = <S extends Played>(make: () => S) => base.extend<{ live: Live<S> }>({
  live: [async ({ page, context }, use) => {
    const shop = await openShop(context, make());
    let now = NOW;
    shop.github.now = () => now;
    await page.clock.install({ time: NOW });
    const answer = await page.goto(shop.board);
    expect(answer?.headers()['content-security-policy']).toContain("default-src 'none'");
    await signIn(page);
    await loaded(page);
    await use({ shop: shop as Shop<S>, pass: async (ms) => { now += ms; await page.clock.fastForward(ms); } });
    for (const { url, headers: { authorization = '', ...headers }, body } of await shop.sent()) {
      const { origin, pathname } = new URL(url);
      expect(url + JSON.stringify(headers) + (origin === shop.origin && pathname === '/api/end' ? '' : body)).not.toContain('ghu_');
      expect(authorization === '' || origin === 'https://api.github.com', url).toBe(true);
    }
    await shop.close();
  }, { auto: true }],
});
const test = inFrontOf(harborShop);
/** Catalog, Checkout and Mailer are healthy on test and wait for production. */
const ready = inFrontOf(readyShop);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const short = (commit: string) => commit.slice(0, 7);
const panel = (page: Page) => page.getByRole('complementary', { name: /^To deploy/ });
const pick = (page: Page, name: string) => page.getByRole('checkbox', { name: new RegExp(`^Add ${name} `) });
const approve = (page: Page) => panel(page).getByRole('button', { name: /^Approve and deploy/ });
const grip = (page: Page, name: string) => panel(page).getByRole('button', { name: new RegExp(`^Move ${name}, `) });
const order = (page: Page) => panel(page).locator('[data-app]').evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.app));
/** The line of one app in what was approved. */
const approved = (page: Page, name: string) => panel(page).locator('ul').getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });
/** The line of one release on the page of its app. */
const release = (page: Page, version: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(`^${short(version)}`) }) });
const go = (page: Page, hash: string) => page.evaluate((to) => { location.hash = to; }, hash);
/** Writes another file for the board. */
const write = ({ infra, config }: Played, change: (c: BoardConfig) => void) => { const c = structuredClone(config); change(c); infra.commit({ files: { [FILE]: JSON.stringify(c) } }); };
const cell = (page: Page, name: string, env: 'Test' | 'Production') => row(page, name).getByRole('cell').nth(env === 'Test' ? 1 : 2);
const mark = (page: Page, name: string, env: 'Test' | 'Production', says: string) => cell(page, name, env).getByRole('img', { name: says, exact: true });

test('versions and results from GitHub are on the dashboard and on the page of an app', async ({ page, live }) => {
  const { one, two, three } = live.shop.commits;
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbor Shop');
  await expect(cell(page, 'Catalog', 'Test')).toContainText(three.slice(0, 7));
  await expect(mark(page, 'Catalog', 'Test', 'Healthy')).toBeVisible();
  await expect(cell(page, 'Catalog', 'Production')).toContainText(one.slice(0, 7));
  await expect(cell(page, 'Checkout', 'Production')).toHaveText(`Not known${two.slice(0, 7)} failed`);
  await expect(mark(page, 'Checkout', 'Production', 'Failed')).toBeVisible();
  await expect(cell(page, 'Mailer', 'Production')).toHaveText('1.10No result reported');
  await expect(mark(page, 'Mailer', 'Production', 'Healthy')).toHaveCount(0);

  await row(page, 'Checkout').getByRole('link', { name: 'Checkout', exact: true }).click();
  await expect(main(page)).toContainText(`${two.slice(0, 7)} failed. What runs now is not known.`);
  await expect(main(page)).toContainText('Refunds by order line');
  await expect(main(page)).toContainText('Refunds are paid twice'); // why it is blocked
  await page.getByRole('link', { name: 'Deployments' }).first().click();
  await expect(main(page)).toContainText('oskar');
});

test('what GitHub does not show is named, and never looks healthy', async ({ page }) => {
  for (const [name, reason] of [
    ['Search', 'Version not readable: There is no k8s/test/search/kustomization.yaml on branch trial of harbor-shop/infra.'],
    ['Payments', 'Version not readable: There is no branch gone in harbor-shop/infra.'],
    ['Website', 'Version not readable: GitHub does not show harbor-shop/secret to your account, or it does not exist.'],
  ] as const) {
    await expect(row(page, name)).toContainText(reason);
    for (const env of ['Test', 'Production'] as const) await expect(mark(page, name, env, 'Version not readable')).toBeVisible();
    await expect(row(page, name).getByRole('img', { name: 'Healthy' })).toHaveCount(0);
  }
  await row(page, 'Search').getByRole('link', { name: 'Search', exact: true }).click();
  await expect(main(page)).toContainText('No version found');
  await expect(page.getByRole('table')).toHaveCount(0); // it would be empty
  await page.goBack();
  await row(page, 'Mailer').getByRole('link', { name: 'Mailer', exact: true }).click();
  await expect(main(page)).toContainText('No result for 1.10 on Production: none was found. Argo CD has to report it to GitHub.');
  await expect(main(page)).toContainText('Changes unknown for 0.4.0, 1.10: the image tag names no commit.');
});

test('with an App that may only read, nothing can be approved, rolled back or tried again', async ({ page, live }) => {
  (live.shop.github.installations[0] as any).permissions.actions = 'read';
  await page.reload();
  await expect(main(page)).toContainText('The App lacks a permission for harbor-shop: actions: write. An owner can grant it in the settings of the App.');
  await expect(row(page, 'Catalog')).toContainText('The App may not start this release');
  for (const { id, name } of [{ id: '', name: 'Harbor Shop' }, ...live.shop.config.apps]) {
    await page.evaluate((to) => { location.hash = to ? `#/apps/${to}` : '#/'; }, id);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /list|approve|roll back|back to|(?<!^Check )again|sync/i })).toHaveCount(0); // "Check again" only reads
  }
  await expect(page.getByRole('complementary', { name: /^To deploy/ })).toContainText('Nothing chosen yet');
  expect(live.shop.github.seen.filter((x) => !/^(POST \/graphql \w+|GET \/repos\/.*|POST \/login\/oauth\/access_token|GET \/user(\/installations)?)$/.test(x))).toEqual([]); // it only read
});

test('approve one app: the workflow gets exactly that, and the page follows the run until the new version is there', async ({ page, live }) => {
  const { shop: { github, commits: { one, three } }, pass } = live;
  const panel = page.getByRole('complementary', { name: /^To deploy/ });
  await row(page, 'Catalog').getByRole('checkbox').check();
  await panel.getByRole('button', { name: 'Approve and deploy 1 app' }).click();
  await expect(panel).toContainText('Pipeline checks');
  expect(github.dispatched).toEqual([{ ref: 'trial', inputs: { app: 'catalog', several: `catalog@${three}`, in_order: 'false', seen: `catalog@${one}`, block: '', dry_run: 'false' } }]);
  github.step(3);
  await pass(10_000);
  await expect(panel.getByRole('link', { name: 'Open in GitHub' })).toHaveAttribute('href', /^https:\/\/github\.com\/harbor-shop\/infra\/actions\/runs\/1001\/job\/\d+$/);
  await expect(row(page, 'Catalog').getByRole('checkbox')).toHaveCount(0);
  github.finish();
  await pass(10_000);
  await expect(panel).toContainText('Runs on Production');
  await expect(cell(page, 'Catalog', 'Production')).toContainText(three.slice(0, 7));
  await expect(mark(page, 'Catalog', 'Production', 'Healthy')).toBeVisible();
  expect(github.dispatched).toHaveLength(1);
});

test('a GitHub that fails keeps the old data with its age, and the next good read replaces it', async ({ page, live }) => {
  const { shop: { github, infra, commits: { one, three }, expected }, pass } = live;
  await expect(cell(page, 'Catalog', 'Production')).toContainText(one.slice(0, 7));
  await expect(main(page)).not.toContainText('What you see was read');
  infra.commit({ branch: 'trial', files: { [file('prod', 'catalog')]: kustomization({ catalog: `sha-${three}` }) } });
  github.instead = () => new Response('', { status: 500 });
  expected.push(/status of 500/); // the browser reports the answer of GitHub
  await pass(5 * 60_000);
  await expect(main(page)).toContainText('GitHub did not answer as expected. Try again in a minute.What you see was read 5 min ago.');
  await expect(cell(page, 'Catalog', 'Production')).toContainText(one.slice(0, 7));
  await expect(mark(page, 'Catalog', 'Production', 'Healthy')).toBeVisible();

  github.instead = () => undefined;
  await pass(6_000); // it waits 5 seconds after the last read
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect(cell(page, 'Catalog', 'Production')).toHaveText(`${three.slice(0, 7)}No result reported`);
  await expect(main(page)).not.toContainText('What you see was read');
});

test('with few requests left the page says that it reads less often', async ({ page, live: { shop: { github } } }) => {
  await expect(page.getByRole('table')).toBeVisible();
  await expect(main(page)).not.toContainText('Few requests');
  github.left.graphql = 900;
  await page.reload();
  await expect(main(page)).toContainText('Few requests to GitHub are left for your account this hour, so the board reads every 5 minutes instead of every minute.');
  await expect(page.getByRole('table')).toBeVisible();
});

test('when the first read fails the page says why, and shows nothing as known', async ({ page, live }) => {
  live.shop.github.instead = (what) => (what.startsWith('POST /graphql') ? new Response('', { status: 401 }) : undefined);
  live.shop.expected.push(/status of 401/);
  await page.reload();
  await expect(main(page)).toContainText('GitHub does not show this to your account, or it does not exist.'); // GitHub still knows the person, so it is a permission
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
  await expect(page.getByRole('banner')).toContainText('Signed in as mona');
});

test('the board of a branch says so on every page, and another board has nothing of this one', async ({ page, live }) => {
  const { shop: { infra, config, origin } } = live;
  infra.commit({ branch: 'trial/release-demo', files: { [FILE]: JSON.stringify({ ...config, title: 'The trial' }) } });
  await expect(main(page).getByText('harbor-shop/infra', { exact: true })).toBeVisible();
  await page.goto(`${origin}/?board=harbor-shop/infra&branch=trial/release-demo`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The trial');
  for (const to of ['#/apps/checkout', '#/deployments', '#/']) {
    await page.evaluate((hash) => { location.hash = hash; }, to);
    await expect(main(page).getByText('harbor-shop/infra, branch trial/release-demo', { exact: true })).toBeVisible();
  }
  await page.goto(`${origin}/?board=harbor-shop/none`);
  await expect(main(page)).toContainText('There is no board in harbor-shop/none, or GitHub does not show it to you.');
  await expect(main(page)).not.toContainText(/trial|Checkout/i);
  await page.getByRole('textbox', { name: 'Repository with the board' }).fill('harbor-shop/infra');
  await page.getByRole('button', { name: 'Open' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbor Shop');
  expect(page.url()).toBe(`${origin}/?board=harbor-shop/infra`);
});

test('at 360 px, in light and dark, no page is wider than the window and "Made by Liczi Tech" is there and covers nothing', async ({ page, live }) => {
  const maker = page.getByRole('link', { name: 'Liczi Tech' });
  await pick(page, 'Catalog').check(); // the list lies over the page here
  for (const [width, colorScheme] of [[360, 'light'], [360, 'dark'], [1280, 'light']] as const) {
    await page.setViewportSize({ width, height: 740 });
    await page.emulateMedia({ colorScheme });
    for (const { id, name } of [{ id: '', name: 'Harbor Shop' }, ...live.shop.config.apps]) {
      await go(page, id ? `#/apps/${id}` : '#/');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(width);
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await expect(maker).toHaveCount(1);
      const [made, list] = [(await maker.boundingBox())!, (await panel(page).boundingBox())!];
      expect(made.y >= list.y + list.height || made.y + made.height <= list.y || made.x + made.width <= list.x, `${name} ${width}`).toBe(true);
      expect(await maker.evaluate((a) => { const { x, y, width: w, height: h } = a.getBoundingClientRect(); return document.elementFromPoint(x + w / 2, y + h / 2) === a; }), `${name} ${width}: it can be clicked`).toBe(true);
    }
  }
});

// ---- the way of a release. Every line of step 1 in docs/tasks/05-live-end-to-end.md is a test in this file.
ready('an app without a result on test cannot be added, and the page says why', async ({ page, live: { shop: { infra, shop }, pass } }) => {
  await expect(pick(page, 'Catalog')).toBeVisible();
  const latest = shop.commit({ message: 'Latest', files: { 'services/catalog/a.ts': 'Latest' } });
  infra.commit({ files: { [file('test', 'catalog')]: kustomization({ catalog: `sha-${latest}` }) } }); // Argo CD says nothing about it
  await pass(MINUTE);
  await expect(row(page, 'Catalog')).toContainText(`${short(latest)} has no result on Test yet`);
  await expect(pick(page, 'Catalog')).toHaveCount(0);
  await expect(pick(page, 'Checkout')).toBeVisible();
  await go(page, '#/apps/catalog');
  await expect(release(page, latest)).toContainText('No result on Test yet');
  await expect(release(page, latest).getByRole('button')).toHaveCount(0);
});

ready('an app that is only shown and one that goes out by tag: what waits, the manual step, and no checkbox', async ({ page, live: { shop, pass } }) => {
  await expect(pick(page, 'Catalog')).toBeVisible();
  write(shop, (c) => {
    c.targets.tags = { type: 'tag', repo: INFRA, prefix: 'v' };
    c.apps.find((a) => a.id === 'catalog')!.target = null;
    c.apps.find((a) => a.id === 'checkout')!.target = 'tags';
  });
  await pass(MINUTE);
  for (const [name, why] of [['Catalog', 'Goes to production another way'], ['Checkout', 'Releases by tag are not built yet']] as const) {
    await expect(row(page, name)).toContainText(`1 release ${why}`);
    await expect(row(page, name).getByRole('checkbox')).toHaveCount(0);
  }
  await expect(pick(page, 'Mailer')).toBeVisible();
  await go(page, '#/apps/catalog');
  await expect(main(page)).toContainText('1 release waits for Production. The board only shows this app.');
  await expect(page.getByRole('button', { name: /list|roll back/i })).toHaveCount(0);
  await go(page, '#/apps/checkout');
  await expect(main(page)).toContainText(`1 release waits for Production.Push a new tag that starts with v to ${INFRA}, on this commit${shop.commits.next}`);
  await expect(page.getByRole('button', { name: /list|roll back/i })).toHaveCount(0);
});

ready('add two, order them, approve: both go through, one after the other, and the dashboard shows them without a reload', async ({ page, live: { shop: { github, commits: { now, next } }, pass } }) => {
  await page.evaluate(() => { (window as any).samePage = true; });
  await pick(page, 'Catalog').check();
  await pick(page, 'Checkout').check();
  await panel(page).getByRole('button', { name: 'Move Checkout up' }).click();
  await expect.poll(() => order(page)).toEqual(['checkout', 'catalog']);
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
  expect(github.dispatched).toEqual([{ ref: 'main', inputs: { app: 'checkout', several: `checkout@${next}, catalog@${next}`, in_order: 'true', seen: `checkout@${now}, catalog@${now}`, block: '', dry_run: 'false' } }]);
  github.step(3);
  await pass(10_000);
  await expect(approved(page, 'Checkout')).toContainText('The workflow is working on it. Nothing new in Git yet');
  await expect(approved(page, 'Catalog')).toContainText('Waits for Checkout');
  github.finish();
  await pass(10_000);
  for (const name of ['Checkout', 'Catalog']) {
    await expect(approved(page, name)).toContainText('Runs on Production');
    await expect(cell(page, name, 'Production')).toContainText(short(next));
    await expect(mark(page, name, 'Production', 'Healthy')).toBeVisible();
  }
  await expect(cell(page, 'Mailer', 'Production')).toContainText(short(now));
  expect(await page.evaluate(() => (window as any).samePage)).toBe(true);
  expect(github.dispatched).toHaveLength(1);
});

ready('three in an order and the second fails: the third is back in the list, and nothing claims what runs for the second', async ({ page, live: { shop: { github, commits: { now, next } }, pass } }) => {
  for (const name of ['Catalog', 'Checkout', 'Mailer']) await pick(page, name).check();
  await panel(page).getByRole('button', { name: 'In this order' }).click();
  github.failing.add('checkout');
  await approve(page).click();
  await expect(approved(page, 'Mailer')).toContainText('Pipeline checks');
  github.finish();
  await pass(10_000);
  await expect(approved(page, 'Catalog')).toContainText('Runs on Production');
  await expect(approved(page, 'Checkout')).toContainText('Failed. What runs now is not known.');
  await expect(approved(page, 'Checkout')).toContainText(`checkout FAILED: Argo CD reports a failure for sha-${next}`);
  await expect(panel(page)).toContainText('1 app after it did not start and is back in the list.');
  await expect.poll(() => order(page)).toEqual(['mailer']);
  await expect(cell(page, 'Checkout', 'Production')).toHaveText(`Not known${short(next)} failed`);
  await expect(cell(page, 'Mailer', 'Production')).toContainText(short(now));
  await go(page, '#/apps/checkout');
  await expect(main(page)).toContainText(`${short(next)} failed. What runs now is not known.`);
  await expect(main(page)).not.toContainText(/still runs|Running now/);
  await go(page, '#/deployments');
  await expect(main(page).getByRole('listitem').filter({ hasText: 'Checkout' }).filter({ hasText: 'Running now' })).toHaveCount(0);
  expect(github.dispatched).toHaveLength(1);
});

ready('a rollback with a block and a reason: the workflow gets both, and the version is blocked, with a link instead of a button', async ({ page, live: { shop: { github, commits: { before, now } }, pass } }) => {
  await go(page, '#/apps/checkout');
  await page.getByRole('button', { name: `Roll back Checkout to ${short(before)}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Roll back Checkout' });
  await dialog.getByRole('checkbox', { name: /^Block / }).check();
  await dialog.getByRole('textbox', { name: 'Reason for blocking' }).fill('Refunds are paid twice');
  await dialog.getByRole('button', { name: `Roll back to ${short(before)}` }).click();
  await expect(dialog).toBeHidden();
  expect(github.dispatched.map((d) => d.inputs)).toEqual([{ app: 'checkout', several: `checkout@${before}`, in_order: 'false', seen: `checkout@${now}`, block: 'Refunds are paid twice', dry_run: 'false' }]);
  github.finish();
  await pass(10_000);
  await expect(release(page, before)).toContainText('Running now');
  await expect(release(page, now)).toContainText('BlockedRefunds are paid twice');
  await expect(release(page, now).getByRole('link', { name: `Unblock ${short(now)} in GitHub` })).toHaveAttribute('href', `https://github.com/${INFRA}/blob/main/k8s/blocked.yaml`);
  await expect(page.getByRole('button', { name: /^Unblock/ })).toHaveCount(0);
});

ready('a rollback starts while the same app is still deploying', async ({ page, live: { shop: { github, commits: { before, next } }, pass } }) => {
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
  github.step(4); // it is written, and Argo CD is at it
  await pass(MINUTE);
  await go(page, '#/apps/checkout');
  await expect(bar(page.getByRole('list', { name: 'The way to Production' }))).toHaveAccessibleName('Part 4 of 5: Argo CD deploys');
  await page.getByRole('button', { name: `Roll back Checkout to ${short(before)}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: `Roll back to ${short(before)}` }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(github.dispatched.map((d) => [d.inputs.several, d.inputs.seen])).toEqual([[`checkout@${next}`, expect.any(String)], [`checkout@${before}`, `checkout@${next}`]]);
  github.finish();
  await pass(10_000);
  await expect(release(page, before)).toContainText('Running now');
});

ready('the workflow refuses with two sentences: both are on the page, and the list is back', async ({ page, live: { shop: { github, set, commits: { before } }, pass } }) => {
  await pick(page, 'Catalog').check();
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
  await expect(approve(page)).toHaveCount(0);
  set('prod', before, ['catalog', 'checkout']); // before the workflow looked
  github.finish();
  await pass(10_000);
  await expect(panel(page)).toContainText('The workflow refused the list');
  for (const app of ['catalog', 'checkout']) await expect(panel(page)).toContainText(`Refused: ${app} changed on prod since this run started: it runs sha-${before}. Look again`);
  await expect(panel(page)).toContainText('2 apps are back in the list.');
  await expect.poll(() => order(page)).toEqual(['catalog', 'checkout']);
  await expect(cell(page, 'Catalog', 'Production')).toContainText(short(before));
  expect(github.dispatched).toHaveLength(1);
});

ready('somebody changed production in between: the page says so, shows the new version, and starts nothing', async ({ page, live: { shop: { github, set, commits: { before, now } } } }) => {
  await pick(page, 'Checkout').check();
  await expect(cell(page, 'Checkout', 'Production')).toContainText(short(now));
  set('prod', before, ['checkout']);
  await approve(page).click();
  await expect(panel(page)).toContainText(`Git now asks for Checkout ${short(before)}. Look at the board again before you release.`);
  await expect(cell(page, 'Checkout', 'Production')).toContainText(short(before));
  expect(github.dispatched).toEqual([]);
});

ready('the answer is lost: look in GitHub, the app is held after one start, and a rollback needs a confirmation', async ({ page, live: { shop: { github, expected, commits: { before } }, pass } }) => {
  await pick(page, 'Checkout').check();
  await page.clock.pauseAt(NOW + MINUTE); // or the next read, 5 seconds later, finds the run
  github.losesAnswers = true;
  expected.push(/ERR_FAILED/);
  await approve(page).click();
  await expect(panel(page)).toContainText('so it may have started. Look in GitHub first.');
  await expect(panel(page).getByRole('link', { name: 'Look in GitHub first' })).toHaveAttribute('href', `https://github.com/${INFRA}/actions/workflows/promote.yml`);
  await expect(row(page, 'Checkout').getByRole('checkbox')).toHaveCount(0);
  await expect(approve(page)).toHaveCount(0);
  expect(github.dispatched).toHaveLength(1);

  github.losesAnswers = false;
  await go(page, '#/apps/checkout');
  await page.getByRole('button', { name: `Roll back Checkout to ${short(before)}` }).click();
  const dialog = page.getByRole('dialog');
  const send = dialog.getByRole('button', { name: `Roll back to ${short(before)}` });
  await send.click();
  await expect(dialog).toBeVisible();
  expect(github.dispatched).toHaveLength(1);
  const sure = dialog.getByRole('checkbox', { name: /^Start this anyway/ });
  await expect(sure).toBeFocused(); // the browser asks for it
  await dialog.getByRole('checkbox', { name: /^Block / }).check();
  const reason = dialog.getByRole('textbox', { name: 'Reason for blocking' });
  await reason.press('Enter');
  await expect(reason).toBeFocused(); // Enter in a field does not even ask
  await sure.check();
  await sure.press('Enter');
  await page.waitForTimeout(300);
  await expect(send).toBeEnabled({ timeout: 2_000 });
  expect(github.dispatched).toHaveLength(1);
  await send.click();
  await expect(dialog).toBeHidden();
  expect(github.dispatched.map((d) => d.inputs.several.split('@')[1]).at(-1)).toBe(before);
  expect(github.dispatched).toHaveLength(2);

  await pass(10_000); // now the first run is found
  await expect(panel(page)).not.toContainText('may have started');
});

ready('a row is dragged, or the focus is in the search field, while new data arrives: neither is lost', async ({ page, live: { shop: { set, commits: { before, next } }, pass } }) => {
  for (const name of ['Catalog', 'Checkout', 'Mailer']) await pick(page, name).check();
  const [from, to] = [(await grip(page, 'Catalog').boundingBox())!, (await grip(page, 'Mailer').boundingBox())!];
  const x = from.x + from.width / 2;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, to.y + to.height / 2, { steps: 8 });
  const held = (await grip(page, 'Catalog').boundingBox())!.y;
  expect(held).toBeGreaterThan(from.y + 40);
  set('prod', next, ['checkout']); // somebody else released it, so it leaves the list
  await pass(MINUTE);
  await expect(cell(page, 'Checkout', 'Production')).toContainText(short(next)); // the new data is there
  expect((await grip(page, 'Catalog').boundingBox())!.y).toBe(held);
  expect(await order(page)).toEqual(['catalog', 'checkout', 'mailer']);
  await page.mouse.up();
  await expect.poll(() => order(page)).toEqual(['mailer', 'catalog']);

  const find = page.getByRole('searchbox', { name: 'Find an app' });
  await find.click();
  await page.keyboard.type('ck');
  await page.keyboard.press('ArrowLeft');
  set('prod', before, ['checkout']);
  await pass(MINUTE);
  await expect(cell(page, 'Checkout', 'Production')).toContainText(short(before));
  await expect(find).toBeFocused();
  await page.keyboard.type('e');
  await expect(find).toHaveValue('cek');
});

ready('a trial says so on every page and sends dry_run; when somebody ends it while the list is open, the approval is refused', async ({ page, live: { shop, pass } }) => {
  const { github, commits: { now } } = shop;
  write(shop, (c) => { c.dryRun = true; });
  await pass(MINUTE);
  for (const to of ['#/apps/checkout', '#/deployments', '#/']) {
    await go(page, to);
    await expect(main(page).getByText('Trial: nothing is deployed', { exact: true })).toBeVisible();
  }
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
  expect(github.dispatched.map((d) => d.inputs.dry_run)).toEqual(['true']);
  github.finish();
  await pass(10_000);
  await expect(panel(page)).toContainText('Trial: the workflow accepted the list, and nothing was deployed.');
  await expect.poll(() => order(page)).toEqual(['checkout']);
  await expect(cell(page, 'Checkout', 'Production')).toContainText(short(now));

  write(shop, () => {});
  await approve(page).click();
  await expect(panel(page)).toContainText('The file of the board changed since you looked, for example what is released and how. Look at the board again before you release.');
  await expect(panel(page)).toContainText('The trial is over: what you approve from now on is deployed. The list was emptied, so choose again.');
  await expect(main(page)).not.toContainText('Trial: nothing is deployed');
  await expect(approve(page)).toHaveCount(0); // the list is empty: nothing goes out for real with the next click
  expect(github.dispatched).toHaveLength(1);
});

ready('the first read takes long: the page says that it is still reading', async ({ page, live: { shop: { github } } }) => {
  let done = () => {};
  const wait = new Promise<undefined>((resolve) => { done = () => resolve(undefined); });
  await expect(page.getByRole('table')).toBeVisible();
  github.instead = (what) => (what.startsWith('POST /graphql') ? wait : undefined);
  await page.reload();
  await expect(main(page)).toContainText('Reading what runs now…');
  await expect(page.getByRole('table')).toHaveCount(0);
  done();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(main(page)).not.toContainText('Reading what runs now');
});

ready('the 8 hours end while a release is running: the page says so, and after a new sign-in the run is still there', async ({ page, live: { shop: { github, commits: { next } }, pass } }) => {
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
  github.step(3);
  await pass(8 * HOUR);
  await expect(main(page)).toContainText('Your sign-in has ended. Sign in again.What you see was read');
  await signIn(page);
  await expect(approved(page, 'Checkout')).toContainText('The workflow is working on it. Nothing new in Git yet');
  await expect(pick(page, 'Checkout')).toHaveCount(0);
  github.finish();
  await pass(10_000);
  await expect(approved(page, 'Checkout')).toContainText('Runs on Production');
  await expect(cell(page, 'Checkout', 'Production')).toContainText(short(next));
  expect(github.dispatched).toHaveLength(1);
});

ready('a reload during a release: still signed in, and the run is there again with its apps', async ({ page, live: { shop: { github }, pass } }) => {
  await pick(page, 'Catalog').check();
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
  github.step(3);
  await page.reload();
  await expect(page.getByRole('banner')).toContainText('Signed in as mona');
  for (const name of ['Catalog', 'Checkout']) {
    await expect(approved(page, name)).toContainText('The workflow is working on it. Nothing new in Git yet');
    await expect(pick(page, name)).toHaveCount(0);
  }
  github.finish();
  await pass(10_000);
  for (const name of ['Catalog', 'Checkout']) await expect(approved(page, name)).toContainText('Runs on Production');
  expect(github.dispatched).toHaveLength(1);
});

ready('two people approve the same app at the same moment: one goes out, and the other page says why not', async ({ page, browser, live: { shop, pass } }) => {
  const { github, commits: { next } } = shop;
  const latest = shop.shop.commit({ message: 'Latest', files: { 'services/checkout/a.ts': 'Latest' } });
  shop.set('test', latest, ['checkout']);
  const context = await browser.newContext();
  await shop.join(context);
  const other = await context.newPage();
  await other.clock.install({ time: NOW });
  await other.goto(shop.board);
  await signIn(other, 'hubert');
  await go(other, '#/apps/checkout');
  await other.getByRole('button', { name: `Add to the list: Checkout ${short(next)}` }).click();
  await pass(MINUTE);
  await page.getByRole('checkbox', { name: `Add Checkout ${short(latest)} to the list` }).check();

  // Both starts leave before GitHub has either.
  let both = () => {};
  const wait = new Promise<undefined>((done) => { both = () => done(undefined); });
  let sent = 0;
  github.instead = (what) => { if (!what.endsWith('/dispatches')) return undefined; if (++sent === 2) both(); return wait; };
  await Promise.all([approve(page).click(), approve(other).click()]);
  await expect.poll(() => github.runs.length).toBe(2);
  const mine = github.runs.filter((r) => r.actor.login === 'mona');
  github.finish(mine);
  github.finish();
  await pass(10_000);
  await other.clock.fastForward(10_000);
  await expect(approved(page, 'Checkout')).toContainText('Runs on Production');
  await expect(panel(other)).toContainText('The workflow refused the list');
  await expect(panel(other)).toContainText(`Refused: checkout changed on prod since this run started: it runs sha-${latest}. Look again`);
  await go(page, '#/');
  await go(other, '#/');
  for (const one of [page, other]) await expect(cell(one, 'Checkout', 'Production')).toContainText(short(latest));
  expect(shop.infra.log(shop.infra.branches.main!).filter((c) => c.message.startsWith('Release '))).toHaveLength(1);
  await context.close();
});

ready('signing in as a second person: nothing of the first one is left, neither data nor list', async ({ page, live: { shop: { github, board } } }) => {
  await pick(page, 'Checkout').check();
  await page.getByRole('searchbox').fill('Check');
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
  github.finish();
  await pick(page, 'Checkout').waitFor({ state: 'detached' });
  await page.getByRole('searchbox').fill('');
  await pick(page, 'Mailer').check();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(main(page)).toContainText('You are signed out.');
  await signIn(page, 'hubert');
  await expect(row(page, 'Mailer')).toBeVisible();
  await expect(panel(page)).toContainText('Nothing chosen yet');
  await expect(pick(page, 'Mailer')).not.toBeChecked();
  await expect(page.getByText('mona')).toHaveCount(0);
  // The next one may not even see the repository.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(() => github.tokens.size).toBe(0);
  github.people.mona!.hidden.add(INFRA);
  await signIn(page);
  await expect(main(page)).toContainText(`There is no board in ${INFRA}, or GitHub does not show it to you.`);
  expect(page.url()).toBe(board);
  expect(await page.evaluate(() => document.documentElement.outerHTML + JSON.stringify({ ...sessionStorage, ...localStorage }))).not.toMatch(/hubert|Harbor Shop|Mailer|Checkout/);
});

ready('somebody without write access approves: GitHub refused, and nothing started', async ({ page, live: { shop: { github, expected, commits: { now } } } }) => {
  github.people.mona!.readOnly = true;
  expected.push(/status of 403/);
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect(panel(page)).toContainText(`GitHub refused the start. Either you have no write access to ${INFRA}, or the App lacks "Actions: write" or is not installed there. Nothing was started.`);
  await expect.poll(() => order(page)).toEqual(['checkout']);
  await expect(cell(page, 'Checkout', 'Production')).toContainText(short(now));
  expect([github.dispatched.length, github.runs]).toEqual([1, []]);
});

ready('with the keyboard only: from the dashboard to an approved list in an order', async ({ page, live: { shop: { github, commits: { next } }, pass } }) => {
  await expect(page.getByRole('table')).toBeVisible();
  const tabTo = async (goal: ReturnType<typeof pick>) => {
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab');
      if (await goal.evaluate((el) => el === document.activeElement)) return;
    }
    throw new Error('Tab does not lead there');
  };
  await tabTo(pick(page, 'Catalog'));
  await page.keyboard.press('Space');
  await tabTo(pick(page, 'Checkout'));
  await page.keyboard.press('Space');
  await tabTo(grip(page, 'Checkout'));
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => order(page)).toEqual(['checkout', 'catalog']);
  await expect(page.getByRole('status')).toHaveText('Checkout is now 1 of 2. Apps deploy in this order.');
  await tabTo(approve(page));
  await page.keyboard.press('Enter');
  await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
  expect(github.dispatched.map((d) => [d.inputs.several, d.inputs.in_order])).toEqual([[`checkout@${next}, catalog@${next}`, 'true']]);
  await expect(panel(page).getByRole('heading', { level: 2 })).toBeFocused(); // the button is gone
  github.finish();
  await pass(10_000);
  await expect(page.getByRole('status')).toContainText(`Checkout ${short(next)} runs on Production`);
});

// ---- one press does one thing: what it opens, moves or redraws is not pressed by the same key or double click.
/** A key that is held down, as the browser reports it: pressed again and again, and not let go yet. */
const hold = async (page: Page, key: string) => { for (let i = 0; i < 6; i++) { await page.keyboard.down(key); await page.waitForTimeout(60); } };
/** A double click whose second click comes `after` something. Both land on the same place, whatever is there by then. */
async function clickTwice(page: Page, on: Locator, after: (at: { x: number; y: number }) => Promise<void>) {
  const box = (await on.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.click(at.x, at.y);
  await after(at);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
}
const liesAt = (what: Locator, at: { x: number; y: number }) => what.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), at);

interface Way { from: string; hash: string; opens: RegExp; confirms: RegExp; /** How the newest version went to production before. */ next?: 'SUCCESS' | 'FAILURE' }
const WAYS: Way[] = [
  { from: 'the row of a release', hash: '#/apps/checkout', opens: /^Roll back Checkout to/, confirms: /^Roll back to/ },
  { from: 'the card of production, with a choice of versions', hash: '#/apps/checkout', opens: /^Roll back Checkout$/, confirms: /^Roll back to/, next: 'SUCCESS' },
  { from: '"Try again…"', hash: '#/apps/checkout', opens: /^Try again… Checkout/, confirms: /^Deploy .* again$/, next: 'FAILURE' },
  { from: 'Deployments', hash: '#/deployments', opens: /^Roll back Checkout to/, confirms: /^Roll back to/ },
];
for (const { from, hash, opens, confirms, next } of WAYS) {
  ready(`holding Enter opens the dialog and does not answer it: ${from}`, async ({ page, live: { shop: { github, set, commits }, pass } }) => {
    if (next) { set('prod', commits.next, ['checkout'], next); await pass(MINUTE); await expect(cell(page, 'Checkout', 'Production')).toContainText(short(commits.next)); }
    await go(page, hash);
    await page.getByRole('button', { name: opens }).focus();
    await hold(page, 'Enter');
    const dialog = page.getByRole('dialog');
    const confirm = dialog.getByRole('button', { name: confirms });
    await expect(confirm).toBeEnabled({ timeout: 2_000 }); // it is disabled while it sends, and gone after that
    await page.keyboard.up('Enter');
    await expect(confirm).toBeEnabled();
    expect(github.dispatched).toEqual([]);
    await expect(next === 'SUCCESS' ? dialog.getByRole('combobox') : confirm).toBeFocused();
    await confirm.press('Enter');
    await expect(dialog).toBeHidden();
    expect(github.dispatched).toHaveLength(1);
  });
}

for (const by of ['Tab and Enter', 'a click'] as const) {
  ready(`Enter in a field of the dialog starts nothing, only its button does: ${by}`, async ({ page, live: { shop: { github, set, commits: { before, now, next } }, pass } }) => {
    set('prod', next, ['checkout'], 'SUCCESS'); // so there are two versions to go back to
    await pass(MINUTE);
    await expect(cell(page, 'Checkout', 'Production')).toContainText(short(next));
    await go(page, '#/apps/checkout');
    const opener = page.getByRole('button', { name: /^Roll back Checkout$/ });
    await opener.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Roll back Checkout' });
    const choice = dialog.getByRole('combobox', { name: 'Version to go back to' });
    const block = dialog.getByRole('checkbox', { name: /^Block / });
    const reason = dialog.getByRole('textbox', { name: 'Reason for blocking' });
    const confirm = dialog.getByRole('button', { name: /^Roll back to/ });
    const enterDoesNothing = async (field: Locator) => {
      await expect(field).toBeFocused();
      await page.keyboard.press('Enter');
      await page.waitForTimeout(300); // a start would be on its way by now
      await expect(confirm).toBeEnabled({ timeout: 2_000 }); // it is disabled while it sends, and gone after that
      await expect(field).toBeFocused();
      expect(github.dispatched).toEqual([]);
      if (await field.evaluate((el) => el.matches(':open'))) await page.keyboard.press('Escape'); // on Linux Enter opens the list of the choice
    };
    await expect(choice).toHaveValue(now);
    await enterDoesNothing(choice);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(opener).toBeFocused();
    await opener.press('Enter');
    await expect(choice).toBeFocused();

    // On a Mac the arrow opens a list of the system, which gets no keys from a test. Typing chooses there without opening it.
    if (process.platform === 'darwin') await page.keyboard.type(short(before));
    else await page.keyboard.press('ArrowDown');
    await expect(choice).toHaveValue(before);
    await enterDoesNothing(choice);
    await page.keyboard.press('Tab');
    await enterDoesNothing(block);
    await expect(block).not.toBeChecked();
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Refunds are paid twice');
    await enterDoesNothing(reason);

    if (by === 'a click') await confirm.click();
    else {
      for (const button of [dialog.getByRole('link', { name: 'the file with the blocked versions' }), dialog.getByRole('button', { name: 'Cancel' }), confirm]) { await page.keyboard.press('Tab'); await expect(button).toBeFocused(); }
      await page.keyboard.press('Enter');
    }
    await expect(dialog).toBeHidden();
    expect(github.dispatched.map((d) => [d.inputs.several, d.inputs.block])).toEqual([[`checkout@${before}`, 'Refunds are paid twice']]);
  });
}

ready('holding Enter on "Cancel" closes the dialog, and does not open and answer it again', async ({ page, live: { shop: { github } } }) => {
  await go(page, '#/apps/checkout');
  const opener = page.getByRole('button', { name: /^Roll back Checkout to/ });
  await opener.press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).focus();
  await hold(page, 'Enter');
  await page.keyboard.up('Enter');
  await expect(opener).toBeFocused({ timeout: 2_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(github.dispatched).toEqual([]);
});

ready('holding Enter or Space on "Approve and deploy" starts the list once, and Space on "Roll back…" only opens the dialog', async ({ page, live: { shop: { github } } }) => {
  for (const [n, key, name] of [[1, 'Enter', 'Catalog'], [2, 'Space', 'Mailer']] as const) {
    await pick(page, name).check();
    await approve(page).focus();
    await hold(page, key);
    await page.keyboard.up(key);
    await expect(approved(page, name)).toContainText('Pipeline checks');
    expect(github.dispatched).toHaveLength(n);
  }
  await go(page, '#/apps/checkout');
  await page.getByRole('button', { name: /^Roll back Checkout to/ }).focus();
  await hold(page, 'Space');
  await page.keyboard.up('Space');
  await expect(page.getByRole('dialog').getByRole('button', { name: /^Roll back to/ })).toBeEnabled();
  expect(github.dispatched).toHaveLength(2);
});

ready('a double click on "Roll back…" does not answer the dialog that opens under the pointer', async ({ page, live: { shop: { github } } }) => {
  await go(page, '#/apps/checkout');
  const opener = page.getByRole('button', { name: /^Roll back Checkout to/ });
  const confirm = page.getByRole('dialog').getByRole('button', { name: /^Roll back to/ });
  const middle = async (of: Locator) => { const { y, height } = (await of.boundingBox())!; return y + height / 2; };
  const row = await middle(opener);
  await opener.press('Enter');
  const apart = row - await middle(confirm);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: Math.round(800 + 2 * apart) }); // the dialog is in the middle of the window
  await clickTwice(page, opener, async (at) => {
    await expect(confirm).toBeVisible();
    expect(await liesAt(confirm, at), 'the button is under the pointer').toBe(true);
  });
  await expect(confirm).toBeEnabled({ timeout: 2_000 });
  expect(github.dispatched).toEqual([]);
  await confirm.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(github.dispatched).toHaveLength(1);
});

ready('a double click on "Approve and deploy": when the first one is refused, the second does not approve what is new on the screen', async ({ page, live: { shop: { github, set, commits: { before } } } }) => {
  await page.setViewportSize({ width: 1000, height: 500 }); // the list stands on the lower edge here, so its button stays where it is
  await pick(page, 'Checkout').check();
  await panel(page).getByRole('button', { name: 'Review' }).click();
  set('prod', before, ['checkout']);
  await clickTwice(page, approve(page), async (at) => {
    await expect(panel(page)).toContainText('Look at the board again before you release.');
    await expect(approve(page)).toBeEnabled();
    expect(await liesAt(approve(page), at), 'the button is under the pointer').toBe(true);
  });
  await expect(approve(page)).toBeEnabled({ timeout: 2_000 });
  expect(github.dispatched).toEqual([]);
});

ready('a double click on "Remove" takes out one app, and not the one that moves up', async ({ page }) => {
  for (const name of ['Catalog', 'Checkout', 'Mailer']) await pick(page, name).check();
  await clickTwice(page, panel(page).getByRole('button', { name: 'Remove Catalog' }), () => expect.poll(() => order(page)).toEqual(['checkout', 'mailer']));
  await expect(page.getByRole('status')).toHaveText('Catalog removed from the list');
  expect(await order(page)).toEqual(['checkout', 'mailer']);
});

ready('the board of the example, and GitHub shows none of its repositories: every app says what cannot be read', async ({ page, live: { shop: { github, origin, expected } } }) => {
  const example: BoardConfig = JSON.parse(await readFile(new URL('../../examples/harbor-shop/.github/releaseship.json', import.meta.url), 'utf8'));
  for (const repo of new Set(example.apps.flatMap((a) => [a.repo, ...Object.values(a.versions).map((v) => v.repo)]))) github.people.mona!.hidden.add(repo);
  await page.goto(`${origin}/?board=${INFRA}`);
  await expect(main(page)).toContainText(`There is no board in ${INFRA}, or GitHub does not show it to you.`);
  await expect(page.getByRole('table')).toHaveCount(0);

  // The same file where the person can read it. A board starts only workflows beside its file, so the target moves too.
  example.targets.cluster!.repo = 'harbor-shop/board';
  github.repo('harbor-shop/board').commit({ files: { [FILE]: JSON.stringify(example) } });
  expected.push(/status of 404/); // its workflow is not there either
  await page.goto(`${origin}/?board=harbor-shop/board`);
  await expect(main(page)).toContainText('Runs are not visible for promote.yml: GitHub does not show this to your account, or it does not exist.');
  await expect(main(page)).toContainText('Blocked versions are not known for "cluster": k8s/blocked.yaml on branch main of harbor-shop/board cannot be read.');
  const shipped = example.apps.filter((a) => a.versions.prod);
  expect(shipped.length).toBeGreaterThan(9);
  for (const { name, versions } of shipped) {
    await expect(row(page, name)).toContainText(`Version not readable: GitHub does not show ${versions.prod!.repo} to your account, or it does not exist.`);
    await expect(row(page, name).getByRole('checkbox')).toHaveCount(0);
  }
  await expect(page.getByRole('img', { name: 'Healthy' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: /^Production/ })).toContainText(`0 healthy, ${shipped.length} not known`);
});

ready('a release from last evening, opened in the morning: what became of it is there, and nothing else claims a failure', async ({ page, live: { shop: { github, commits: { now, next } }, pass } }) => {
  const start = (app: string) => github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app, several: `${app}@${next}`, in_order: 'false', seen: `${app}@${now}`, block: '', dry_run: 'false' } }, github.people.hubert!);
  start('catalog');
  github.failing.add('checkout');
  start('checkout');
  await page.getByRole('button', { name: 'Sign out' }).click();
  github.finish();
  await pass(12 * HOUR);
  await signIn(page);
  await expect(mark(page, 'Catalog', 'Production', 'Healthy')).toBeVisible();
  await expect(cell(page, 'Catalog', 'Production')).toContainText(`${short(next)}12 hours ago`);
  await expect(mark(page, 'Checkout', 'Production', 'Failed')).toBeVisible();
  await expect(panel(page)).toContainText('Nothing chosen yet'); // nobody looks up how such an old run ended, so the page does not mention it
});

ready('a start whose answer got lost, and nobody looked until its run was over: not known is not a failure', async ({ page, live: { shop: { github, expected, commits: { next } }, pass } }) => {
  await pick(page, 'Checkout').check();
  await page.clock.pauseAt(NOW + MINUTE); // the computer sleeps
  github.losesAnswers = true;
  expected.push(/ERR_FAILED/);
  await approve(page).click();
  await expect(panel(page)).toContainText('so it may have started. Look in GitHub first.');
  github.losesAnswers = false;
  github.finish();
  await pass(HOUR);
  const line = approved(page, 'Checkout');
  await expect(line).toContainText('Not known how it went. Look in GitHub before you start it again.');
  await expect(line.getByRole('link', { name: 'Open in GitHub' })).toHaveAttribute('href', `https://github.com/${INFRA}/actions/runs/1001`);
  await expect(line.getByRole('img', { name: 'No result' })).toBeVisible();
  await expect(panel(page)).not.toContainText(/failed/i);
  await expect(cell(page, 'Checkout', 'Production')).toContainText(short(next));
  await expect(mark(page, 'Checkout', 'Production', 'Healthy')).toBeVisible();
});

ready('a trial that the workflow does not obey: the page does not say that nothing was deployed', async ({ page, live: { shop, pass } }) => {
  const { github, commits: { next } } = shop;
  write(shop, (c) => { c.dryRun = true; });
  await pass(MINUTE);
  await expect(main(page).getByText('Trial: nothing is deployed', { exact: true })).toBeVisible();
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
  github.runs[0]!.inputs.dry_run = 'false'; // a workflow that does not know the input
  github.finish();
  await pass(10_000);
  await expect(cell(page, 'Checkout', 'Production')).toContainText(short(next));
  await expect(approved(page, 'Checkout')).toContainText('This was a trial, but the workflow ran the job of this app. Look whether it was deployed.');
  await expect(panel(page)).not.toContainText(/nothing was deployed/i);
});

ready('a list that somebody cancels in GitHub: what ran, what did not start, and nothing is "not known"', async ({ page, live: { shop: { github }, pass } }) => {
  await pick(page, 'Catalog').check();
  await pick(page, 'Checkout').check();
  await panel(page).getByRole('button', { name: 'In this order' }).click();
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
  const [run] = github.runs;
  while (run!.jobs.find((j) => j.name === 'catalog')?.status !== 'completed') github.step();
  github.cancel(run!);
  await pass(10_000);
  await expect(approved(page, 'Catalog')).toContainText('Runs on Production');
  await expect(panel(page)).toContainText('The run ended before every app had started.');
  await expect(panel(page)).toContainText('1 app after it did not start and is back in the list.');
  await expect(panel(page).getByRole('link', { name: 'Open in GitHub: the whole run' })).toHaveAttribute('href', `https://github.com/${INFRA}/actions/runs/1001`);
  await expect(panel(page)).not.toContainText('Not known how it went');
  await expect.poll(() => order(page)).toEqual(['checkout']);
});

// ---- how far a release is (docs/tasks/14-progress.md)
const bar = (within: Locator) => within.getByRole('img', { name: /^(Part \d of \d|All \d parts|\d of \d parts)/ });
const RUN = `https://github.com/${INFRA}/actions/runs/1001`;

for (const [width, colorScheme] of [[1280, 'light'], [1280, 'dark'], [360, 'light'], [360, 'dark']] as const) {
  ready(`the bar from the click to the end, wherever the app is shown, at ${width} px, ${colorScheme}`, async ({ page, live: { shop: { github }, pass } }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme });
    github.slow = true;
    /** Everything a screen reader hears. */
    await page.evaluate(() => { const heard: string[] = (window as any).heard = []; const el = document.getElementById('live')!; new MutationObserver(() => { if (el.textContent) heard.push(el.textContent); }).observe(el, { childList: true, characterData: true, subtree: true }); });
    await pick(page, 'Checkout').check();
    if (width === 360) await panel(page).getByRole('button', { name: 'Review' }).click();
    const held = holdBack(github, /dispatches$/);
    await approve(page).click();
    /** The same bar in the table, in the list and on the page of the app. The words and the link are only in the list, which stands beside the other two. */
    const everywhere = async (text: string, part: string, link: string | RegExp | null) => {
      for (const hash of ['#/', '#/apps/checkout']) {
        await go(page, hash);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(hash === '#/' ? 'Harbor Shop' : 'Checkout');
        if (width === 360) await panel(page).getByRole('button', { name: /^(Show|Review)$/ }).click(); // another page closes it
        if (hash === '#/') {
          await expect(cell(page, 'Checkout', 'Production')).toHaveText(/^[0-9a-f]{7}$/);
          await expect(bar(cell(page, 'Checkout', 'Production'))).toHaveAccessibleName(part);
          await expect(cell(page, 'Checkout', 'Production').getByRole('link')).toHaveCount(0);
        }
        await expect(panel(page)).toContainText(text);
        await expect(bar(panel(page))).toHaveAccessibleName(part);
        const to = panel(page).getByRole('link', { name: 'Open in GitHub' });
        if (link === null) await expect(to).toHaveCount(0);
        else { await expect(to).toHaveAttribute('href', link); await expect(to).toHaveAttribute('target', '_blank'); }
        if (hash !== '#/') for (const place of [page.getByRole('list', { name: 'The way to Production' }), page.locator('.versions')]) {
          await expect(bar(place)).toHaveAccessibleName(part);
          await expect(place).not.toContainText(text);
          await expect(place.getByRole('link', { name: 'Open in GitHub' })).toHaveCount(0);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${text} ${hash}`).toBeLessThanOrEqual(width);
        expect(await page.evaluate(() => [...document.querySelectorAll('td, .stage, .list-body li > .grow')].filter((el) => el.querySelector('.progress') && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent)), `${text} ${hash}: it keeps to its place`).toEqual([]);
      }
      await go(page, '#/');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbor Shop');
    };
    await go(page, '#/deployments');
    await expect.poll(() => held.waiting().length).toBe(1);
    await everywhere('Checking and requesting…', 'Part 1 of 5: Requested', null);
    held.go(/dispatches$/);
    await expect(panel(page)).toContainText('Pipeline checks');
    await everywhere('Pipeline checks', 'Part 2 of 5: Pipeline checks', RUN);
    github.step(3);
    await pass(10_000);
    const job = new RegExp(`^${RUN}/job/\\d+$`);
    await everywhere('The workflow is working on it. Nothing new in Git yet', 'Part 3 of 5: Written to Git', job);
    github.step();
    await pass(10_000);
    await everywhere('No news yet. A few minutes are normal.', 'Part 4 of 5: Argo CD deploys', job);
    github.step();
    await pass(10_000);
    await everywhere('Argo CD deploys', 'Part 4 of 5: Argo CD deploys', job);
    if (width === 360) await panel(page).getByRole('button', { name: 'Show' }).click();
    await expect(approved(page, 'Checkout')).not.toContainText('No news');
    // The time runs without a request.
    const asked = github.seen.length;
    const time = async () => /, (\d+) s/.exec((await approved(page, 'Checkout').textContent())!)?.[1];
    const before = Number(await time());
    await page.clock.runFor(3_000);
    expect(Number(await time()) - before).toBeGreaterThanOrEqual(2);
    expect(github.seen.length).toBe(asked);
    if (width === 360) await panel(page).getByRole('button', { name: 'Close' }).click();
    github.step();
    await pass(10_000);
    await everywhere('Healthy, and the workflow is ending', '4 of 5 parts are done', job);
    github.step();
    await pass(10_000);
    if (width === 360) await panel(page).getByRole('button', { name: 'Show' }).click();
    await expect(approved(page, 'Checkout')).toContainText(/Healthy after \d+ s\. Runs on Production/);
    await expect(bar(approved(page, 'Checkout'))).toHaveAccessibleName('All 5 parts are done');
    await expect(approved(page, 'Checkout').getByRole('link', { name: 'Open in GitHub' })).toHaveAttribute('href', job);
    await expect(mark(page, 'Checkout', 'Production', 'Healthy')).toBeVisible();
    expect(github.dispatched).toHaveLength(1);
    const heard: string[] = await page.evaluate(() => (window as any).heard);
    for (const words of ['Checking and requesting', 'Pipeline checks', 'The workflow is working on it. Nothing new in Git yet', 'Argo CD deploys', 'Healthy, and the workflow is ending', 'runs on Production']) expect(heard.filter((x) => x.includes(words)), words).toHaveLength(1);
    expect(heard.join()).not.toMatch(/\d (s|min)\b/);
  });
}

ready('refused after the click: the bar goes, and the reason stands there', async ({ page, live: { shop: { github, set, commits: { before } } } }) => {
  await pick(page, 'Checkout').check();
  await expect(cell(page, 'Checkout', 'Production')).toBeVisible();
  set('prod', before, ['checkout']);
  const held = holdBack(github, /Results$/);
  await approve(page).click();
  await expect(bar(cell(page, 'Checkout', 'Production'))).toBeVisible();
  await expect(panel(page).locator('[data-app=checkout]')).toContainText('Checking and requesting…');
  await expect(bar(panel(page).locator('[data-app=checkout]'))).toBeVisible();
  held.hold(/^$/);
  held.go(/Results$/);
  await expect(panel(page).locator('[data-app=checkout]')).toContainText('Look at the board again before you release.');
  await expect(bar(page.locator('body'))).toHaveCount(0);
  expect(github.dispatched).toEqual([]);
});

ready('a rollback: the bar is in the dialog until GitHub answers, and then on the page', async ({ page, live: { shop: { github, commits: { before } } } }) => {
  await go(page, '#/apps/checkout');
  await page.getByRole('button', { name: `Roll back Checkout to ${short(before)}` }).click();
  const dialog = page.getByRole('dialog');
  const held = holdBack(github, /dispatches$/);
  await dialog.getByRole('button', { name: `Roll back to ${short(before)}` }).click();
  await expect(dialog.getByRole('status')).toHaveText('Checking and requesting…'); // what stands behind a dialog is not heard
  await expect(bar(dialog)).toBeVisible();
  await expect.poll(() => held.waiting().length).toBe(1);
  held.go(/dispatches$/);
  await expect(dialog).toBeHidden();
  for (const place of [page.getByRole('list', { name: 'The way to Production' }), release(page, before)]) await expect(bar(place)).toHaveAccessibleName('Part 2 of 5: Pipeline checks');
  await expect(panel(page)).toContainText('Pipeline checks');
});

ready('the job says that it went well, and Argo CD reported nothing: nothing says "Healthy" or that it runs', async ({ page, live: { shop: { github }, pass } }) => {
  github.slow = true;
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
  github.step(4);
  await pass(10_000);
  await expect(approved(page, 'Checkout')).toContainText('Argo CD deploys');
  Object.assign(github.runs[0]!, { status: 'completed', conclusion: 'success' });
  Object.assign(github.runs[0]!.jobs[1]!, { status: 'completed', conclusion: 'success' });
  await pass(10_000);
  await expect(approved(page, 'Checkout')).toContainText('The run ended without an error, but Argo CD reported nothing for this version since it began.');
  await expect(bar(approved(page, 'Checkout'))).toHaveAccessibleName('Part 4 of 5: Argo CD deploys, not known');
  await expect(approved(page, 'Checkout').getByRole('img', { name: 'No result' })).toBeVisible();
  await expect(panel(page)).not.toContainText(/Healthy|Runs on/);
  await expect(page.getByRole('status')).toContainText('the run ended, and no result was reported');
  await expect(mark(page, 'Checkout', 'Production', 'Healthy')).toHaveCount(0);
});

ready('signed out in the middle: the bar stands still and says that it was seen last', async ({ page, live: { shop: { github }, pass } }) => {
  github.slow = true;
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
  github.step(4);
  await pass(10_000);
  await expect(approved(page, 'Checkout')).toContainText('Argo CD deploys, ');
  await pass(8 * HOUR);
  await expect(main(page)).toContainText('Your sign-in has ended.');
  await expect(approved(page, 'Checkout')).toContainText('Last seen: Argo CD deploys');
  await expect(page.locator('body')).not.toContainText(/\d h \d+ min/);
  expect(await page.evaluate(() => document.getAnimations().filter((a) => (a as CSSAnimation).animationName === 'fill').length)).toBe(0);
});

// ---- the release workflow of an app, which gives a version its number
const numbered = inFrontOf(() => {
  const shop = readyShop();
  shop.config.release = { workflow: 'release.yml', before: 'prod' };
  for (const app of shop.config.apps) { app.tagPrefix = `${app.id}-v`; shop.shop.tags[`${app.id}-v1.4.2`] = { oid: shop.commits.now }; }
  shop.github.serve(shop.config);
  return shop;
});
const sent = ({ github }: Played) => github.seen.filter((x) => x.endsWith('/dispatches')).map((x) => x.split('/').at(-2));

numbered('a release alone: the page says what it starts and where, and the version has its number on Test', async ({ page, live: { shop, pass } }) => {
  await go(page, '#/apps/checkout');
  const tile = main(page).locator('.tile');
  await expect(tile).toContainText('No number yet');
  await expect(main(page)).toContainText('“Release” starts release.yml in harbor-shop/shop. It gives the version a number and deploys nothing.');
  await tile.getByRole('button', { name: `Release Checkout ${short(shop.commits.next)}` }).click();
  await expect(tile).toContainText('Running…');
  await expect(tile.getByRole('button')).toHaveCount(0);
  shop.github.finish();
  await pass(10_000);
  await expect(tile).toContainText('v1.4.3');
  await expect(tile).toContainText('Released');
  await expect(main(page).locator('.stage').filter({ has: page.getByRole('heading', { name: 'Test', exact: true }) })).toContainText('v1.4.3');
  await expect(main(page).locator('.stage').filter({ has: page.getByRole('heading', { name: 'Production', exact: true }) })).toContainText('v1.4.2');
  expect(sent(shop)).toEqual(['release.yml']);
});

numbered('a deployment without a number: its release runs first, and the deployment waits for it', async ({ page, live: { shop, pass } }) => {
  await pick(page, 'Checkout').click();
  await expect(panel(page)).toContainText('Its release runs first in harbor-shop/shop and gives it a number');
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Waits for its release');
  expect(sent(shop)).toEqual(['release.yml', 'promote.yml']);
  shop.github.finish();
  await pass(10_000);
  await expect(cell(page, 'Checkout', 'Production')).toContainText('v1.4.3');
  await expect(mark(page, 'Checkout', 'Production', 'Healthy')).toBeVisible();
});

numbered('a release that fails: nothing is deployed, the reason is there, and it can be tried again', async ({ page, live: { shop, pass } }) => {
  shop.github.failing.add('release checkout');
  await pick(page, 'Checkout').click();
  await approve(page).click();
  await expect(approved(page, 'Checkout')).toContainText('Waits for its release');
  shop.github.finish();
  await pass(10_000);
  await expect(panel(page)).toContainText('has no number, and no release of it is running. Nothing was deployed');
  await expect(cell(page, 'Checkout', 'Production')).toContainText('v1.4.2');
  await go(page, '#/apps/checkout');
  const tile = main(page).locator('.tile');
  await expect(tile).toContainText('Failed');
  await tile.getByRole('button', { name: /^Release Checkout/ }).click();
  await expect(tile).toContainText('Running…');
  expect(sent(shop)).toEqual(['release.yml', 'promote.yml', 'release.yml']);
});

numbered('tags that GitHub does not give: the version is not called unnumbered, and it cannot be deployed', async ({ page, live: { shop, pass } }) => {
  shop.expected.push(/status of 502/);
  shop.github.instead = (what) => (what.endsWith(' Numbers') ? new Response('', { status: 502 }) : undefined);
  await pass(MINUTE);
  await go(page, '#/apps/checkout');
  await expect(main(page).locator('.tile')).toContainText('Not known');
  await expect(main(page).locator('.tile').getByRole('button')).toHaveCount(0);
  await expect(main(page)).toContainText('Numbers are not known: ');
});
