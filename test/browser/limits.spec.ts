// How far back the board reads is told where somebody reaches the end of a history, and nowhere else: docs/tasks/24-quiet-limits.md.
import { expect, test as base, type Page } from '@playwright/test';
import { file, kustomization, readyShop, service } from '../fixtures/harbor-shop.ts';
import { FILE, loaded, main, openShop, row, signIn, type Shop } from './shop.ts';

/** Three apps whose older results are behind the newest hundred commits, and Vouchers, which is newer than that. */
function longShop() {
  const w = readyShop();
  const { infra, set, config, github, commits: { before, now, next } } = w;
  for (let i = 0; i < 12; i++) for (const version of [before, now]) set('prod', version, ['catalog', 'checkout']); // more lines than the page shows at first
  for (let i = 0; i < 110; i++) infra.commit();
  set('test', now, ['catalog', 'checkout', 'mailer']);
  set('test', next, ['catalog', 'checkout', 'mailer']);
  for (const version of [before, now]) for (const env of ['test', 'prod']) set(env, version, ['vouchers']);
  set('test', next, ['vouchers']);
  set('prod', next, ['catalog', 'checkout', 'mailer']); // what runs now has a result, or the board would read further back
  config.apps.push(service('vouchers'));
  github.serve(config);
  return w;
}
const test = base.extend<{ shop: Shop<ReturnType<typeof longShop>> }>({
  shop: async ({ context }, use) => {
    const shop = await openShop(context, longShop());
    await use(shop);
    await shop.close();
  },
});
const RESULTS = 'Results are read for the last 100 commits. Older deployments are listed without one.';
const VERSIONS = 'The last 30 changes of a version file are read. Older ones are not listed.';
const go = async (page: Page, hash: string, title: string) => { await page.evaluate((to) => { location.hash = to; }, hash); await expect(page.getByRole('heading', { level: 1 })).toHaveText(title); };
const older = (page: Page) => page.getByRole('button', { name: 'Show older' });
const show = async (page: Page, board: string) => { await page.goto(board); await signIn(page); await loaded(page); };

test('nothing on the dashboard, and on "Deployments" one quiet sentence at the end of the list', async ({ page, shop }) => {
  await show(page, shop.board);
  await expect(main(page)).not.toContainText(/were read|are read|older deployments/i);
  await go(page, '#/deployments', 'Deployments');
  await expect(older(page)).toBeVisible();
  await expect(main(page)).not.toContainText(/were read|are read/);

  const line = page.locator('.log > li').nth(25);
  await line.scrollIntoViewIfNeeded();
  const before = await line.boundingBox();
  await older(page).evaluate((el) => (el as HTMLElement).click());
  await expect(older(page)).toHaveCount(0);
  await expect(main(page).getByText(RESULTS)).toBeVisible();
  expect(await line.boundingBox(), 'what somebody reads stays').toEqual(before);
  const [end, last] = [(await main(page).getByText(RESULTS).boundingBox())!, (await page.locator('.log > li').last().boundingBox())!];
  expect(end.y).toBeGreaterThanOrEqual(last.y + last.height);
  await expect(page.locator('.log > li').last()).toContainText('Its result was not read');
  await expect(main(page).locator('.alert, .warn')).toHaveCount(0);
});

test('an app whose lines all have results says nothing about a limit, on both pages', async ({ page, shop }) => {
  await show(page, shop.board);
  await go(page, '#/deployments', 'Deployments');
  const app = page.getByRole('combobox', { name: 'App' });
  await app.selectOption('vouchers');
  await expect(page.locator('.log > li')).toHaveCount(2);
  await expect(main(page)).not.toContainText('are read');
  await app.selectOption('mailer');
  await expect(older(page)).toHaveCount(0);
  await expect(main(page)).toContainText(RESULTS);
  await go(page, '#/apps/vouchers', 'Vouchers');
  await expect(main(page)).not.toContainText('are read');
  await go(page, '#/apps/mailer', 'Mailer');
  await expect(main(page)).toContainText(RESULTS);
});

test('a real gap at the same time still stands at the top', async ({ page, shop }) => {
  shop.infra.commit({ files: { 'k8s/blocked.yaml': null } });
  await show(page, shop.board);
  await expect(page.locator('.content > ul.alert')).toContainText('Blocked versions are not known');
  await expect(main(page)).not.toContainText(/older deployments/i);
});

test('the limit of a version file: at the end of the releases and of the deployments', async ({ page, shop }) => {
  const { infra, config } = shop;
  for (let i = 0; i < 31; i++) for (const env of ['test', 'prod']) infra.status(infra.commit({ files: { [file(env, 'vouchers')]: kustomization({ vouchers: `1.${i}.0` }) } }), `argocd/${env}/vouchers`, 'SUCCESS');
  infra.commit({ files: { [FILE]: JSON.stringify(config) } });
  await show(page, shop.board);
  await expect(row(page, 'Vouchers')).toContainText('1.30.0');
  await expect(main(page)).not.toContainText('are read');
  await go(page, '#/apps/vouchers', 'Vouchers');
  await expect(older(page)).toBeVisible();
  await expect(main(page)).not.toContainText(/last 30 changes/);
  while (await older(page).isVisible()) await older(page).click();
  await expect(main(page)).toContainText(VERSIONS);
  await go(page, '#/deployments', 'Deployments');
  await page.getByRole('combobox', { name: 'App' }).selectOption('vouchers');
  await expect(older(page)).toHaveCount(0);
  await expect(main(page)).toContainText(VERSIONS);
  await expect(main(page)).not.toContainText(RESULTS); // all of the lines have one
});

test('at 360 px the sentence fits', async ({ page, shop }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await show(page, shop.board);
  await go(page, '#/apps/mailer', 'Mailer');
  await expect(main(page)).toContainText(RESULTS);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
