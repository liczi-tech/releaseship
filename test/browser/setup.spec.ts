// When something is not set up, the page says what is missing and leads to the section of the guide for exactly that: docs/tasks/25-app-tour.md.
import { expect, test as base, type Page } from '@playwright/test';
import { file, kustomization, readyShop } from '../fixtures/harbor-shop.ts';
import { FILE, loaded, main, NOW, openShop, row, signIn, type Shop } from './shop.ts';

const test = base.extend<{ shop: Shop<ReturnType<typeof readyShop>> }>({
  shop: async ({ context }, use) => {
    const shop = await openShop(context, readyShop());
    shop.expected.push(/Failed to load resource/); // the browser reports what GitHub refuses
    await use(shop);
    await shop.close();
  },
});
const GUIDE = 'https://github.com/liczi-tech/releaseship/blob/main/docs/setup.md#';
const guides = (page: Page) => page.getByRole('link', { name: /^Open setup guide/ });
/** The only way to the guide on this page, and it opens beside the page. */
async function leadsTo(page: Page, ...anchors: string[]) {
  await expect(guides(page)).toHaveCount(anchors.length);
  expect((await guides(page).evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href.split('#')[1]))).sort()).toEqual([...anchors].sort());
  for (const link of await guides(page).all()) { expect(await link.getAttribute('href')).toContain(GUIDE); await expect(link).toHaveAttribute('target', '_blank'); }
}
const list = async (page: Page, shop: { origin: string }) => { await page.goto(shop.origin); await signIn(page); await expect(main(page)).toContainText('Read just now. '); await expect(main(page)).not.toContainText('Asking GitHub'); };
const board = async (page: Page, shop: { board: string }) => { await page.goto(shop.board); await signIn(page); await loaded(page); };
/** On the page of an app here: no commit touches its "libs", and none its migrations. Two messages, each with its button. */
const PATHS = ['changes-and-migrations', 'changes-and-migrations'];
/** At the end of the list of boards. They are always there. */
const ALWAYS = ['choose-the-repositories', 'single-sign-on'];

test('the list of boards: not installed, paused, no repository, no file, and always the two that nobody can see', async ({ page, shop }) => {
  const [own] = shop.github.installations;
  await list(page, shop);
  await leadsTo(page, ...ALWAYS); // a board is there
  await expect(page.getByRole('link', { name: 'Install on GitHub' })).toBeVisible();

  shop.infra.commit({ files: { [FILE]: null } });
  await page.reload();
  await expect(main(page)).toContainText('No repository here has a board yet.');
  await leadsTo(page, ...ALWAYS, 'write-the-board-file');

  shop.github.installations = [{ id: 8, account: { login: 'asleep' }, suspended_at: '2026-12-01T00:00:00Z', permissions: {} }, { id: 9, account: { login: 'empty' }, suspended_at: null, permissions: {} }] as typeof shop.github.installations;
  await page.reload();
  await expect(main(page)).toContainText('The App reaches no repository here');
  await leadsTo(page, ...ALWAYS, 'the-app-is-paused', 'choose-the-repositories');

  shop.github.installations = [];
  await page.reload();
  await expect(main(page)).toContainText('The App is not installed anywhere');
  await leadsTo(page, ...ALWAYS, 'install-the-app');
  shop.github.installations = [own!];
});

test('no board there, then a file with mistakes, then a good one: "Check again" finds each', async ({ page, shop }) => {
  await page.clock.install({ time: NOW });
  shop.infra.commit({ files: { [FILE]: null } });
  await page.goto(shop.board);
  await signIn(page);
  await expect(main(page)).toContainText('There is no board in harbor-shop/infra, or GitHub does not show it to you.');
  await leadsTo(page, 'there-is-no-board-here');
  const again = async () => { await page.getByRole('button', { name: 'Check again' }).click(); await page.clock.fastForward(6_000); };
  shop.infra.commit({ files: { [FILE]: '{ "version": 1 }' } });
  await again();
  await expect(main(page)).toContainText('has to be corrected:');
  await leadsTo(page, 'correct-the-board-file');
  shop.infra.commit({ files: { [FILE]: JSON.stringify(shop.config) } });
  await again();
  await loaded(page);
  await expect(row(page, 'Checkout')).toBeVisible();
  await leadsTo(page);
});

test('a permission of the App is missing: the way to the guide, and "Check again" sees that it was granted', async ({ page, shop }) => {
  await page.clock.install({ time: NOW });
  const [own] = shop.github.installations as any[];
  own.permissions.actions = 'read';
  await board(page, shop);
  await expect(main(page)).toContainText('The App lacks a permission for harbor-shop: actions: write.');
  await leadsTo(page, 'the-app-lacks-a-permission');
  await expect(page.getByRole('checkbox', { name: /^Add Checkout / })).toHaveCount(0);
  own.permissions.actions = 'write';
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.clock.fastForward(6_000);
  await expect(page.getByRole('checkbox', { name: /^Add Checkout / })).toBeVisible();
  await expect(main(page)).not.toContainText('lacks a permission');
  await leadsTo(page);
});

test('what is missing on a board: the App, the workflow, the file with blocked versions, a version file, a result', async ({ page, shop }) => {
  const { github, infra } = shop;
  const [own] = github.installations;
  github.installations = [];
  await board(page, shop);
  await expect(main(page)).toContainText('GitHub shows nothing private of harbor-shop.');
  await leadsTo(page, 'github-does-not-show-a-repository');
  github.installations = [{ ...own!, suspended_at: '2026-12-01T00:00:00Z' } as typeof own & object];
  await page.reload();
  await expect(main(page)).toContainText('The App is paused for harbor-shop.');
  await leadsTo(page, 'the-app-is-paused');
  github.installations = [own!];

  const { workflows } = github;
  github.workflows = [];
  infra.commit({ files: { 'k8s/blocked.yaml': null, [file('test', 'mailer')]: null } });
  await page.reload();
  await loaded(page);
  await expect(main(page)).toContainText('Runs are not visible for promote.yml');
  await expect(main(page)).toContainText('k8s/blocked.yaml on branch main of harbor-shop/infra cannot be read.');
  await leadsTo(page, 'the-workflow-is-not-found', 'blocked-versions');
  await row(page, 'Mailer').getByRole('button', { name: /Version not readable/ }).click();
  await leadsTo(page, 'the-workflow-is-not-found', 'blocked-versions', 'a-version-cannot-be-read');
  github.workflows = workflows;
  infra.commit({ files: { 'k8s/blocked.yaml': 'blocked: []\n' } });
  await page.goto(`${shop.board}#/apps/mailer`);
  await page.reload();
  await loaded(page);
  await expect(page.getByRole('listitem').filter({ hasText: 'There is no k8s/test/mailer/kustomization.yaml on branch main of harbor-shop/infra.' })).toBeVisible();
  await leadsTo(page, 'a-version-cannot-be-read', ...PATHS);
});

test('Argo CD reports nothing: said in the row and on the page of the app, each with the way to the guide', async ({ page, shop }) => {
  shop.infra.commit({ files: { [file('test', 'checkout')]: kustomization({ checkout: `sha-${shop.shop.commit({ message: 'Newer', files: { 'services/checkout/a.ts': 'newer' } })}` }) } });
  await board(page, shop);
  await leadsTo(page);
  await row(page, 'Checkout').getByRole('button', { name: /has no result on Test yet/ }).click();
  await leadsTo(page, 'no-result-from-argo-cd');
  await row(page, 'Checkout').getByRole('link', { name: 'Checkout', exact: true }).click();
  await expect(main(page)).toContainText('Argo CD has to report it to GitHub.');
  await leadsTo(page, 'no-result-from-argo-cd', ...PATHS);
});

for (const [name, prepare, text, anchor] of [
  ['no write access', (shop) => { shop.github.people.mona!.readOnly = true; }, 'Either you have no write access to harbor-shop/infra', 'you-may-not-start-the-workflow'],
  ['the workflow is gone', (shop) => { shop.github.instead = (what) => (what.endsWith('/dispatches') ? Response.json({}, { status: 404 }) : undefined); }, 'GitHub finds no workflow promote.yml', 'the-workflow-is-not-found'],
  ['the workflow has other inputs', (shop) => { shop.github.workflows[0]!.inputs = ['app', 'version']; }, 'GitHub did not take the start.', 'the-workflow-does-not-take-the-start'],
] as [string, (shop: Shop<ReturnType<typeof readyShop>>) => void, string, string][]) {
  test(`a start that GitHub refuses: ${name}, in the list and in the dialog`, async ({ page, shop }) => {
    await board(page, shop);
    prepare(shop);
    await page.getByRole('checkbox', { name: /^Add Checkout / }).check();
    await page.getByRole('button', { name: 'Approve and deploy 1 app' }).click();
    const panel = page.getByRole('complementary', { name: /^To deploy/ });
    await expect(panel).toContainText(text);
    await expect(panel).toContainText('Nothing was started.');
    await leadsTo(page, anchor);
    await page.goto(`${shop.board}#/apps/catalog`);
    await loaded(page);
    await page.getByRole('button', { name: 'Roll back Catalog', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: /^Roll back to/ }).click();
    await expect(page.getByRole('dialog')).toContainText(text);
    await expect(page.getByRole('dialog').getByRole('link', { name: /^Open setup guide/ })).toHaveAttribute('href', GUIDE + anchor);
  });
}

test('GitHub is down or answers no more: that is no missing setup, and nobody is sent to the guide', async ({ page, shop }) => {
  await board(page, shop);
  for (const answer of [() => new Response('', { status: 502 }), () => new Response('', { status: 429, headers: { 'retry-after': '60' } })]) {
    shop.github.instead = answer;
    await page.reload();
    await expect(page.getByRole('button', { name: 'Read again' })).toBeVisible();
    await leadsTo(page);
    await expect(page.getByRole('button', { name: 'Check again' })).toHaveCount(0);
  }
  shop.github.instead = (what) => (/Blocked|Results/.test(what) ? new Response('', { status: 502 }) : undefined);
  await page.reload();
  await expect(main(page)).toContainText('Blocked versions are not known');
  await leadsTo(page);
});

test('at 360 px nothing is wider than the window, and the buttons are large enough', async ({ page, shop }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  (shop.github.installations as any[])[0].permissions.actions = 'read';
  shop.infra.commit({ files: { 'k8s/blocked.yaml': null } });
  await board(page, shop);
  await leadsTo(page, 'the-app-lacks-a-permission', 'blocked-versions');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  for (const link of await guides(page).all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
