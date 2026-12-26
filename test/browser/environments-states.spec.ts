// A live source that releases to more than one environment, played by states.tsx: what only a test can bring about.
import { expect, test, type Locator, type Page } from '@playwright/test';

const main = (page: Page) => page.getByRole('main');
const list = (page: Page) => page.getByRole('complementary');
const row = (page: Page, name: string) => page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
const pick = (page: Page, name: string) => page.getByRole('checkbox', { name: new RegExp(`^Add ${name} `) });
const choice = (page: Page, name: string) => page.getByRole('group', { name: 'Deploy to' }).getByRole('radio', { name, exact: true });
/** A person clicks on what stands around the radio button. The address changes first, and then the page. */
const choose = async (page: Page, name: string) => { await choice(page, name).locator('..').click(); await expect(choice(page, name)).toBeChecked(); };
const bars = (within: Locator) => within.getByRole('img', { name: /^Part / });
const open = (page: Page, state: string, at = '#/') => page.goto(`?row=${state}${at}`);
const asked = (page: Page) => page.evaluate(() => window.script.asked.map((r) => `${r.env}: ${r.items.map((i) => i.app).join()}`));
const approve = (page: Page) => list(page).getByRole('button', { name: /^Approve/ });

test('a board that releases only to the last environment has no choice, and no text or address about one', async ({ page }) => {
  for (const at of ['#/', '#/apps/checkout', '#/deployments', '#/?to=test', '#/apps/checkout?to=test']) {
    await page.goto('about:blank');
    await open(page, 'live', at);
    await expect(page.locator('#page-title')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Deploy to' })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Deploy to');
    await expect(page.locator('.goal, .many, a[href*="to="]')).toHaveCount(0);
    // Only an address that asks for another environment gets an answer, and then the list says where it goes.
    const asks = at.includes('to=');
    await expect(main(page).getByText('This board does not release to Test. You see Production now.')).toHaveCount(asks ? 1 : 0);
    await expect(list(page).getByRole('heading', { level: 2 })).toHaveText(asks ? 'To deploy to Production0' : 'To deploy0');
  }
});

test('four environments of which one is released to: no choice, and the way does not call the others automatic', async ({ page }) => {
  await open(page, 'four-last', '#/apps/checkout?to=stage');
  await expect(page.getByRole('group', { name: 'Deploy to' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'The way to Production' }).getByRole('listitem')).toHaveText([/^Build/, 'Automatic', /^Dev/, 'Another way', /^Test/, 'Another way', /^Stage/, 'Manual, 1 waiting', /^Production/]);
  await expect(page.getByRole('columnheader')).toHaveText(['Release', 'Stage', 'Production']);
  // When it reached the first environment is not when it reached Stage, and nothing is said that nobody read.
  await expect(page.getByRole('row').filter({ hasText: 'Update the base image' })).toContainText('Not knownNo result reported');
  await page.getByRole('link', { name: 'Dashboard' }).last().click();
  await expect(page.getByRole('columnheader')).toHaveText([/^App/, /^Dev/, /^Test/, /^Stage/, /^Production/, 'Waiting for Production']);
  await expect(page.locator('body')).not.toContainText('Deploy to');
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect.poll(() => asked(page)).toEqual(['prod: checkout']);
});

test('a run whose environment nobody knows: the app is busy everywhere, no column says that it deploys there, and a rollback can start', async ({ page }) => {
  await open(page, 'four-unplaced', '#/?to=stage');
  for (const env of ['Stage', 'Production']) {
    await choose(page, env);
    await expect(row(page, 'Checkout')).toContainText('In a run, environment not known');
    await expect(bars(row(page, 'Checkout'))).toHaveCount(0);
    await expect(pick(page, 'Checkout')).toHaveCount(0);
    if (env === 'Stage') await expect(pick(page, 'Catalog')).toBeEnabled(); // nothing of it waits for Production
  }
  await expect(list(page)).toContainText('2.8.1, environment not known');
  await row(page, 'Checkout').getByRole('link', { name: 'Checkout' }).click();
  await expect(main(page)).toContainText('Checkout is in a run, and nobody can tell on which environment.');
  await expect(page.getByRole('button', { name: 'Add to the list: Checkout 2.8.0' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Roll back Checkout', exact: true })).toBeEnabled();
});

test('on the page of an app the name of the group says what is chosen, also where the app cannot be released to it', async ({ page }) => {
  await open(page, 'four', '#/apps/search?to=stage'); // the workflow of Search releases only to Production
  const group = page.getByRole('group', { name: 'Deploy to' });
  await expect(group).toHaveAccessibleName('Deploy to, now Stage');
  await expect(group.getByRole('radio')).toHaveCount(1);
  await expect(group.getByRole('radio')).not.toBeChecked();
  await choose(page, 'Production');
  await expect(group).toHaveAccessibleName('Deploy to, now Production');
});

test('a refusal for Stage that comes while Production is on the screen says that it is for Stage', async ({ page }) => {
  await open(page, 'four', '#/?to=stage');
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect.poll(() => asked(page)).toEqual(['stage: checkout']);
  await choose(page, 'Production');
  await pick(page, 'Checkout').check();
  await page.evaluate(() => window.script.answer({ refuse: { code: 'moved', app: 'checkout', text: 'Git now asks for Checkout 2.7.0.' } }));
  await expect(list(page)).toContainText('Stage: Git now asks for Checkout 2.7.0.');
  await expect(list(page).locator('[data-app="checkout"]')).not.toContainText('Git now asks');
  await choose(page, 'Stage');
  await expect(list(page).locator('[data-app="checkout"]')).toContainText('Git now asks for Checkout 2.7.0.');
  await expect(list(page)).not.toContainText('Stage: Git');
});

test('a start for Stage without an answer holds the app on Stage, and not on Production', async ({ page }) => {
  await open(page, 'four', '#/?to=stage');
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await page.evaluate(() => window.script.answer({ break: 'gone' }));
  await expect(list(page)).toContainText('No answer came back for Checkout 2.8.1 on Stage, so it may have started.');
  await expect(pick(page, 'Checkout')).toHaveCount(0);
  await choose(page, 'Production');
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect.poll(() => asked(page)).toEqual(['stage: checkout', 'prod: checkout']);
  await page.evaluate(() => window.script.answer({ runId: null }));
  await expect(list(page)).toContainText('Sent: Checkout on Production.');
  await list(page).getByRole('button', { name: 'Allow another try: Checkout on Stage' }).click();
  await expect(page.locator('#live')).toHaveText('Checkout can be released again to Stage');
  await choose(page, 'Stage');
  await expect(pick(page, 'Checkout')).toBeEnabled();
});

test('the choice changes between the click and the start: what was approved for Stage goes to Stage', async ({ page }) => {
  await open(page, 'four', '#/?to=stage');
  await pick(page, 'Checkout').check();
  await pick(page, 'Catalog').check();
  await approve(page).evaluate((button: HTMLButtonElement) => { button.click(); location.hash = '#/'; });
  await expect(choice(page, 'Production')).toBeChecked();
  await expect.poll(() => asked(page)).toEqual(['stage: checkout,catalog']);
});

test('while the start for Stage has no answer yet, Production can be rolled back, and a second start for Stage cannot go', async ({ page }) => {
  await open(page, 'four', '#/?to=stage');
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect.poll(() => asked(page)).toEqual(['stage: checkout']);
  await row(page, 'Checkout').getByRole('link', { name: 'Checkout' }).click();
  const back = async (env: string, version: string) => {
    await choose(page, env);
    await page.getByRole('button', { name: 'Roll back Checkout', exact: true }).click();
    await page.getByRole('dialog', { name: `Roll back Checkout on ${env}` }).getByRole('button', { name: `Roll back to ${version}` }).click();
  };
  await back('Stage', '2.6.0');
  await expect(page.getByRole('dialog')).toContainText('Checkout was sent a moment ago.');
  await page.keyboard.press('Escape');
  await back('Production', '2.5.0');
  await expect.poll(() => asked(page)).toEqual(['stage: checkout', 'prod: checkout']);
});

test('the end of a trial empties the list of every environment', async ({ page }) => {
  await open(page, 'four-trial', '#/?to=stage');
  await pick(page, 'Checkout').check();
  await choose(page, 'Production');
  await pick(page, 'Checkout').check();
  await page.evaluate(() => window.script.show('four'));
  await expect(list(page)).toContainText('The trial is over');
  for (const env of ['Stage', 'Production']) { await choose(page, env); await expect(approve(page)).toHaveCount(0); }
});

test('an app stands in the group of the chosen environment, whichever was chosen before', async ({ page }) => {
  await open(page, 'four-gap', '#/?to=test');
  await page.getByRole('combobox', { name: 'Order of the apps' }).selectOption('status');
  await expect(row(page, 'Checkout')).toBeVisible();
  await choose(page, 'Production');
  const ready = page.locator('tbody').filter({ has: page.getByRole('rowheader', { name: /^Ready for Production/ }) });
  await expect(ready.getByRole('link', { name: 'Checkout', exact: true })).toBeVisible();
});

test('two starts without an answer: the focus goes to the one that was just approved', async ({ page }) => {
  await open(page, 'four', '#/?to=stage');
  await page.evaluate(() => { window.script.answers = [{ break: 'gone' }, { break: 'gone' }]; });
  for (const env of ['Stage', 'Production']) {
    await choose(page, env);
    await pick(page, 'Checkout').check();
    await approve(page).click();
    await expect(page.locator('[data-refusal]:focus')).toContainText(`on ${env}`);
  }
});

test('approving for Production keeps the reason why Stage was refused, also when Production is refused too', async ({ page }) => {
  const refuse = (text: string) => ({ refuse: { code: 'moved' as const, app: 'checkout', text } });
  await open(page, 'four', '#/?to=stage');
  await page.evaluate((answers) => { window.script.answers = answers; }, [refuse('Stage moved.'), refuse('Production moved.')]);
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect(list(page)).toContainText('Stage moved.');
  await choose(page, 'Production');
  await pick(page, 'Checkout').check();
  await approve(page).click();
  await expect(list(page)).toContainText('Production moved.');
  await choose(page, 'Stage');
  await expect(list(page).locator('[data-app="checkout"]')).toContainText('Stage moved.');
});

test('a run to Stage is still named after the file stopped naming Stage', async ({ page }) => {
  await open(page, 'four-stage-running');
  await expect(list(page)).toContainText('on Stage');
  await page.evaluate(() => window.script.show('four-stage-failed-last'));
  await expect(page.getByRole('group', { name: 'Deploy to' })).toHaveCount(0);
  await expect(page.locator('#live')).toContainText('Checkout 2.8.1 failed on Stage');
  await expect(list(page).getByRole('listitem').filter({ hasText: 'Checkout' })).toContainText('on Stage');
});

test('a board of today: every click on a link closes the list and the dialog, also when only the empty address got its #/', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('?row=live');
  await pick(page, 'Checkout').check();
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.locator('.list.open')).toHaveCount(1);
  await page.locator('a.home').click();
  await expect(page.locator('.list.open')).toHaveCount(0);
});
