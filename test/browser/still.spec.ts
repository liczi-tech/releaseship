// The table stands still: another environment changes what it says, and moves nothing. The room is shared as the owner asked.
import { expect, test, type Page } from '@playwright/test';

// On Windows and Linux a scrollbar takes room from the page, and on Linux the letters are wider (each takes whole pixels). A Mac has to find what that breaks.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } }); // Playwright hides them, on Linux too
const LETTERS = process.platform === 'linux' ? '' : 'label.goes { letter-spacing: .43px }';
test.beforeEach(({ page }) => page.addInitScript((letters) => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`::-webkit-scrollbar { width: 15px } ${letters}`);
  document.adoptedStyleSheets = [sheet];
}, LETTERS));

const ENVS = ['Test', 'Stage', 'Production'];
const goal = (page: Page, name: string) => page.getByRole('group', { name: 'Release to' }).getByRole('radio', { name, exact: true });
const head = (page: Page, name: string) => page.getByRole('columnheader', { name, exact: true });
/** A person clicks somewhere on the head, and the pointer stays there. */
const choose = async (page: Page, name: string) => { await head(page, name).click({ position: { x: 20, y: 14 } }); await expect(goal(page, name)).toBeChecked(); };
/** Where everything is and how large: the table, each head, each row, and what a person clicks in a head. */
const places = (page: Page) => page.locator('.matrix').evaluate((table) => {
  const of = (el: Element) => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y + scrollY, width, height].map((n) => Math.round(n * 100) / 100).join(' '); };
  const found: Record<string, string> = { table: of(table) };
  for (const [i, th] of table.querySelectorAll('thead th').entries()) { found[`head ${i}`] = of(th); for (const el of th.querySelectorAll('label.goes')) found[`choice ${i}`] = of(el); }
  for (const tr of table.querySelectorAll('tbody tr')) found[tr.querySelector('.app-link')!.textContent!] = of(tr);
  return found;
});

for (const width of [360, 700, 960, 1280, 1440, 1920]) {
  test(`nothing moves at ${width} px when another environment is chosen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('#/');
    await expect(goal(page, 'Production')).toBeChecked();
    const still = async (when: string) => {
      await choose(page, 'Production');
      const before = await places(page);
      expect(Object.keys(before).length).toBeGreaterThan(15);
      for (const env of ENVS) {
        await head(page, env).hover({ position: { x: 20, y: 14 } });
        expect(await places(page), `${when}, the pointer on ${env}`).toEqual(before);
        await choose(page, env);
        expect(await places(page), `${when}, ${env} is chosen`).toEqual(before);
      }
      return before;
    };
    const rest = await still('at rest');
    if (width > 360) expect(new Set(Object.entries(rest).filter(([name]) => !/^(table|head|choice)/.test(name)).map(([, at]) => at.split(' ')[3])).size, 'every closed row is equally high').toBe(1);

    await choose(page, 'Stage');
    await page.getByRole('checkbox', { name: /^Add Checkout / }).check();
    expect(await still('with an app picked')).toEqual(rest);

    await choose(page, 'Stage');
    const review = page.getByRole('button', { name: 'Review' });
    if (await review.isVisible()) await review.click();
    await page.getByRole('button', { name: /^Approve and deploy/ }).click();
    await expect(page.locator('.matrix .progress')).toBeVisible();
    if (await page.locator('.list.open').count()) await page.getByRole('button', { name: 'Close' }).click();
    expect(await still('while an app deploys')).toEqual(rest);
  });
}

test('the environments share the room, and nothing in a cell touches its lines', async ({ page }) => {
  await page.goto('#/?to=stage');
  await expect(goal(page, 'Stage')).toBeChecked();
  for (const width of [...Array.from({ length: 79 }, (_, i) => 360 + 20 * i), 1261]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => innerWidth - document.documentElement.clientWidth), 'the scrollbar takes room').toBe(15);
    const sides = await page.locator('thead label.goes').evaluateAll((all) => all.map((el) => { const [own, at] = [el.getBoundingClientRect(), el.closest('th')!.getBoundingClientRect()]; return Math.min(own.left - at.left, at.right - own.right); }));
    expect(Math.min(...sides), `"Release here" inside its column at ${width} px`).toBeGreaterThanOrEqual(3.9);
    if (width < 640) continue; // there are no columns
    const [, , ...found] = (await page.locator('.matrix thead tr > *').evaluateAll((all) => all.map((th) => th.getBoundingClientRect().width)));
    const waits = found.pop()!;
    expect(Math.max(...found) - Math.min(...found), `equally wide at ${width} px`).toBeLessThan(0.1);
    expect(waits, `what waits at ${width} px`).toBeLessThanOrEqual(Math.min(280, 2 * found[0]!) + 1);
    const tight = await page.locator('.matrix thead th:is(.free, .goal), .matrix td[data-label]').evaluateAll((cells) => cells.flatMap((cell) => {
      const at = cell.getBoundingClientRect();
      return [...cell.querySelectorAll('.top, .sub, .mark, .progress, label.goes')].flatMap((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const own = el.matches('.top, .sub') ? range.getBoundingClientRect() : el.getBoundingClientRect();
        return own.left - at.left < 4 || at.right - own.right < 4 ? [`${el.textContent || el.className}: ${own.left - at.left} and ${at.right - own.right}`] : [];
      });
    }));
    expect(tight, `at ${width} px`).toEqual([]);
    for (const text of await page.locator('label.goes').evaluateAll((all) => all.map((el) => { const range = document.createRange(); range.selectNodeContents(el); return `${el.textContent}: ${new Set([...range.getClientRects()].filter((r) => r.width > 20).map((r) => Math.round(r.top))).size}`; }))) expect(text, `at ${width} px`).toBe('Release here: 1');
  }
});

test('"No test environment" and the name of its app above it are whole', async ({ page }) => {
  await page.goto('#/');
  const sub = page.locator('.app > .sub', { hasText: 'No test environment' });
  for (const width of [640, 700, 960, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await sub.evaluate((el) => {
      const [words, cell] = [document.createRange(), el.closest('th')!.getBoundingClientRect()];
      words.selectNodeContents(el);
      const { right, bottom } = words.getBoundingClientRect();
      const cut = [...el.parentElement!.children].filter((x) => getComputedStyle(x).overflow !== 'visible' && (x.scrollHeight > x.clientHeight + 1 || x.scrollWidth > x.clientWidth)).map((x) => x.textContent);
      return { cut, inside: right < cell.right - 4 && bottom < cell.bottom };
    }), `at ${width} px`).toEqual({ cut: [], inside: true });
  }
});

test('what is cut in a closed row is whole when it is open, and for a screen reader', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 900 });
  await page.goto('#/?to=stage');
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Website', exact: true }) });
  const more = row.getByRole('button', { name: /Deployed to Stage by the pipeline/ });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  const whole = page.locator('.more').getByText('Deployed to Stage by the pipeline');
  await expect(whole).toBeVisible();
  expect(await whole.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await more.click();
  await expect(page.locator('.more')).toHaveCount(0);
});

/** For each button: how far the middle of the words is from its middle, where button and words are, and the room on both sides of the check mark as it is drawn, up to the edge of the blue: the head of the column, or the button on a card. */
const buttons = (page: Page) => page.locator('label.goes').evaluateAll((all) => all.map((button) => {
  const [box, range, sign] = [button.getBoundingClientRect(), document.createRange(), button.querySelector('path')!];
  range.selectNodeContents([...button.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)!);
  const [words, mark] = [range.getBoundingClientRect(), sign.getBoundingClientRect()]; // without the thickness of the line
  const half = parseFloat(getComputedStyle(sign).strokeWidth) * button.querySelector('svg')!.getBoundingClientRect().width / 16 / 2;
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    off: Math.abs(words.left + words.width / 2 - box.left - box.width / 2),
    place: [box.x, box.y + scrollY, box.width, box.height, words.x, words.width].map(round).join(' '),
    shown: getComputedStyle(sign).visibility === 'visible',
    room: [mark.left - half - (button.closest('th') ?? button).getBoundingClientRect().left, words.left - mark.right - half].map(round),
  };
}));
for (const width of [360, 640, 700, 960, 1280, 1920]) for (const hash of ['#/', '#/apps/checkout']) {
  test(`"Release here" stands in the middle, chosen or not, and the check mark touches nothing: ${hash} at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let places: string[] | undefined;
    for (const [i, env] of ENVS.entries()) {
      await page.goto(`${hash}?to=${env === 'Production' ? 'prod' : env.toLowerCase()}`);
      await expect(goal(page, env)).toBeChecked();
      const found = await buttons(page);
      expect(found.map((b) => b.shown)).toEqual(ENVS.map((_, n) => n === i));
      for (const { off, room } of found) {
        expect(off, `${env} is chosen`).toBeLessThanOrEqual(1);
        expect(Math.min(...room), `the room beside the check mark: ${room}`).toBeGreaterThanOrEqual(width === 640 ? 1 : 2.5); // 4 with the letters of a Mac
      }
      places ??= found.map((b) => b.place);
      expect(found.map((b) => b.place), `${env} is chosen`).toEqual(places);
    }
  });
}
