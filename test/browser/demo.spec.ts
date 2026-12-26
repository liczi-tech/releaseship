// What the demo does, seen from outside. Things are found by role and name, or by `data-app`, never by class or
// `data-key`, so the same file holds whatever draws the page.
import { test as base, expect, type Locator, type Page } from '@playwright/test';

const test = base.extend<{ quiet: void }>({
  /** Every test fails on any message in the console. A broken Content-Security-Policy shows up there too. */
  quiet: [async ({ page }, use) => {
    const said: string[] = [];
    page.on('console', (m) => said.push(`${m.type()}: ${m.text()}`));
    page.on('pageerror', (e) => said.push(`error: ${e.message}`));
    await use();
    expect(said).toEqual([]);
  }, { auto: true }],
});

const appLink = (within: Page | Locator, name: string) => within.getByRole('link', { name, exact: true });
/** A row of the table that is about one app, or about one release. */
const appRow = (page: Page, name: string) => page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
const releaseRow = (page: Page, version: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(`^(Released as v)?${version.replaceAll('.', '\\.')} `) }) });
const panel = (page: Page) => page.getByRole('complementary', { name: /^To deploy/ });
const pick = (page: Page, name: string) => page.getByRole('checkbox', { name: new RegExp(`^Add ${name} [\\w.]+ to the list$`) });
const approve = (page: Page) => panel(page).getByRole('button', { name: /^Approve and deploy/ });
const grip = (page: Page, name: string) => panel(page).getByRole('button', { name: new RegExp(`^Move ${name}, \\d of \\d`) });
const inOrder = (page: Page) => panel(page).getByRole('button', { name: 'In this order' });
/** The apps in the list, from top to bottom. */
const order = (page: Page) => panel(page).locator('[data-app]').evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.app));
/** The line of one app in what was approved. */
const approved = (page: Page, name: string) => panel(page).getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });

const three = async (page: Page) => {
  await page.goto('#/');
  for (const name of ['Checkout', 'Payments', 'Storefront']) await pick(page, name).check();
  expect(await order(page)).toEqual(['checkout', 'payments', 'storefront']);
};

/** Takes the grip of one app and holds it over the middle of another, without letting go. */
async function dragOver(page: Page, name: string, other: string) {
  const [from, to] = [await grip(page, name).boundingBox(), await grip(page, other).boundingBox()];
  if (!from || !to) throw new Error('no grip to drag');
  const x = from.x + from.width / 2;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, to.y + to.height / 2, { steps: 8 });
}

test.describe('dashboard', () => {
  test('sorts the apps by name, and by status into four groups when somebody chooses that; the device remembers it', async ({ page }) => {
    await page.goto('#/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbor Shop');
    const names = async () => (await page.getByRole('row').getByRole('rowheader').allInnerTexts()).map((n) => n.split('\n')[0]?.replace(/\s+/g, ' ').trim());
    expect(await names()).toEqual(['Catalog', 'Checkout', 'Kafka', 'Outlet', 'Payments', 'Playground', 'Postgres', 'Proxy', 'Reports', 'Search', 'Storefront', 'Website']);
    const sort = page.getByRole('combobox', { name: 'Order of the apps' });
    await pick(page, 'Checkout').check();
    await appRow(page, 'Checkout').getByRole('button', { name: /^4 releases/ }).click();
    const groups = ['Ready for Production7', 'Checkout', 'Outlet', 'Payments', 'Postgres', 'Reports', 'Storefront', 'Website',
      'Needs attention1', 'Catalog', 'Up to date3', 'Kafka', 'Proxy', 'Search', 'Not shipped to Production1', 'Playground'];
    await sort.focus();
    await sort.selectOption('status');
    expect(await names()).toEqual(groups);
    await expect(sort).toBeFocused();
    await expect(pick(page, 'Checkout')).toBeChecked();
    await expect(appRow(page, 'Checkout').getByRole('button', { name: /^4 releases/ })).toHaveAttribute('aria-expanded', 'true');
    await page.reload();
    await expect(sort).toHaveValue('status');
    expect(await names()).toEqual(groups);
    await page.evaluate(() => localStorage.setItem('order', 'broken'));
    await page.reload();
    await expect(sort).toHaveValue('name');
    await expect(appRow(page, 'Checkout')).toContainText('v2.8.1');
    await expect(appRow(page, 'Checkout')).toContainText('v2.6.0');
    await expect(appRow(page, 'Catalog')).toContainText('The cluster differs from Git');
    await expect(appRow(page, 'Reports')).toContainText('No test environment');
    await page.goto('#/?to=test');
    await expect(appRow(page, 'Search')).toContainText('4c1e8b7 is not healthy on Dev');
    await expect(pick(page, 'Search')).toHaveCount(0);
  });

  test('search narrows the table and keeps the cursor in the field', async ({ page }) => {
    await page.goto('#/');
    const find = page.getByRole('searchbox', { name: 'Find an app' });
    await find.click();
    await page.keyboard.type('ch', { delay: 20 });
    await expect(appRow(page, 'Checkout')).toBeVisible();
    await expect(appRow(page, 'Search')).toBeVisible();
    await expect(appRow(page, 'Catalog')).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('xy', { delay: 20 });
    await expect(find).toHaveValue('cxyh');
    await expect(find).toBeFocused();
    await expect(page.getByText('No app matches.')).toBeVisible();
  });

  test('opens the releases an app is waiting for', async ({ page }) => {
    await page.goto('#/');
    const news = appRow(page, 'Checkout').getByRole('button', { name: /^4 releases/ });
    await expect(news).toHaveAttribute('aria-expanded', 'false');
    await news.click();
    await expect(news).toHaveAttribute('aria-expanded', 'true');
    await expect(news).toBeFocused();
    const line = page.getByRole('table').getByRole('listitem').filter({ hasText: 'Refunds by order line' });
    await expect(line).toContainText('v2.7.0');
    await expect(line).toContainText('Database migration');
    await news.click();
    await expect(line).toHaveCount(0);
  });
});

test.describe('the list', () => {
  test('add one, add all, remove; the button counts', async ({ page }) => {
    await page.goto('#/');
    await expect(panel(page)).toContainText('Nothing chosen yet');
    await pick(page, 'Checkout').check();
    await expect(approve(page)).toHaveText('Approve and deploy 1 app to Production');
    const all = page.getByRole('checkbox', { name: 'Add everything that is ready to the list' });
    await expect(all).toHaveJSProperty('indeterminate', true);
    await all.check();
    await expect(approve(page)).toHaveText('Approve and deploy 7 apps to Production');
    await panel(page).getByRole('button', { name: 'Remove Payments' }).click();
    await expect(approve(page)).toHaveText('Approve and deploy 6 apps to Production');
    await expect(pick(page, 'Payments')).not.toBeChecked();
    await pick(page, 'Website').uncheck();
    await expect(approve(page)).toHaveText('Approve and deploy 5 apps to Production');
    expect(await order(page)).toEqual(['checkout', 'outlet', 'postgres', 'reports', 'storefront']);
  });

  test('a release can be added and removed on the page of its app', async ({ page }) => {
    await page.goto('#/apps/checkout');
    await releaseRow(page, '2.8.0').getByRole('button', { name: 'Add to the list: Checkout v2.8.0' }).click();
    await expect(panel(page)).toContainText('v2.8.0');
    await releaseRow(page, '2.8.0').getByRole('button', { name: 'Remove from the list: Checkout v2.8.0' }).click();
    await expect(approve(page)).toHaveCount(0);
  });

  test('order: drag with the mouse', async ({ page }) => {
    await three(page);
    await expect(inOrder(page)).toHaveAttribute('aria-pressed', 'false');
    await dragOver(page, 'Checkout', 'Storefront');
    await page.mouse.up();
    await expect.poll(() => order(page)).toEqual(['payments', 'storefront', 'checkout']);
    await expect(inOrder(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(grip(page, 'Checkout')).toBeFocused();
  });

  test('order: Escape while dragging puts the row back', async ({ page }) => {
    await three(page);
    const before = await grip(page, 'Checkout').boundingBox();
    await dragOver(page, 'Checkout', 'Storefront');
    expect((await grip(page, 'Checkout').boundingBox())?.y).toBeGreaterThan((before?.y ?? 0) + 40); // it did move
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await order(page)).toEqual(['checkout', 'payments', 'storefront']);
    await expect.poll(async () => (await grip(page, 'Checkout').boundingBox())?.y).toBe(before?.y);
    await expect(inOrder(page)).toHaveAttribute('aria-pressed', 'false');
  });

  test('order: arrow keys on the grip, which keeps the focus', async ({ page }) => {
    await three(page);
    await grip(page, 'Checkout').focus();
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => order(page)).toEqual(['payments', 'checkout', 'storefront']);
    await expect(grip(page, 'Checkout')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => order(page)).toEqual(['payments', 'storefront', 'checkout']);
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => order(page)).toEqual(['payments', 'checkout', 'storefront']);
    await expect(grip(page, 'Checkout')).toBeFocused();
    await expect(page.getByRole('status')).toHaveText('Checkout is now 2 of 3. Apps deploy in this order.');
  });

  test('order: the button that moves an app up', async ({ page }) => {
    await three(page);
    await panel(page).getByRole('button', { name: 'Move Storefront up' }).click();
    await expect.poll(() => order(page)).toEqual(['checkout', 'storefront', 'payments']);
    await expect(panel(page).getByRole('button', { name: 'Move Checkout up' })).toHaveCount(0);
    await expect(inOrder(page)).toHaveAttribute('aria-pressed', 'true');
  });

  test('"Do it in GitHub instead" shows the input of the workflow and the tag', async ({ page }) => {
    await page.goto('#/');
    await pick(page, 'Checkout').check();
    await pick(page, 'Website').check();
    await expect(panel(page).getByText('checkout@9f31c2e', { exact: true })).toBeHidden();
    await panel(page).getByText('Do it in GitHub instead').click();
    await expect(panel(page).getByText('checkout@9f31c2e', { exact: true })).toBeVisible();
    await expect(panel(page).getByText('harbor-shop/infra, Actions, promote.yml, Run workflow')).toBeVisible();
    await expect(panel(page).getByText('Push this tag to harbor-shop/website')).toBeVisible();
    await expect(panel(page).getByText('v2.8.0', { exact: true })).toBeVisible();
  });
});

test.describe('approving', () => {
  test('side by side: all start at once', { tag: '@main' }, async ({ page }) => {
    await page.goto('#/');
    await pick(page, 'Payments').check();
    await pick(page, 'Checkout').check();
    await approve(page).click();
    await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
    for (const part of ['Pipeline checks', 'The workflow is working on it. Nothing new in Git yet', 'Argo CD deploys']) await expect(approved(page, 'Payments')).toContainText(part);
    await expect(pick(page, 'Checkout')).toHaveCount(0);
    await expect(approved(page, 'Payments')).toContainText('Runs on Production');
    await expect(approved(page, 'Checkout')).toContainText('Runs on Production');
    await expect(panel(page).getByRole('heading', { name: 'Finished' })).toBeVisible();
    await page.getByRole('combobox', { name: 'Order of the apps' }).selectOption('status');
    await expect(page.getByRole('rowheader', { name: /^Up to date/ })).toHaveText('Up to date5');
    await panel(page).getByRole('button', { name: 'Clear' }).click();
    await expect(panel(page)).toContainText('Nothing chosen yet');
    await page.getByRole('link', { name: 'Deployments' }).click();
    await expect(page.getByRole('main').getByRole('listitem').filter({ hasText: 'Deployed, was v2.6.0. You, just now' })).toContainText('Running now');
  });

  test('in an order: after a failure the rest does not start and is back in the list', async ({ page }) => {
    await three(page);
    await inOrder(page).click();
    await approve(page).click();
    await expect(approved(page, 'Checkout')).toContainText('Pipeline checks');
    await expect(approved(page, 'Payments')).toContainText('Waits for Checkout');
    await page.getByRole('checkbox', { name: 'Make the next deployment fail' }).check(); // the next one is Payments
    await expect(approved(page, 'Payments')).toContainText('The workflow is working on it. Nothing new in Git yet');
    await expect(approved(page, 'Checkout')).toContainText('Runs on Production');
    await expect(approved(page, 'Storefront')).toContainText('Waits for Payments');
    await expect(approved(page, 'Payments')).toContainText('Failed. v5.0.1 still runs.');
    await expect(panel(page)).toContainText('1 app after it did not start and is back in the list for Production.');
    expect(await order(page)).toEqual(['storefront']);
    await expect(approve(page)).toHaveText('Approve and deploy 1 app to Production');
    await expect(appRow(page, 'Storefront')).toContainText('v6.2.0'); // nothing started
    await expect(pick(page, 'Storefront')).toBeChecked();
  });

  test('"Put back" after a failure', async ({ page }) => {
    await page.goto('#/');
    await page.getByRole('checkbox', { name: 'Make the next deployment fail' }).check();
    await pick(page, 'Checkout').check();
    await approve(page).click();
    await expect(page.getByRole('checkbox', { name: 'Make the next deployment fail' })).not.toBeChecked();
    await expect(appRow(page, 'Checkout')).toContainText('v2.8.1 failed');
    await appLink(appRow(page, 'Checkout'), 'Checkout').click();
    await expect(page.getByRole('main')).toContainText('v2.6.0 still runs, but Git asks for v2.8.1.');
    await expect(page.getByRole('button', { name: 'Back to v2.6.0…' })).toBeVisible();
    await panel(page).getByRole('button', { name: 'Put back…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Roll back Checkout' });
    await expect(dialog).toContainText('Git asks forv2.8.1');
    await dialog.getByRole('button', { name: 'Roll back to v2.6.0' }).click();
    await expect(releaseRow(page, '2.6.0')).toContainText('Running now');
    await expect(page.getByRole('main')).not.toContainText('still runs, but Git asks for');
    await expect(releaseRow(page, '2.8.1')).not.toContainText('Blocked'); // nobody asked for it
    await expect(releaseRow(page, '2.8.1').getByRole('button', { name: 'Add to the list: Checkout v2.8.1' })).toBeEnabled();
  });

  test('"Sync again" puts back what Git says', async ({ page }) => {
    await page.goto('#/apps/catalog');
    await expect(page.getByRole('main')).toContainText('Production differs from Git');
    await page.getByRole('button', { name: 'Sync again…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Sync Catalog again' });
    await expect(dialog).toContainText('Changes made by hand in the cluster will be lost.');
    await dialog.getByRole('button', { name: 'Sync v1.14.1 again' }).click();
    await expect(page.getByRole('main')).toContainText('Argo CD deploys');
    await expect(releaseRow(page, '1.14.1')).toContainText('Running now');
    await expect(releaseRow(page, '1.14.1')).not.toContainText('Out of sync');
    await expect(page.getByRole('main')).not.toContainText('Production differs from Git');
  });
});

test.describe('rollback', () => {
  test('with a block and a reason, then "Unblock"', { tag: '@main' }, async ({ page }) => {
    await page.goto('#/apps/checkout');
    await page.getByRole('button', { name: 'Roll back Checkout to v2.4.0' }).click();
    const dialog = page.getByRole('dialog', { name: 'Roll back Checkout' });
    await expect(dialog).toContainText('Takes back 2 releases');
    await expect(dialog).toContainText('The migration from v2.5.0 is not undone');
    const block = dialog.getByRole('checkbox', { name: 'Block v2.6.0 for every environment, so nobody can deploy it again' });
    await expect(block).not.toBeChecked();
    await expect(dialog.getByRole('textbox')).toHaveCount(0);
    await block.check();
    await expect(dialog).not.toContainText('To take it back'); // the demo has a button for it
    await dialog.getByRole('textbox', { name: 'Reason for blocking' }).fill('Stock is wrong');
    await dialog.getByRole('button', { name: 'Roll back to v2.4.0' }).click();
    await expect(dialog).toBeHidden();
    await expect(approved(page, 'Checkout')).toContainText('The workflow is working on it. Nothing new in Git yet');
    await expect(releaseRow(page, '2.4.0').getByRole('img', { name: 'Part 3 of 5: Written to Git' })).toBeVisible(); // the words are in the list
    await expect(releaseRow(page, '2.4.0')).toContainText('Running now');
    await expect(releaseRow(page, '2.6.0')).toContainText('Blocked');
    await expect(releaseRow(page, '2.6.0')).toContainText('Stock is wrong');
    await page.getByRole('button', { name: 'Unblock v2.6.0' }).click();
    await expect(releaseRow(page, '2.6.0')).not.toContainText('Blocked');
    await expect(page.getByRole('button', { name: 'Add to the list: Checkout v2.6.0' })).toBeEnabled();
  });

  test('without a block, to another version picked in the dialog', async ({ page }) => {
    await page.goto('#/apps/catalog');
    await page.getByRole('button', { name: 'Roll back Catalog', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Roll back Catalog' });
    const version = dialog.getByRole('combobox', { name: 'Version to go back to' });
    await expect(version).toHaveValue('71b0d4a');
    await expect(version).toBeFocused();
    await expect(dialog).toContainText('No database migration in between.');
    await version.selectOption({ label: 'v1.11.0' });
    await expect(dialog).toContainText('Takes back 4 releases');
    await expect(dialog).toContainText('The migration from v1.12.0 is not undone');
    await expect(dialog.getByRole('checkbox', { name: /^Block v1\.14\.1/ })).not.toBeChecked();
    await dialog.getByRole('button', { name: 'Roll back to v1.11.0' }).click();
    await expect(releaseRow(page, '1.11.0')).toContainText('Running now');
    await expect(page.getByRole('main')).not.toContainText('Blocked');
    await expect(releaseRow(page, '1.14.1').getByRole('button', { name: 'Add to the list: Catalog v1.14.1' })).toBeEnabled();
  });

  test('"Block" is a choice for one time: it is not ticked again, and its field moves no button', async ({ page }) => {
    for (const viewport of [{ width: 1280, height: 900 }, { width: 360, height: 740 }]) {
      await page.setViewportSize(viewport);
      await page.goto('#/apps/checkout');
      const dialog = page.getByRole('dialog', { name: 'Roll back Checkout' });
      const block = dialog.getByRole('checkbox', { name: /^Block v2\.6\.0/ });
      const reason = dialog.getByRole('textbox', { name: 'Reason for blocking' });
      for (const _ of ['first', 'second']) {
        await page.getByRole('button', { name: 'Roll back Checkout to v2.4.0' }).click();
        await expect(block).not.toBeChecked();
        await expect(reason).toHaveCount(0);
        const places = () => dialog.evaluate((el) => [...el.querySelectorAll('button, input[type=checkbox]')].map((b) => { const { x, y } = b.getBoundingClientRect(); return [x, y]; }));
        await block.focus();
        const before = await places();
        await page.keyboard.press('Space');
        await expect(reason).toBeVisible();
        expect(await places()).toEqual(before);
        await page.keyboard.press('Tab');
        await expect(reason).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      }
    }
  });

  test('Escape closes the dialog, changes nothing and gives the focus back', async ({ page }) => {
    await page.goto('#/apps/checkout');
    const back = page.getByRole('button', { name: 'Roll back Checkout to v2.4.0' });
    await back.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(back).toBeFocused();
    await expect(releaseRow(page, '2.6.0')).toContainText('Running now');
  });
});

test.describe('the page', () => {
  test('Back returns the focus to the link that was used', { tag: '@main' }, async ({ page }) => {
    await page.goto('#/');
    await pick(page, 'Checkout').check();
    const links = [appLink(appRow(page, 'Storefront'), 'Storefront'), appLink(panel(page), 'Checkout'), page.getByRole('navigation').getByRole('link', { name: /^Search/ })];
    for (const link of links) {
      await link.click();
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
      await expect(page).toHaveTitle(/^(Storefront|Checkout|Search), ReleaseShip demo$/);
      await page.goBack();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbor Shop');
      await expect(link).toBeFocused();
    }
  });

  test('at 360 px no page is wider than the window, and the sheet opens and closes', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('#/');
    await pick(page, 'Checkout').check();
    await pick(page, 'Website').check();
    const width = () => page.evaluate(() => document.documentElement.scrollWidth);
    for (const [address, title] of [['#/deployments', 'Deployments'], ['#/apps/checkout', 'Checkout'], ['#/apps/reports', 'Reports'], ['#/', 'Harbor Shop']] as const) {
      await page.evaluate((to) => { location.hash = to; }, address);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      expect(await width(), address).toBeLessThanOrEqual(360);
    }
    await expect(approve(page)).toBeHidden();
    await panel(page).getByRole('button', { name: 'Review' }).click();
    await expect(approve(page)).toBeVisible();
    expect(await width(), 'with the sheet open').toBeLessThanOrEqual(360);
    await panel(page).getByRole('button', { name: 'Close' }).click();
    await expect(approve(page)).toBeHidden();
  });

  test('each theme sets its colours and survives a reload', async ({ page }) => {
    const paper = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const [light, dark] = ['rgb(255, 255, 255)', 'rgb(7, 24, 39)'];
    const theme = (name: string) => page.getByRole('group', { name: 'Theme' }).getByRole('button', { name });
    await page.goto('#/');
    // The system always says the opposite, so a colour can only come from the choice.
    for (const [name, system, colour] of [['Dark', 'light', dark], ['Light', 'dark', light], ['Auto', 'dark', dark], ['Auto', 'light', light]] as const) {
      await page.emulateMedia({ colorScheme: system });
      await theme(name).click();
      expect(await paper(), name).toBe(colour);
      await page.reload();
      await expect(theme(name)).toHaveAttribute('aria-pressed', 'true');
      expect(await paper(), `${name} after a reload`).toBe(colour);
    }
  });
});

test('the arrow of a list is as far from the border as the text, and the longest text does not touch it', async ({ page }) => {
  await page.goto('#/deployments');
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 740 });
    const { start, end, gap } = await page.getByRole('combobox', { name: 'App' }).evaluate((list: HTMLSelectElement) => {
      const [box, arrow, style] = [list.getBoundingClientRect(), list.parentElement!.querySelector('path')!.getBoundingClientRect(), getComputedStyle(list)];
      const pen = document.createElement('canvas').getContext('2d')!;
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const start = parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
      return { start, end: box.right - arrow.right, gap: arrow.left - box.left - start - Math.max(...[...list.options].map((o) => pen.measureText(o.text).width)) };
    });
    expect(Math.abs(end - start)).toBeLessThan(1.5); // the line of the arrow is 1.7 wide
    expect(gap).toBeGreaterThanOrEqual(8);
  }
});

test.describe('the way between the sign-in and the demo', () => {
  test('"Open demo" works where nobody can sign in, by keyboard, and leads back', async ({ page }) => {
    for (const address of ['/', '/?board=harbor-shop/infra']) {
      await page.goto(address);
      const signIn = page.getByRole('button', { name: 'Sign in with GitHub' });
      await signIn.focus();
      await page.keyboard.press('Tab');
      const demo = page.getByRole('link', { name: 'Open demo' });
      await expect(demo).toBeFocused();
      await expect(demo).toHaveAttribute('href', '/demo');
      expect((await demo.boundingBox())!.width).toBe((await signIn.boundingBox())!.width);
      await expect(page.getByRole('heading')).toHaveText(['ReleaseShip']); // and not "or"
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/demo$/);
      await expect(appRow(page, 'Checkout')).toBeVisible();
      await page.getByRole('link', { name: 'Back to the sign-in' }).click();
      await expect(signIn).toBeVisible();
    }
  });

  test('the single file has no page to go back to', { tag: '@main' }, async ({ page }, { project }) => {
    await page.goto('#/');
    await expect(appRow(page, 'Checkout')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to the sign-in' })).toHaveCount(project.name === 'file' ? 0 : 1);
  });
});
