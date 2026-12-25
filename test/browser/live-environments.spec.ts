// The live page with four environments, on a GitHub that the test plays (docs/tasks/20-live-environments.md).
import { expect, test as base, type Page } from '@playwright/test';
import type { BoardConfig } from '../../src/contract.ts';
import { longShop } from '../fixtures/harbor-shop.ts';
import { FILE, loaded, main, NOW, openShop, row, signIn, type Shop } from './shop.ts';

type Long = ReturnType<typeof longShop>;
const test = base.extend<{ live: { shop: Shop<Long>; pass: (ms: number) => Promise<void> } }>({
  live: [async ({ page, context }, use) => {
    const shop = await openShop(context, longShop());
    let now = NOW;
    shop.github.now = () => now;
    await page.clock.install({ time: NOW });
    await page.goto(shop.board);
    await signIn(page);
    await loaded(page);
    await use({ shop: shop as Shop<Long>, pass: async (ms) => { now += ms; await page.clock.fastForward(ms); } });
    await shop.close();
  }, { auto: true }],
});
const panel = (page: Page) => page.getByRole('complementary', { name: /^To deploy/ });
const go = (page: Page, hash: string) => page.evaluate((to) => { location.hash = to; }, hash);
const cell = (page: Page, env: string) => row(page, 'Checkout').locator(`td[data-label="${env}"]`);
const pick = (page: Page) => page.getByRole('checkbox', { name: /^Add Checkout / });
const approve = (page: Page) => panel(page).getByRole('button', { name: /^Approve and deploy/ });
const write = ({ infra, config }: Long, change: (c: BoardConfig) => void) => { const c = structuredClone(config); change(c); infra.commit({ files: { [FILE]: JSON.stringify(c) } }); };

test('a release to Stage, a rollback there with a block, and then Production refuses that version', async ({ page, live: { shop, pass } }) => {
  const short = shop.versions.map((v) => v.slice(0, 7));
  for (const [env, n] of [['Dev', 4], ['Test', 3], ['Stage', 2], ['Production', 1]] as const) await expect(cell(page, env)).toContainText(short[n]!);
  await go(page, '#/?to=stage');
  await pick(page).click();
  await expect(approve(page)).toHaveText('Approve and deploy 1 app to Stage');
  await approve(page).click();
  await expect(panel(page)).toContainText('Pipeline checks'); // GitHub has it
  shop.github.finish();
  await pass(10_000);
  await expect(cell(page, 'Stage')).toContainText(short[3]!);
  await expect(cell(page, 'Production')).toContainText(short[1]!);
  expect(shop.github.dispatched.map((d) => d.inputs.environment)).toEqual(['stage']);

  await go(page, '#/apps/checkout?to=stage');
  await page.getByRole('button', { name: `Roll back Checkout to ${short[2]}`, exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Roll back Checkout on Stage' });
  const block = dialog.getByRole('checkbox', { name: /^Block .* for every environment/ });
  if (!await block.isChecked()) await block.check(); // whatever it is beforehand
  await dialog.getByRole('button', { name: `Roll back to ${short[2]}` }).click();
  await expect(dialog).toBeHidden();
  await expect(panel(page)).toContainText('Pipeline checks');
  shop.github.finish();
  await pass(10_000);
  expect(shop.github.dispatched.map((d) => d.inputs.environment)).toEqual(['stage', 'stage']);
  await go(page, '#/apps/checkout');
  const line = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(`^${short[3]}`) }) });
  await expect(line).toContainText('Blocked');
  await expect(line.getByRole('button', { name: /^Add to the list/ })).toHaveCount(0);
});

test('the chosen environment goes away: the page says so, and nothing that was meant for Stage goes to Production without a word', async ({ page, live: { shop, pass } }) => {
  await pick(page).click(); // for Production
  await go(page, '#/?to=stage');
  await pick(page).click();
  await expect(approve(page)).toHaveText('Approve and deploy 1 app to Stage');
  write(shop, (c) => { delete (c.targets.cluster as { environments?: unknown }).environments; });
  await pass(60_000);
  await expect(main(page)).toContainText('This board does not release to Stage any more. You see Production now.');
  await expect(page.locator('#live')).toContainText('This board does not release to Stage any more.');
  await expect(approve(page)).toHaveText('Approve and deploy 1 app to Production');
  // A click on a link chooses Production, so the sentence has done its work.
  await page.getByRole('link', { name: 'Dashboard' }).first().click();
  await expect(main(page)).not.toContainText('does not release to Stage');
  await expect(approve(page)).toHaveText('Approve and deploy 1 app');
});

test('an address with an environment that the board does not have', async ({ page }) => {
  await go(page, '#/?to=nowhere');
  await expect(main(page)).toContainText('This board has no such environment as the address names. You see Production now.');
  await expect(page.locator('body')).not.toContainText('nowhere'); // anybody can write an address
  await go(page, '#/?to=dev');
  await expect(main(page)).toContainText('This board does not release to Dev. You see Production now.');
});

test('a release with nothing but configuration says so, and a list says it only when all of it is', async ({ page, live: { shop, pass } }) => {
  write(shop, (c) => { for (const a of c.apps) Object.assign(a, { paths: [`services/${a.id}`], configuration: ['proxy/routes'] }); });
  const routes = shop.shop.commit({ message: 'Send /pay to payments-v2', files: { 'proxy/routes/a.yaml': '1' } });
  shop.set(['dev', 'test'], shop.versions[4]);
  shop.set(['stage'], shop.versions[4]);
  shop.set(['dev', 'test'], routes);
  await pass(60_000);
  await go(page, '#/apps/checkout?to=stage');
  const line = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(`^${routes.slice(0, 7)}`) }) });
  await expect(line).toContainText('Configuration only');
  await line.getByRole('button', { name: /^Add to the list/ }).click();
  await expect(panel(page)).toContainText('Configuration only');
  shop.set(['stage'], routes);
  await pass(60_000);
  await go(page, '#/apps/checkout'); // Production is further behind
  await line.getByRole('button', { name: /^Add to the list/ }).click();
  await expect(panel(page)).toContainText('4 releases');
  await expect(panel(page)).not.toContainText('Configuration only');
});
