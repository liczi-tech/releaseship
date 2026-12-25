// The logo that moves while there is nothing to show, on the built page. GitHub or the page's own code is held back, and the clock is played.
import { expect, test as base, type Page } from '@playwright/test';
import { holdBack } from '../fake-github.ts';
import { readyShop } from '../fixtures/harbor-shop.ts';
import { loaded, main, NOW, openShop, row, signIn, signInButton, type Shop } from './shop.ts';

const SLOW = 'GitHub is slow to answer. Still reading…';
const EVERYTHING = /graphql|installations|access_token/;
interface Slow { shop: Shop<ReturnType<typeof readyShop>>; held: ReturnType<typeof holdBack>; pass: (ms: number) => Promise<void>; /** Lets everything go that waits, and all that follows. */ goOn: () => void }
const test = base.extend<{ slow: Slow }>({
  slow: async ({ page, context }, use) => {
    const shop = await openShop(context, readyShop());
    let now = NOW;
    shop.github.now = () => now;
    await page.clock.install({ time: NOW });
    const held = holdBack(shop.github, /never/);
    const goOn = () => { held.hold(/never/); while (held.waiting().length) held.go(/./); };
    await use({ shop, held, goOn, pass: async (ms) => { now += ms; await page.clock.fastForward(ms); } });
    goOn();
    await shop.close();
  },
});
const waiting = (page: Page) => page.locator('.waiting');
const spoken = (page: Page) => waiting(page).getByRole('status');
const signedIn = async (page: Page, { shop }: Slow) => { await page.goto(shop.board); await signIn(page); await loaded(page); };
/** It is there, it moves, and it says what for. */
async function waits(page: Page, text: string) {
  await expect(waiting(page)).toHaveCount(1);
  await expect(waiting(page)).toHaveCSS('display', 'grid'); // without the stylesheet it counts as visible, but nothing is painted yet
  await expect(waiting(page)).toBeVisible();
  await expect(waiting(page).getByText(text).first()).toBeVisible();
  await expect(spoken(page)).toHaveText(text);
  await expect(waiting(page).locator('svg')).toHaveAttribute('aria-hidden', 'true');
  expect(await moving(page)).toBe(2);
}
/** How many parts of the logo move, and that nothing but `transform` and `opacity` does. */
const moving = (page: Page) => waiting(page).evaluate((el) => {
  const all = el.querySelector('.logo')!.getAnimations({ subtree: true });
  for (const a of all) for (const frame of (a.effect as KeyframeEffect).getKeyframes()) for (const key of Object.keys(frame)) if (!['offset', 'computedOffset', 'easing', 'composite', 'transform', 'opacity'].includes(key)) throw new Error(key);
  return all.length;
});
const holdScripts = async (page: Page) => {
  let go = () => {};
  const wait = new Promise<void>((done) => { go = done; });
  await page.route('**/assets/*.js', async (route) => { await wait; await route.continue(); });
  return go;
};

test('the first paint: the logo is there before the code of the page, with the strict headers', async ({ page, slow }) => {
  const go = await holdScripts(page);
  await page.goto(slow.shop.board, { waitUntil: 'commit' });
  await waits(page, 'Opening ReleaseShip…');
  await expect(waiting(page).getByText('Load the page again')).toBeHidden();
  go();
  await expect(signInButton(page)).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
});

test('the code of the page never arrives: the logo stops, and the page says what to do', async ({ page, slow }) => {
  slow.shop.expected.push(/Failed to load resource/);
  await page.route('**/assets/*.js', (route) => route.abort());
  await page.goto(slow.shop.board);
  await expect(waiting(page)).toBeVisible();
  await waiting(page).evaluate((el) => { for (const a of el.getAnimations({ subtree: true })) a.currentTime = 10_200; });
  await expect(waiting(page).getByText('This takes longer than it should. Check your connection, then load the page again.')).toBeVisible();
  expect(await moving(page)).toBe(0);
});

test('while a sign-in is finished', async ({ page, slow: { shop, held, goOn } }) => {
  held.hold(/access_token/);
  await page.goto(shop.board);
  await signInButton(page).click();
  const go = await holdScripts(page);
  await page.getByRole('link', { name: 'mona' }).click();
  await waits(page, 'Opening ReleaseShip…');
  const place = () => waiting(page).locator('svg').boundingBox();
  const first = await place();
  go();
  await waits(page, 'Finishing the sign-in…');
  expect(await place()).toEqual(first); // the same logo goes on
  expect(page.url()).toBe(shop.board); // the code is not in the address any more
  goOn();
  await expect(row(page, 'Checkout')).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
});

test('a sign-in that fails ends it', async ({ page, slow: { shop, held } }) => {
  shop.expected.push(/Failed to load resource/);
  held.hold(/access_token/);
  await page.goto(shop.board);
  await signInButton(page).click();
  await page.getByRole('link', { name: 'mona' }).click();
  await waits(page, 'Finishing the sign-in…');
  held.fail(/./);
  await expect(signInButton(page)).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
});

test('a board until what runs now is there, from the list and back, and the answer is shown at once', async ({ page, slow }) => {
  const { shop, held, goOn } = slow;
  await page.goto(shop.origin);
  held.hold(EVERYTHING);
  await signInButton(page).click();
  await page.getByRole('link', { name: 'mona' }).click();
  await waits(page, 'Finishing the sign-in…');
  held.go(/access_token/);
  await waits(page, 'Looking for your boards…');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your boards');
  goOn();
  await expect(main(page)).toContainText('Read just now.');
  await expect(waiting(page)).toHaveCount(0);

  held.hold(EVERYTHING);
  await main(page).getByRole('link', { name: /Harbor Shop/ }).first().click();
  await waits(page, 'Reading what runs now…');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500)); // nothing that the page itself waits for could end now
  goOn();
  await expect(row(page, 'Checkout')).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
  await page.clock.resume();

  // The list is kept, so it is there at once.
  held.hold(EVERYTHING);
  await main(page).getByRole('link', { name: 'All boards' }).click();
  await expect(main(page).getByRole('region', { name: 'harbor-shop' })).toBeVisible();
  await expect(main(page)).toContainText('Asking GitHub again…');
  await expect(waiting(page)).toHaveCount(0);
});

test('the list of boards: a search that fails ends it, and the next one keeps the problem on the page', async ({ page, slow: { shop, held } }) => {
  shop.expected.push(/Failed to load resource/);
  await page.goto(shop.origin);
  held.hold(/installations/);
  await signIn(page);
  await waits(page, 'Looking for your boards…');
  held.fail(/./);
  await expect(main(page).locator('.alert')).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Look again' }).click();
  await expect.poll(() => held.waiting().length).toBe(1);
  await expect(main(page)).toContainText('Looking for your boards…');
  await expect(waiting(page)).toHaveCount(0);
});

for (const [width, scheme] of [[1280, 'light'], [360, 'dark']] as const) test(`the history of an app, ${width} px, ${scheme}: a small one in its place, and nothing above it moves`, async ({ page, slow: { shop, held, goOn } }) => {
  await page.setViewportSize({ width, height: 800 });
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto(shop.board);
  held.hold(/History|Code|compare|Paths/);
  await signIn(page);
  await expect(row(page, 'Checkout')).toBeVisible();
  await expect(waiting(page)).toHaveCount(0); // a row that waits for its second part keeps its quiet sign
  await row(page, 'Checkout').getByRole('link', { name: 'Checkout', exact: true }).click();
  await waits(page, 'Loading the releases…');
  const tops = () => page.evaluate(() => [...document.querySelectorAll('#page-title, .stage')].map((el) => Math.round(el.getBoundingClientRect().top)));
  const [before, place, size] = [await tops(), await waiting(page).boundingBox(), await waiting(page).locator('svg').boundingBox()];
  expect(size!.height).toBeLessThan(30);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  goOn();
  const table = page.locator('.versions');
  await expect(table).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
  expect(await tops()).toEqual(before);
  expect(Math.abs((await table.locator('..').boundingBox())!.y - place!.y)).toBeLessThan(25); // the padding of the card
});

test('the history that could not be read ends it, and the page says so', async ({ page, slow: { shop, held } }) => {
  shop.expected.push(/Failed to load resource/);
  await page.goto(shop.board);
  held.hold(/History|Code|compare|Paths/);
  await signIn(page);
  await expect(row(page, 'Checkout')).toBeVisible();
  await page.evaluate(() => { location.hash = '#/apps/checkout'; });
  await waits(page, 'Loading the releases…');
  await expect.poll(() => { while (held.waiting().length) held.fail(/./); return waiting(page).count(); }).toBe(0);
  await expect(main(page)).toContainText('GitHub did not give everything about Checkout');
  await expect(page.getByRole('button', { name: 'Read again' })).toBeVisible();
});

const LIMIT = () => new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(NOW / 1000 + 600) } });
for (const [name, answer, text, way] of [
  ['the sign-in has ended', () => new Response('{}', { status: 401 }), 'Your sign-in has ended.', 'Sign in with GitHub'],
  ['no requests are left', LIMIT, 'GitHub answers no more requests for now.', 'Read again'],
  ['GitHub is down', () => new Response('', { status: 502 }), 'GitHub did not answer as expected.', 'Read again'],
  ['there is no network', null, 'GitHub did not answer as expected.', 'Read again'],
  ['there is no board', 'no-file', 'There is no board in harbor-shop/shop', 'Check again'],
] as const) test(`it ends when ${name}, and the way to try again is there`, async ({ page, context, slow }) => {
  const { shop, held } = slow;
  shop.expected.push(/Failed to load resource/);
  await signedIn(page, slow);
  held.hold(/graphql/);
  await (answer === 'no-file' ? page.goto(`${shop.origin}/?board=harbor-shop/shop`) : page.reload());
  await waits(page, 'Reading what runs now…');
  if (answer === null) await context.route('https://api.github.com/**', (route) => route.abort());
  else if (answer !== 'no-file') await context.route('https://api.github.com/**', async (route) => { const a = answer(); await route.fulfill({ status: a.status, headers: { ...Object.fromEntries(a.headers), 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-expose-headers': 'x-ratelimit-remaining, x-ratelimit-reset' }, body: await a.text() }); });
  // The request that is on its way fails, and what follows gets the answer above.
  if (answer === 'no-file') { held.hold(/never/); held.go(/./); } else if (answer === null) held.fail(/./); else { await page.reload(); }
  await expect(page.getByRole('button', { name: way })).toBeVisible();
  await expect(main(page)).toContainText(text);
  await expect(waiting(page)).toHaveCount(0);
});

test('not before 200 ms, and a fast answer is not announced', async ({ page, slow }) => {
  await signedIn(page, slow);
  slow.held.hold(/graphql/);
  await page.reload();
  await waits(page, 'Reading what runs now…');
  const at = (ms: number) => waiting(page).evaluate((el, time) => {
    el.classList.remove('on');
    el.style.animation = 'none';
    el.getBoundingClientRect();
    el.style.animation = '';
    const [appear] = el.getAnimations();
    appear!.pause();
    appear!.currentTime = time;
    return getComputedStyle(el).visibility;
  }, ms);
  expect([await at(0), await at(190), await at(260)]).toEqual(['hidden', 'hidden', 'visible']);

  // The same for the text that is heard.
  await page.clock.pauseAt(NOW + 3_600_000);
  await page.evaluate(() => { history.pushState(null, '', '/'); });
  await page.evaluate(() => { (globalThis as { navigation?: { navigate(to: string): void } }).navigation!.navigate(`/?board=harbor-shop/infra`); });
  await expect(waiting(page)).toHaveCount(1);
  await page.clock.runFor(190);
  await expect(spoken(page)).toHaveText('');
  await page.clock.runFor(20);
  await expect(spoken(page)).toHaveText('Reading what runs now…');
});

test('after 10 seconds it says that GitHub is slow, and each text is heard once', async ({ page, slow }) => {
  const { pass, goOn } = slow;
  await signedIn(page, slow);
  slow.held.hold(/graphql/);
  await page.reload();
  await waits(page, 'Reading what runs now…');
  await spoken(page).evaluate((el) => { new MutationObserver(() => { el.dataset.heard = `${el.dataset.heard ?? ''}${el.textContent}|`; }).observe(el, { childList: true, characterData: true, subtree: true }); });
  await page.waitForTimeout(1_600); // a whole round
  await pass(6_000);
  await expect(waiting(page)).not.toContainText(SLOW);
  await pass(2_500);
  await waits(page, SLOW);
  await expect(waiting(page)).not.toContainText('Reading what runs now…');
  expect(await spoken(page).getAttribute('data-heard')).toBe(`${SLOW}|`);
  goOn();
  await expect(row(page, 'Checkout')).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
});

test('a tab that nobody looks at does not count', async ({ page, slow }) => {
  await signedIn(page, slow);
  slow.held.hold(/graphql/);
  await page.reload();
  await waits(page, 'Reading what runs now…');
  const look = (hidden: boolean) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await look(true);
  await slow.pass(10_500);
  await look(false);
  await slow.pass(5_000);
  await expect(spoken(page)).toHaveText('Reading what runs now…');
  await expect(waiting(page)).not.toContainText(SLOW);
});

test('what it said once it does not take back when somebody looks at the tab again', async ({ page, slow }) => {
  await signedIn(page, slow);
  slow.held.hold(/graphql/);
  await page.reload();
  await waits(page, 'Reading what runs now…');
  await slow.pass(10_000);
  await waits(page, SLOW);
  for (const hidden of [true, false]) await page.evaluate((h) => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await slow.pass(3_000);
  await expect(spoken(page)).toHaveText(SLOW);
});

test('GitHub never answers: after 20 seconds the page gives up, and says so', async ({ page, slow }) => {
  await signedIn(page, slow);
  slow.held.hold(/graphql/);
  await page.reload();
  await waits(page, 'Reading what runs now…');
  await slow.pass(20_000);
  await expect(page.getByRole('button', { name: 'Read again' })).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
});

test('from the first paint to the board it is one wait: the logo does not go away in between', async ({ page, slow }) => {
  await signedIn(page, slow);
  slow.held.hold(/graphql/);
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const real = setInterval;
    real(() => {
      const el = document.querySelector('.waiting');
      const now = !el || !document.styleSheets.length ? 'none' : getComputedStyle(el).visibility; // nothing is painted before the stylesheet
      if (seen.at(-1) !== now) seen.push(now);
    }, 5);
  });
  const go = await holdScripts(page);
  await page.reload({ waitUntil: 'commit' });
  await waits(page, 'Opening ReleaseShip…');
  go();
  await waits(page, 'Reading what runs now…');
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(seen.slice(seen.indexOf('visible'))).toEqual(['visible']);
});

test('not while something is on the screen: a minute read, "Look again", and parts that come later', async ({ page, slow }) => {
  const { shop, held, pass, goOn } = slow;
  await page.goto(shop.board);
  held.hold(/History|Code|compare|Paths/);
  await signIn(page);
  await expect(row(page, 'Checkout')).toBeVisible();
  await expect(main(page)).toContainText('Loading');
  await expect(waiting(page)).toHaveCount(0);
  goOn();
  await loaded(page);
  held.hold(/graphql|installations/);
  await pass(60_000);
  await expect.poll(() => held.waiting().length).toBeGreaterThan(0);
  for (const hash of ['#/', '#/apps/checkout', '#/deployments']) {
    await page.evaluate((to) => { location.hash = to; }, hash);
    await expect(page.locator('#page-title')).toBeVisible();
    await expect(waiting(page)).toHaveCount(0);
  }
  goOn();
  await main(page).getByRole('link', { name: 'All boards' }).click();
  await expect(main(page)).toContainText('Read just now. ');
  await expect(main(page)).not.toContainText('Asking GitHub');
  await pass(6_000);
  held.hold(/installations/);
  await page.getByRole('button', { name: 'Look again' }).click();
  await expect(main(page)).toContainText('Asking GitHub again…');
  await expect(waiting(page)).toHaveCount(0);
});

test('less motion: the logo stands still, also at the first paint, and the text stays', async ({ page, slow }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signedIn(page, slow);
  slow.held.hold(/graphql/);
  const go = await holdScripts(page);
  await page.reload({ waitUntil: 'commit' });
  for (const text of ['Opening ReleaseShip…', 'Reading what runs now…']) {
    await expect(waiting(page).getByText(text).first()).toBeVisible();
    await expect(spoken(page)).toHaveText(text);
    expect(await moving(page)).toBe(0);
    expect(await waiting(page).locator('path').evaluateAll((all) => all.map((p) => getComputedStyle(p).opacity))).toEqual(['1', '1']);
    go();
  }
});

test('the logo of the first paint is the logo', async ({ page, slow }) => {
  const shapes = () => page.locator('.logo').first().evaluate((el) => [el.getAttribute('viewBox'), ...[...el.querySelectorAll('path')].flatMap((p) => [p.getAttribute('class'), p.getAttribute('d')])]);
  const go = await holdScripts(page);
  await page.goto(slow.shop.board, { waitUntil: 'commit' });
  await expect(waiting(page)).toBeVisible();
  const first = await shapes();
  go();
  await expect(signInButton(page)).toBeVisible();
  expect(first).toEqual(await shapes());
});
