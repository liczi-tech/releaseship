// The tour of a board, and the two buttons at the top right: docs/tasks/25-app-tour.md. What it must never do is start, pick or choose anything.
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { readyShop } from '../fixtures/harbor-shop.ts';
import { loaded, main, openShop, signIn, type Shop } from './shop.ts';

const test = base.extend<{ shop: Shop<ReturnType<typeof readyShop>> }>({
  shop: async ({ context }, use) => {
    const shop = await openShop(context, readyShop());
    await use(shop);
    await shop.close();
  },
});
const PROJECT = 'https://github.com/liczi-tech/releaseship';
const start = (page: Page) => page.getByRole('button', { name: 'App tour' });
const step = (page: Page) => page.getByRole('dialog');
const button = (page: Page, name: string) => step(page).getByRole('button', { name, exact: true });
const invitation = (page: Page) => page.getByRole('button', { name: 'Not now' });
const appRow = (page: Page, name: string) => page.locator('tr', { has: page.locator('.app-link', { hasText: name }) });
const STEPS = ['What runs where', 'Choose where to release', 'What waits', 'Pick and approve', 'Follow a release', 'The page of an app'];

/** What the step points at has the frame around it, and is on the screen. */
async function pointsAt(page: Page, target: Locator) {
  await expect.poll(async () => {
    const [frame, at] = [await page.locator('.tour .spot').boundingBox(), await target.boundingBox()];
    return frame && at && [frame.x - at.x, frame.y - at.y, at.x + at.width - frame.x - frame.width, at.y + at.height - frame.y - frame.height].every((d) => d <= 0 && d > -8);
  }).toBe(true);
  await expect(target).toBeInViewport();
}
/** The step is on the screen as a whole, and hides nothing of what it is about. */
async function beside(page: Page) {
  const { width, height } = page.viewportSize()!;
  await expect.poll(async () => {
    const [card, frame] = [(await page.locator('.tour .step').boundingBox())!, (await page.locator('.tour .spot').boundingBox())!];
    const inside = card.x >= 0 && card.y >= 0 && card.x + card.width <= width && card.y + card.height <= height;
    const apart = card.x >= frame.x + frame.width || card.x + card.width <= frame.x || card.y >= frame.y + frame.height || card.y + card.height <= frame.y;
    return [inside, apart];
  }).toEqual([true, true]);
}

test('the demo offers the tour once, quietly, and "Not now" is remembered on this device @main', async ({ page }) => {
  await page.goto('#/');
  await expect(step(page)).toHaveCount(0);
  await expect(invitation(page)).toBeVisible();
  await invitation(page).click();
  await expect(invitation(page)).toHaveCount(0);
  await expect(start(page)).toBeFocused();
  await page.reload();
  await expect(start(page)).toBeVisible();
  await expect(invitation(page)).toHaveCount(0);
});

test('six steps point at the real thing, change nothing, and end where the person was @main', async ({ page }) => {
  await page.goto('#/deployments?to=stage');
  await page.getByRole('combobox', { name: 'App' }).selectOption('checkout');
  await start(page).click();
  const nav = page.locator('nav a', { hasText: 'Deployments' });
  const targets = [appRow(page, 'Checkout'), page.locator('.matrix thead tr'), appRow(page, 'Checkout').locator('td.what'), page.locator('.list'), nav, page.locator('.stage', { has: page.locator('button', { hasText: 'Roll back' }) })];
  for (const [i, title] of STEPS.entries()) {
    await expect(step(page).getByRole('heading')).toHaveText(title);
    await expect(step(page)).toContainText(`${i + 1} of 6`);
    await expect(button(page, 'Back')).toHaveCount(i ? 1 : 0);
    await expect(button(page, 'Skip')).toHaveCount(i < 5 ? 1 : 0);
    if (i < 3) await expect(step(page)).toContainText(i ? 'Stage' : 'environment');
    await pointsAt(page, targets[i]!);
    await beside(page);
    await button(page, i < 5 ? 'Next' : 'Done').click();
  }
  await expect(step(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Deployments');
  await expect(page.getByRole('combobox', { name: 'App' })).toHaveValue('checkout');
  expect(page.url()).toContain('#/deployments?to=stage');
  await expect(start(page)).toBeFocused();
  await expect(page.locator('.list')).toContainText('Nothing chosen yet');
  await page.reload();
  await expect(start(page)).toBeVisible();
  await expect(invitation(page), 'after its end it is not offered again').toHaveCount(0);
});

test('a click beside the step reaches nothing, and "Skip" keeps the search and the place on the page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto('#/');
  const find = page.getByRole('searchbox', { name: 'Find an app' });
  await find.fill('e');
  await page.evaluate(() => scrollTo(0, 120));
  await start(page).evaluate((el) => (el as HTMLElement).click());
  const tick = appRow(page, 'Catalog').getByRole('checkbox', { includeHidden: true });
  for (let i = 0; i < 6; i++) {
    for (const target of [tick, page.locator('label.goes').first()]) {
      const box = await target.count() ? await target.boundingBox() : null; // the last step is on another page
      if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    if (i < 5) await button(page, 'Next').click();
  }
  await button(page, 'Back').click();
  await button(page, 'Skip').click();
  await expect(find).toHaveValue('e');
  expect(await page.evaluate(() => scrollY)).toBe(120);
  await expect(page.locator('.list')).toContainText('Nothing chosen yet');
  await expect(page.getByRole('radio', { name: 'Production' })).toBeChecked();
});

test('with the keyboard: Enter goes on, the focus stays in the step, the arrows stay with the page, Escape and Back end it', async ({ page }) => {
  await page.goto('#/deployments');
  await page.goto('#/');
  await start(page).focus();
  await page.keyboard.press('Enter');
  await expect(button(page, 'Next')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(step(page)).toContainText('2 of 6');
  await expect(button(page, 'Next')).toBeFocused();
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement === document.body || document.activeElement!.closest('dialog') !== null)).toBe(true);
  }
  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown']) await page.keyboard.press(key);
  await expect(step(page)).toContainText('2 of 6');
  await button(page, 'Back').focus();
  await page.keyboard.press('Enter');
  await expect(step(page)).toContainText('1 of 6');
  await expect(button(page, 'Next')).toBeFocused(); // the first step has no "Back"
  await page.keyboard.press('Escape');
  await expect(step(page)).toHaveCount(0);
  await expect(start(page)).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(step(page)).toBeVisible();
  await page.goBack();
  await expect(step(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Deployments');
});

test('a real board: only the button opens it, what is not there is left out, and it only reads', async ({ page, shop }) => {
  await page.goto(shop.board);
  await signIn(page);
  await loaded(page);
  await expect(invitation(page)).toHaveCount(0);
  await start(page).click();
  const before = (await shop.sent()).length;
  const titles = STEPS.filter((title) => title !== 'Choose where to release'); // two environments, so nothing to choose
  for (const [i, title] of titles.entries()) {
    await expect(step(page).getByRole('heading')).toHaveText(title);
    await expect(step(page)).toContainText(`${i + 1} of 5`);
    await beside(page);
    await button(page, i < 4 ? 'Next' : 'Done').click();
  }
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbor Shop');
  const asked = (await shop.sent()).slice(before).filter((r) => r.method !== 'OPTIONS' && !(r.method === 'GET') && !/^\{"query":"query /.test(r.body));
  expect(asked, 'nothing that changes anything').toEqual([]);
  expect(shop.github.dispatched).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('tour'))).toBeNull();
});

test('a board where every app is only shown: no step about a release', async ({ page, shop }) => {
  shop.config.targets = {};
  for (const app of shop.config.apps) app.target = null;
  shop.infra.commit({ files: { '.github/releaseship.json': JSON.stringify(shop.config) } });
  await page.goto(shop.board);
  await signIn(page);
  await loaded(page);
  await start(page).click();
  const seen: string[] = [];
  for (;;) {
    seen.push(await step(page).getByRole('heading').innerText());
    if (await button(page, 'Done').isVisible()) break;
    await button(page, 'Next').click();
    await expect(step(page)).toContainText(`${seen.length + 1} of 3`);
  }
  expect(seen).toEqual(['What runs where', 'What waits', 'Follow a release']);
});

test('on the list of boards no board is open, so the button leads to the tour in the demo, in a tab of its own', async ({ page, context, shop }) => {
  await page.goto(shop.origin);
  await signIn(page);
  await expect(main(page)).toContainText('Read just now');
  const opened = context.waitForEvent('page');
  await page.getByRole('link', { name: 'App tour' }).click();
  const demo = await opened;
  await expect(step(demo).getByRole('heading')).toHaveText('What runs where');
  expect(demo.url()).toBe(`${shop.origin}/demo`);
  await expect(page.getByRole('banner')).toContainText('Signed in as mona');
});

test('the project on GitHub: a plain link in the demo, on a board and under the sign-in', async ({ page, shop }) => {
  const project = page.getByRole('link', { name: 'ReleaseShip on GitHub' });
  const plain = async () => { for (const [name, value] of [['href', PROJECT], ['target', '_blank'], ['rel', 'noopener noreferrer']] as const) await expect(project).toHaveAttribute(name, value); };
  await page.goto('#/');
  await plain();
  await page.goto(shop.board);
  await expect(page.getByRole('button', { name: 'Sign in with GitHub' })).toBeVisible();
  await plain();
  await signIn(page);
  await loaded(page);
  await plain();
});

test('the two buttons stand at the top right in the first line, and every step fits, from 360 to 1920 px', async ({ page }) => {
  for (const width of [360, 414, 640, 760, 900, 1024, 1280, 1920]) {
    await page.setViewportSize({ width, height: 740 });
    await page.goto('about:blank');
    await page.goto('#/');
    const ways = page.locator('.corner .ways-out');
    const box = (await ways.boundingBox())!;
    expect(box.x + box.width, `${width} px`).toBeLessThanOrEqual(width);
    expect(box.y + box.height, `one line at ${width} px`).toBeLessThanOrEqual(56);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width} px`).toBeLessThanOrEqual(width);
    // Nothing lies over them, and they lie over nothing.
    const hidden = await page.locator('.corner :is(button, a), .side :is(a, button)').evaluateAll((all) => all.filter((el) => { const { x, y, width: w, height: h } = el.getBoundingClientRect(); return w > 0 && y + h < innerHeight && ![[x + 2, y + h / 2], [x + w - 2, y + h / 2]].every(([a, b]) => el.contains(document.elementFromPoint(a!, b!))); }).map((el) => el.textContent));
    expect(hidden, `${width} px`).toEqual([]);
    await start(page).click();
    for (let i = 0; i < 6; i++) {
      await expect(step(page)).toContainText(`${i + 1} of 6`);
      await beside(page);
      await button(page, i < 5 ? 'Next' : 'Done').click();
    }
  }
});

test('where the system takes the colours away, the frame is still there', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('#/');
  await start(page).click();
  await expect(page.locator('.tour .spot')).toHaveCSS('border-top-width', '2px');
  await expect(page.locator('.tour .spot')).toHaveCSS('border-top-style', 'solid');
});
