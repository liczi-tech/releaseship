// The list of boards after the sign-in, in a real browser on the built page: docs/tasks/11-find-boards.md. How it is read and kept is in test/boards.test.ts.
import { expect, test as base, type Page } from '@playwright/test';
import { INFRA, readyShop } from '../fixtures/harbor-shop.ts';
import { FILE, main, NOW, openShop, signIn, signInButton, type Shop } from './shop.ts';

const HOUR = 3_600_000;
const test = base.extend<{ shop: Shop<ReturnType<typeof readyShop>> }>({
  shop: async ({ context }, use) => {
    const shop = await openShop(context, readyShop());
    await use(shop);
    await shop.close();
  },
});
const title = (page: Page) => page.getByRole('heading', { level: 1 });
const link = (page: Page, name: string | RegExp) => main(page).getByRole('link', { name });
const card = (page: Page, name: string) => main(page).getByRole('region', { name });
const entry = (page: Page) => page.evaluate(() => localStorage.getItem('boards'));
const everything = (page: Page) => page.evaluate(() => [document.documentElement.outerHTML, document.title, location.href, JSON.stringify({ ...sessionStorage }), JSON.stringify({ ...localStorage })].join('\n'));
/** A board in another repository of the same owner, or of another one. */
function put({ github, config }: Pick<Shop, 'github' | 'config'>, repo: string, name: string) {
  const own = JSON.parse(JSON.stringify(config).replaceAll(INFRA, repo).replaceAll('harbor-shop/', `${repo.split('/')[0]}/`));
  github.repo(repo).commit({ files: { [FILE]: JSON.stringify({ ...own, title: name }) } });
}
const found = (page: Page) => expect(main(page)).toContainText('Read just now. ');
const list = async (page: Page, shop: { origin: string }) => { await page.goto(shop.origin); await signIn(page); await found(page); await expect(main(page)).not.toContainText('Asking GitHub'); };

test('after the sign-in the list is there, a single board is not opened by itself, and one click opens it', async ({ page, shop }) => {
  await list(page, shop);
  await expect(title(page)).toHaveText('Your boards');
  await expect(page).toHaveTitle('Your boards, ReleaseShip');
  expect(page.url()).toBe(`${shop.origin}/`);
  const account = card(page, 'harbor-shop');
  await expect(account.getByRole('link')).toHaveText(['Harbor Shopharbor-shop/infra']);
  await expect(account.getByText('harbor-shop/shop')).toBeHidden(); // folded
  await account.getByText('1 repository, no board file').click();
  await expect(account.getByText('harbor-shop/shop')).toBeVisible();
  await expect(main(page)).toContainText('Only accounts where the App is installed, and there only the repositories you have access to.');
  await expect(link(page, 'Install on GitHub')).toHaveAttribute('href', 'https://github.com/apps/harbor-shop-releases/installations/new');
  await expect(main(page)).toContainText('single sign-on');
  await expect(page.getByRole('searchbox')).toHaveCount(0);

  await account.getByRole('link').click();
  await expect(title(page)).toHaveText('Harbor Shop');
  expect(page.url()).toBe(shop.board);
  await link(page, 'All boards').click();
  await expect(title(page)).toHaveText('Your boards');
  await expect(card(page, 'Recent').getByRole('link')).toHaveText(['Harbor Shopharbor-shop/infra, default branch']);
});

test('Back and Forward go between the list and a board, and nobody is signed out', async ({ playwright }) => {
  // The whole Chromium with its memory for Back, as in login.spec.ts: there a page that comes back signs out.
  const browser = await playwright.chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--disable-back-forward-cache'] });
  const context = await browser.newContext();
  const shop = await openShop(context, readyShop());
  try {
    const page = await context.newPage();
    await list(page, shop);
    await link(page, /Harbor Shop/).click();
    await expect(title(page)).toHaveText('Harbor Shop');
    for (const [move, name] of [['back', 'Your boards'], ['forward', 'Harbor Shop'], ['back', 'Your boards']] as const) {
      await page.evaluate((to) => { history[to](); }, move);
      await expect(title(page)).toHaveText(name);
      await expect(page.getByRole('banner')).toContainText('Signed in as mona');
    }
    await found(page);
    // Back after a sign-out finds nothing.
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(main(page)).toContainText('You are signed out.');
    await page.evaluate(() => { history.forward(); });
    await expect(signInButton(page)).toBeVisible();
    await page.evaluate(() => { history.back(); });
    await expect.poll(() => page.url()).toBe(`${shop.origin}/`);
    await expect(signInButton(page)).toBeVisible();
    expect(await everything(page)).not.toMatch(/mona|must_not_leak|Harbor Shop|harbor-shop/i);
  } finally { await browser.close(); }
  await shop.close();
});

test('two people one after the other: the second never sees the list of the first, also not for a moment', async ({ page, shop }) => {
  await list(page, shop);
  await link(page, /Harbor Shop/).click();
  await expect(title(page)).toHaveText('Harbor Shop');
  shop.expected.push(/Failed to load resource/);
  shop.github.tokens.clear(); // GitHub ends the sign-in, so nobody signed out
  await page.goto(shop.origin);
  await expect(main(page)).toContainText('Your sign-in has ended.');
  expect(await entry(page)).toContain('Harbor Shop'); // for the same person only
  await expect(main(page)).not.toContainText(/harbor/i);
  const first = /mona|Harbor Shop|harbor-shop\/shop|default branch/; // the page itself names harbor-shop/infra as an example

  shop.github.people.hubert!.hidden.add('harbor-shop');
  let go = () => {};
  const wait = new Promise<undefined>((done) => { go = () => done(undefined); });
  shop.github.instead = (what) => (what === 'GET /user/installations' ? wait : undefined);
  await signIn(page, 'hubert');
  await expect(main(page)).toContainText('Looking for your boards…');
  expect(await everything(page)).not.toMatch(first);
  go();
  await expect(main(page)).toContainText('The App is not installed anywhere that you have access to.');
  await expect(main(page)).toContainText('Already asked? GitHub has sent the owner an email. Look again when it is approved.');
  expect(await everything(page)).not.toMatch(first);
});

test('two tabs: one signs out while the other still reads, and its late answer does not write the entry again', async ({ page, context, shop }) => {
  await list(page, shop);
  const other = await context.newPage();
  await list(other, shop);
  let go = () => {};
  const wait = new Promise<undefined>((done) => { go = () => done(undefined); });
  shop.github.instead = (what) => (what.endsWith('BoardFiles') ? wait : undefined);
  await page.getByRole('button', { name: 'Look again' }).click();
  await expect(main(page)).toContainText('Asking GitHub again…');
  await other.getByRole('button', { name: 'Sign out' }).click();
  await expect(main(other)).toContainText('You are signed out.');
  await expect.poll(() => entry(page)).toBe(null);
  go();
  await expect(main(page)).not.toContainText('Asking GitHub again…');
  expect(await entry(page)).toBe(null);
  // Both in the same moment: what this tab wrote before it heard of the sign-out goes too.
  await page.evaluate(() => { localStorage.setItem('boards', JSON.stringify({ person: 1, at: 1, list: null, recent: [] }).replace('1,"list"', `${Date.now()},"list"`)); dispatchEvent(new StorageEvent('storage', { key: 'boards', newValue: null })); });
  expect(await entry(page)).toBe(null);
});

test('the list of last time is there at once with its age, a failed read keeps it and says so, and "Look again" asks at once', async ({ page, shop }) => {
  let now = NOW;
  shop.github.now = () => now;
  await page.clock.install({ time: NOW });
  await list(page, shop);
  now += 3 * HOUR;
  await page.clock.fastForward(3 * HOUR);
  let go = () => {};
  const wait = new Promise<Response>((done) => { go = () => done(new Response('', { status: 502 })); });
  shop.github.instead = (what) => (what === 'GET /user/installations' ? wait.then((r) => r.clone()) : undefined);
  shop.expected.push(/Failed to load resource/);
  await page.reload();
  await expect(main(page)).toContainText('Read 3 hours ago. Asking GitHub again…');
  await expect(link(page, /Harbor Shop/)).toBeVisible();
  go();
  await expect(main(page)).toContainText('GitHub did not answer as expected. Try again in a minute.What you see was read 3 hours ago.');
  await expect(link(page, /Harbor Shop/)).toBeVisible();
  shop.github.instead = () => undefined;
  put(shop, 'harbor-shop/second', 'Second Shop');
  await page.getByRole('button', { name: 'Look again' }).press('Enter');
  await expect(link(page, /Second Shop/)).toBeVisible();
  await expect(main(page)).toContainText('Read just now.');
  await expect(page.getByRole('status')).toHaveText('2 boards found');
  await expect(page.getByRole('button', { name: 'Look again' })).toBeFocused();
});

test('what the list cannot tell has a sentence of its own: paused, not whole, not known, mistakes, no board', async ({ page, shop }) => {
  const { github } = shop;
  for (const [id, login, paused] of [[8, 'asleep', '2026-12-01T00:00:00Z'], [9, 'broken', null], [10, 'empty', null]] as const) github.installations.push({ id, account: { login }, suspended_at: paused, permissions: {} });
  shop.infra.commit({ files: { [FILE]: '{ oops' } });
  shop.expected.push(/Failed to load resource/);
  github.instead = (what) => { if (what.includes('/9/')) return Response.json({}, { status: 404 }); if (what.endsWith('BoardFiles')) delete github.repos['harbor-shop/shop']; return undefined; };
  await list(page, shop);
  await expect(card(page, 'asleep')).toContainText('The App is paused for this account. An owner can switch it on again.');
  await expect(card(page, 'broken')).toContainText('Not all of its repositories are listed here, so a board can be missing.');
  await expect(card(page, 'empty')).toContainText('The App reaches no repository here that you have access to.');
  await expect(card(page, 'harbor-shop').getByRole('link')).toHaveText(['harbor-shop/infraIts board file has mistakes. Open it to read them', 'harbor-shop/shopNot known whether it has a board. Open it to try']);
  await expect(main(page)).toContainText('No board was found, but not everything could be read.');
  await expect(main(page)).not.toContainText('no board file');
  await link(page, /mistakes/).click();
  await expect(main(page)).toContainText('has to be corrected:');
  await expect(link(page, 'All boards')).toBeVisible();

  github.installations = github.installations.slice(0, 1);
  github.instead = () => undefined;
  shop.infra.commit({ files: { [FILE]: null } });
  await link(page, 'All boards').click();
  await expect(main(page)).toContainText('No repository here has a board yet. A board is the file .github/releaseship.json on the default branch.');
});

test('more than 1,000 repositories: it says where the search stops', async ({ page, shop }) => {
  for (let i = 0; i < 1000; i++) shop.github.repo(`harbor-shop/r${i}`);
  await list(page, shop);
  await expect(main(page)).toContainText('The search stops at 1,000 repositories, and there may be more. Any other board opens by its address, below.');
});

test('more than 10 repositories: a field finds one by its name or the title of its board', async ({ page, shop }) => {
  for (let i = 0; i < 9; i++) shop.github.repo(`harbor-shop/r${i}`);
  await list(page, shop);
  await page.getByRole('searchbox', { name: 'Find a repository or a board' }).fill(' R7 ');
  await expect(main(page).getByText('harbor-shop/r7')).toBeVisible(); // the fold opens
  await expect(link(page, /Harbor Shop/)).toHaveCount(0);
  await page.getByRole('searchbox').fill('harbor shop');
  await expect(link(page, /Harbor Shop/)).toBeVisible();
  await page.getByRole('searchbox').fill('nothing');
  await expect(main(page)).toContainText('No repository or board has “nothing” in its name.');
});

test('a board on a branch is remembered as recent, always with its branch, and leads back to that branch', async ({ page, shop }) => {
  shop.infra.commit({ branch: 'trial/a&board=x', files: { [FILE]: JSON.stringify({ ...shop.config, title: 'The trial' }) } });
  await page.goto(`${shop.board}&branch=${encodeURIComponent('trial/a&board=x')}`);
  await signIn(page);
  await expect(title(page)).toHaveText('The trial');
  await link(page, 'All boards').click();
  await found(page);
  const recent = card(page, 'Recent').getByRole('link');
  await expect(recent).toHaveText(['The trialharbor-shop/infra, branch trial/a&board=x']);
  await recent.click();
  await expect(title(page)).toHaveText('The trial');
  await expect(main(page)).toContainText('harbor-shop/infra, branch trial/a&board=x');
});

test('typing an address stays possible', async ({ page, shop }) => {
  await list(page, shop);
  await page.getByText('Open a board by its address').click();
  await page.getByRole('textbox', { name: 'Repository with the board' }).fill(INFRA);
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveText('Harbor Shop');
});

test('leaving a board asks first when that would lose the list or a start without an answer', async ({ page, shop }) => {
  await page.goto(shop.board);
  await signIn(page);
  const said: string[] = [];
  let accept = false;
  page.on('dialog', (d) => { said.push(d.message()); void (accept ? d.accept() : d.dismiss()); });
  await page.getByRole('checkbox', { name: /^Add Catalog / }).check();
  await link(page, 'All boards').click();
  await expect(title(page)).toHaveText('Harbor Shop');
  expect(said.splice(0)).toEqual(['If you leave this board, your list is lost. Leave anyway?']);

  shop.expected.push(/Failed to load resource/);
  shop.github.losesAnswers = true;
  await page.getByRole('button', { name: 'Approve and deploy 1 app' }).click();
  await expect(page.getByRole('complementary')).toContainText('may have started');
  expect(shop.github.dispatched).toHaveLength(1);
  await link(page, 'All boards').click();
  expect(said.splice(0)).toEqual(['It is not known yet what became of your last start. If you leave, the page forgets it and cannot warn you before a second one. Leave anyway?']);
  await expect(title(page)).toHaveText('Harbor Shop');
  accept = true;
  await link(page, 'All boards').click();
  await expect(title(page)).toHaveText('Your boards');
  expect(shop.github.dispatched).toHaveLength(1);
});

test('attack: a hostile title and hostile names stay text, and a link leads only where its name says', async ({ page, shop }) => {
  const evil = `<img src=x onerror="window.hacked=1"><script>window.hacked=2</script> evil/other \u202e\u2066 ${'W'.repeat(5000)}`;
  put(shop, INFRA, evil);
  put(shop, `harbor-shop/${'x'.repeat(100)}`, 'javascript:window.hacked=3');
  shop.github.installations.push({ id: 8, account: { login: `${evil}` }, suspended_at: '2026-12-01T00:00:00Z', permissions: {} });
  await page.setViewportSize({ width: 360, height: 740 });
  await list(page, shop);
  await link(page, /<img src=x/).click();
  await expect(title(page)).toContainText('<img src=x');
  expect(page.url()).toBe(shop.board);
  await link(page, 'All boards').click();
  await found(page);
  await page.reload(); // now also from the storage
  await found(page);
  const links = await main(page).locator('.links a').evaluateAll((all) => all.map((a) => [(a as HTMLAnchorElement).getAttribute('href'), a.lastElementChild!.textContent]));
  expect(links).toEqual([[`/?board=${INFRA}`, `${INFRA}, default branch`], [`/?board=${INFRA}`, INFRA], [`/?board=harbor-shop/${'x'.repeat(100)}`, `harbor-shop/${'x'.repeat(100)}`]]);
  expect(await main(page).innerText()).not.toMatch(/[\u202a-\u202e\u2066-\u2069]/);
  expect(await page.evaluate(() => [document.querySelectorAll('main img[src="x"], script:not([src]), a[href^="javascript"]').length, (window as any).hacked, document.documentElement.scrollWidth])).toEqual([0, undefined, 360]);
});

test('attack: a title with a tower of marks does not cover the name of its repository, and two branches do not look the same', async ({ page, shop }) => {
  const nameOf = async (branch: string, name: string) => {
    shop.infra.commit({ branch, files: { [FILE]: JSON.stringify({ ...shop.config, title: name }) } });
    await page.goto(`${shop.board}&branch=${encodeURIComponent(branch)}`);
    if (await signInButton(page).isVisible()) await signIn(page);
    await expect(title(page)).toHaveText(name);
    await page.goto(shop.origin);
    await found(page);
    const { x, y, width, height } = (await card(page, 'Recent').getByRole('link').first().locator('.sub').boundingBox())!;
    return page.screenshot({ clip: { x, y: y + 2, width, height: height - 2 } }); // the two lines share a row of pixels
  };
  await page.goto(shop.board);
  await signIn(page);
  const plain = await nameOf('demo', 'Harbor');
  expect(plain.equals(await nameOf('demo', `H${'\u0333'.repeat(150)}arbor`)), 'the name is drawn as without the marks').toBe(true);
  expect((await nameOf('\u05d0\u05d1/1', 'Harbor')).equals(await nameOf('1/\u05d0\u05d1', 'Harbor'))).toBe(false);
});

test('attack: what is in the storage and is not from this page is deleted, and nothing of it is shown', async ({ page, shop }) => {
  await list(page, shop);
  const kept = (await entry(page))!;
  let go = () => {};
  const wait = new Promise<undefined>((done) => { go = () => done(undefined); });
  shop.github.instead = (what) => (what === 'GET /user/installations' ? wait : undefined);
  await page.evaluate((text) => localStorage.setItem('boards', text), kept.replace('"harbor-shop/infra"', '"//evil.example/"'));
  await page.reload();
  await expect(main(page)).toContainText('Looking for your boards…');
  expect(await everything(page)).not.toContain('evil');
  go();
  await expect(link(page, /Harbor Shop/)).toBeVisible();
});

test('the list with the keyboard: a link, the fold and the way back', async ({ page, shop }) => {
  await list(page, shop);
  await link(page, /Harbor Shop/).focus();
  await page.keyboard.press('Tab');
  await expect(main(page).locator('summary').first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(main(page).getByText('harbor-shop/shop')).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveText('Harbor Shop');
  await link(page, 'All boards').focus();
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveText('Your boards');
  await page.getByRole('button', { name: 'Sign out' }).focus();
  await page.keyboard.press('Enter');
  await expect(title(page)).toBeFocused(); // the button is gone
});

test('the list at 360 px and wide, in light and dark: nothing is wider than the window, and what can be pressed is large enough', async ({ page, shop }) => {
  for (const name of ['mona', 'northwind']) shop.github.installations.push({ id: name.length, account: { login: name }, suspended_at: name === 'northwind' ? '2026-12-01T00:00:00Z' : null, permissions: {} });
  put(shop, 'mona/tools', 'Tools');
  for (let i = 0; i < 9; i++) shop.github.repo(`harbor-shop/service-${i}`);
  shop.infra.commit({ branch: 'trial/release-demo', files: { [FILE]: JSON.stringify({ ...shop.config, title: 'Harbor Shop, trial' }) } });
  await page.goto(`${shop.board}&branch=trial/release-demo`);
  await signIn(page);
  await expect(title(page)).toHaveText('Harbor Shop, trial');
  await link(page, 'All boards').click();
  await found(page);
  await expect(card(page, 'mona')).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const box of await main(page).locator('.links a').evaluateAll((all) => all.map((a) => a.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(44);
  }
});
