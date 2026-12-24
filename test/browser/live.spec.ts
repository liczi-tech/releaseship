// The live page in a browser, signed in as mona: what it shows of GitHub. How a person gets there is in login.spec.ts.
import { expect, test as base, type Page } from '@playwright/test';
import { file, kustomization } from '../fixtures/harbor-shop.ts';
import { FILE, main, NOW, openShop, row, signIn, type Shop } from './shop.ts';

interface Live {
  shop: Shop;
  /** Lets the time pass for GitHub and for the page, which then asks again. */
  pass: (ms: number) => Promise<void>;
}
/** Each test has a shop of its own. Every message in the console fails it: a broken header shows up there. */
const test = base.extend<{ live: Live }>({
  live: [async ({ page, context }, use) => {
    const shop = await openShop(context);
    let now = NOW;
    shop.github.now = () => now;
    await page.clock.install({ time: NOW });
    const answer = await page.goto(shop.board);
    expect(answer?.headers()['content-security-policy']).toContain("default-src 'none'");
    await signIn(page);
    await use({ shop, pass: async (ms) => { now += ms; await page.clock.fastForward(ms); } });
    await shop.close();
  }, { auto: true }],
});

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
    await expect(page.getByRole('button', { name: /list|approve|roll back|back to|again|sync/i })).toHaveCount(0);
  }
  await expect(page.getByRole('complementary', { name: /^To deploy/ })).toContainText('Nothing chosen yet');
  expect(live.shop.github.seen.filter((x) => !/^(POST \/graphql \w+|GET \/repos\/.*|POST \/login\/oauth\/access_token|GET \/user(\/installations)?)$/.test(x))).toEqual([]); // it only read
});

test('approve one app: the workflow gets exactly that, and the page follows the run until the new version is there', async ({ page, live }) => {
  const { shop: { github, commits: { one, three } }, pass } = live;
  const panel = page.getByRole('complementary', { name: /^To deploy/ });
  await row(page, 'Catalog').getByRole('checkbox').check();
  await panel.getByRole('button', { name: 'Approve and deploy 1 app' }).click();
  await expect(panel).toContainText('Waits for its turn');
  expect(github.dispatched).toEqual([{ ref: 'trial', inputs: { app: 'catalog', several: `catalog@${three}`, in_order: 'false', seen: `catalog@${one}`, block: '', dry_run: 'false' } }]);
  github.step(3);
  await pass(10_000);
  await expect(panel.getByRole('link', { name: 'Running in GitHub' })).toHaveAttribute('href', /^https:\/\/github\.com\/harbor-shop\/infra\/actions\/runs\/1001\/job\/\d+$/);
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
  await expect(page.getByRole('button', { name: 'Read again' })).toBeVisible();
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

test('at 360 px no page is wider than the window, in light and dark', async ({ page, live }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const { id, name } of [{ id: '', name: 'Harbor Shop' }, ...live.shop.config.apps]) {
      await page.evaluate((to) => { location.hash = to ? `#/apps/${to}` : '#/'; }, id);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(360);
    }
  }
});
