// The board while it is still being read, in a browser. GitHub holds its answers back, and each test lets them go one by one.
import { expect, test as base, type Page } from '@playwright/test';
import { FakeGitHub, holdBack } from '../fake-github.ts';
import { board, file, INFRA, kustomization, service, SHOP, versions } from '../fixtures/harbor-shop.ts';
import { loaded, main, NOW, openShop, row, signIn, type Shop } from './shop.ts';

/** One app of each kind, with 14 releases that are out already. What waits brings a migration for Checkout. */
function everyKind() {
  const github = new FakeGitHub();
  const [infra, shop] = [github.repo(INFRA), github.repo(SHOP)];
  const ids = ['billing', 'catalog', 'checkout', 'delivery', 'mailer', 'reports', 'search', 'wishlist'];
  const on = (env: string) => ids.filter((id) => env === 'prod' || id !== 'reports');
  const set = (env: string, version: string, some: string[], state = 'SUCCESS') => {
    const oid = infra.commit({ files: Object.fromEntries(some.map((id) => [file(env, id), kustomization({ [id]: `sha-${version}` }, `namePrefix: a${infra.commits.size}-\n`)])) });
    for (const id of some) infra.status(oid, `argocd/${env}/${id}`, state);
  };
  const build = (message: string, more: Record<string, string> = {}) => {
    // From a branch, so that the paths of every release are asked for one by one.
    const main = shop.branches.main;
    const side = shop.commit({ branch: 'topic', message, ...(main ? { parents: [main] } : {}), files: { ...Object.fromEntries(ids.map((id) => [`services/${id}/a.ts`, message])), ...more } });
    return shop.commit({ message: `Merge: ${message}`, parents: [...(main ? [main] : []), side], files: { ...Object.fromEntries(ids.map((id) => [`services/${id}/a.ts`, message])), ...more } });
  };
  infra.commit({ files: { 'k8s/blocked.yaml': 'blocked: []\n' } });
  const out = Array.from({ length: 14 }, (_, i) => build(`Release ${i + 1}`, i ? {} : { 'libs/a.ts': '1', 'services/checkout/db/1.sql': '1' }));
  const now = out.at(-1)!;
  for (const v of out.slice(0, -1)) for (const env of ['test', 'prod']) set(env, v, on(env));
  const next = build('Pay later, in three parts and without a fee', { 'services/checkout/db/2.sql': '2' });
  for (const v of [now, next]) set('test', v, ['wishlist']); // its result is behind the newest hundred commits
  for (let i = 0; i < 110; i++) infra.commit();
  set('test', now, on('test').filter((id) => id !== 'wishlist'));
  set('prod', now, ids);
  set('test', next, ['billing', 'catalog', 'checkout', 'search']);
  set('test', next, ['mailer'], 'FAILURE');
  infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n- app: search\n  version: sha-${next}\n  reason: The index is broken\n` } });
  const config = board(ids.map((id) => service(id, { migrations: ['services/checkout/db'], ...(id === 'billing' ? { target: null } : id === 'reports' ? { gate: 'none', versions: { prod: versions('reports').prod! } } : {}) })));
  github.serve(config);
  return { github, infra, shop, config, set, build, commits: { next, now, before: out.at(-2)!, out } };
}

const PARTS = /Versions|Results|History|Code|compare|Paths|Files/;
type Held = ReturnType<typeof holdBack>;
interface Slow {
  shop: Shop<ReturnType<typeof everyKind>>;
  held: Held;
  /** Lets one more answer go, or fail, the oldest or the newest one, and waits until the page has it. False: nothing is left. */
  next: (how?: { newest?: boolean; fail?: RegExp }) => Promise<boolean>;
  /** Up to the first table. */
  first: () => Promise<void>;
}
const test = base.extend<{ slow: Slow }>({
  slow: [async ({ page, context }, use) => {
    const shop = await openShop(context, everyKind());
    shop.github.now = () => NOW;
    await page.clock.install({ time: NOW });
    const held = holdBack(shop.github, PARTS);
    await page.goto(shop.board);
    await signIn(page);
    const next: Slow['next'] = async ({ newest = false, fail } = {}) => {
      for (let left = 40; left && held.waiting().length === 0; left--) await page.waitForTimeout(10);
      const what = held.waiting().at(newest ? -1 : 0);
      if (!what) return false;
      const kind = new RegExp(`${what.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
      if (fail?.test(what)) held.fail(kind); else held.go(kind);
      await page.waitForTimeout(40);
      return true;
    };
    await use({ shop, held, next, first: async () => { while (!(await page.getByRole('table').isVisible()) && await next()); await expect(page.getByRole('table')).toBeVisible(); } });
    held.hold(/never/);
    while (held.waiting().length) held.go(/./);
    await shop.close();
  }, { auto: true }],
});
const open = (page: Page, hash: string) => page.evaluate((to) => { location.hash = to; }, hash);
const starts = ({ shop }: Slow) => shop.github.seen.filter((x) => x.endsWith('/dispatches')).length;
const stage = (page: Page, name: string) => page.getByRole('list', { name: 'The way to Production' }).getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) });

/** Where everything stands: each row by its name, each heading, each stage, and the buttons. */
const places = (page: Page) => page.evaluate(() => {
  const found: Record<string, string> = { scroll: String(scrollY) };
  const at = (el: Element) => { const { top, height, left } = el.getBoundingClientRect(); return [top, height, left].map(Math.round).join(); };
  for (const el of document.querySelectorAll('#page-title, thead, .stage, .older')) found[el.id || `${el.tagName} ${el.querySelector('h2')?.textContent ?? ''}`] = at(el);
  for (const tr of document.querySelectorAll('tbody tr')) found[tr.querySelector('.app-link')?.textContent ?? tr.querySelector('th .top')?.textContent ?? tr.querySelector('th')!.firstChild!.textContent!.replace(/^Checking what is ready/, 'Ready')] = at(tr); // the title says less while it loads
  for (const el of document.querySelectorAll('.stage .btn, .tick')) found[`button in ${el.closest('tr')?.querySelector('th')?.firstChild?.textContent ?? el.closest('.stage')?.querySelector('h2')?.textContent}`] = String(Math.round(el.getBoundingClientRect().top));
  return found;
});
/** What was there keeps its place. More may come below. */
const stays = (before: Record<string, string>, now: Record<string, string>, step: string) => {
  const moved = Object.entries(before).filter(([name, place]) => now[name] !== place && (name in now || !name.startsWith('button')));
  expect(moved.map(([name, place]) => `${name}: ${place} -> ${now[name]}`), step).toEqual([]);
};

for (const [width, scheme] of [[1280, 'light'], [1280, 'dark'], [360, 'light'], [360, 'dark']] as const) {
  for (const newest of [false, true]) test(`the dashboard, ${width} px, ${scheme}, ${newest ? 'the newest' : 'the oldest'} answer first: nothing moves, and nothing is claimed`, async ({ page, slow }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 800 });
    await expect(main(page)).toContainText('Reading what runs now…');
    await slow.first();
    const link = row(page, 'Wishlist').getByRole('link', { name: 'Wishlist', exact: true });
    await link.focus();
    const before = await places(page);
    let steps = 0;
    do {
      const text = (await main(page).innerText()).replace(/\s+/g, ' ');
      const waits = /Loading/.test(text);
      expect(text).not.toMatch(/Nothing waits|0 waiting|0 releases|No changes|Changes unknown|not checked|could not/);
      if (waits) {
        expect(text).not.toContain('Ready for');
        expect(text).not.toMatch(/(Ready for Production|Needs attention|Up to date|this board) ?\d/); // no count
        await expect(page.getByRole('checkbox', { name: /^Add everything/ })).toHaveCount(0);
      }
      stays(before, await places(page), `step ${steps}`);
      await expect(link).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      steps++;
    } while (await slow.next({ newest }));
    expect(steps).toBeGreaterThan(4);
    await loaded(page);
    await expect(page.getByRole('checkbox', { name: /^Add / })).toHaveCount(4); // all, Catalog, Checkout and Wishlist
    await expect(main(page)).toContainText('Ready for Production3');
    await expect(row(page, 'Search')).toContainText('is blocked');
    await expect(page.locator('#live')).toHaveText('What waits is there.');
    stays(before, await places(page), 'the end');
  });

  test(`the page of an app, ${width} px, ${scheme}: nothing moves, and the button says that it is loading`, async ({ page, slow }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 800 });
    await slow.first();
    await open(page, '#/apps/checkout');
    await expect(stage(page, 'Test')).toContainText(slow.shop.commits.next.slice(0, 7));
    await expect(stage(page, 'Build')).toContainText('Loading…');
    const button = page.locator('.title .btn');
    await expect(button).toHaveText('Loading…');
    await expect(button).toBeDisabled();
    let before = await places(page);
    do {
      const now = await places(page);
      stays(before, now, 'a part arrived');
      before = { ...before, ...now };
      const text = await main(page).innerText();
      expect(text).not.toMatch(/Never shipped|No changes|Changes unknown|No version found|Not known|No result/);
    } while (await slow.next());
    await expect(button).toHaveText(`Add ${slow.shop.commits.next.slice(0, 7)} to the list`);
    await expect(main(page)).not.toContainText('Loading');
    await expect(main(page)).toContainText('Database migration');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('older releases come with "Show older", and what was loaded costs nothing again', async ({ page, slow }) => {
  slow.held.hold(/never/);
  await slow.first();
  while (await slow.next());
  await loaded(page);
  const asked = () => slow.shop.github.seen.filter((x) => PARTS.test(x)).length;
  await open(page, '#/apps/checkout');
  const rows = page.locator('.versions tbody tr');
  await expect(rows).toHaveCount(10);
  await expect(main(page)).toContainText('10 of 15 releases');
  await expect(main(page)).not.toContainText('Loading');
  slow.held.hold(PARTS);
  const before = asked();
  await page.getByRole('button', { name: 'Show older' }).click();
  await expect(rows).toHaveCount(15);
  await expect(rows.nth(12)).toContainText('Loading the changes…');
  while (await slow.next());
  await expect(rows.nth(12)).toContainText('change');
  await expect(main(page)).not.toContainText('Loading');
  await expect(page.getByRole('button', { name: 'Show older' })).toHaveCount(0);
  const after = asked();
  expect(after).toBeGreaterThan(before);
  await open(page, '#/');
  await open(page, '#/apps/checkout');
  await page.getByRole('button', { name: 'Show older' }).click();
  await expect(rows).toHaveCount(15);
  await expect(main(page)).not.toContainText('Loading');
  expect(asked()).toBe(after);
});

test('a rollback offers the version before without the history, and more versions while they arrive', async ({ page, slow }) => {
  const { before, now, out } = slow.shop.commits;
  await slow.first();
  await open(page, '#/apps/checkout');
  await expect(stage(page, 'Production').getByRole('button')).toHaveText('Loading…');
  slow.held.hold(/never/);
  while (await slow.next());
  await loaded(page);
  await open(page, '#/');
  await open(page, '#/apps/catalog');
  // The history of Catalog was not opened yet.
  slow.held.hold(/Paths/);
  await stage(page, 'Production').getByRole('button', { name: 'Roll back Catalog' }).click();
  const dialog = page.getByRole('dialog');
  const choice = dialog.getByRole('combobox', { name: 'Version to go back to' });
  await expect(choice).toHaveValue(before);
  await expect(dialog.getByRole('button', { name: `Roll back to ${before.slice(0, 7)}` })).toBeEnabled();
  await expect(dialog).not.toContainText(/could not be read|Loading the changes/);
  while (await slow.next());
  slow.held.hold(/never/);
  await expect(dialog).toContainText('13 versions to choose from');
  await expect(choice.getByRole('option')).toHaveCount(13);
  await choice.selectOption(out[0]!);
  await expect(dialog).toContainText('Takes back 13 releases');
  await expect(dialog).not.toContainText('Loading');
  await choice.selectOption(before);
  await dialog.getByRole('button', { name: /^Roll back to/ }).click();
  await expect.poll(() => slow.shop.github.dispatched.map((d) => d.inputs.several)).toEqual([`catalog@${before}`]);
  expect(now).not.toBe(before);
});

test('attack: a click on everything that looks like a release while parts are missing', async ({ page, slow }) => {
  await slow.first();
  do {
    if (!/Loading/.test(await main(page).innerText())) break;
    // Not only what a person can press.
    await page.evaluate(() => { for (const el of document.querySelectorAll<HTMLElement>('main input[type=checkbox]:disabled, main .btn:disabled')) el.click(); });
    await expect(page.getByRole('button', { name: /^Approve and deploy/ })).toHaveCount(0);
  } while (await slow.next());
  expect(starts(slow)).toBe(0);
  await loaded(page);
  await page.getByRole('checkbox', { name: /^Add Checkout / }).check();
  await expect(page.getByRole('complementary', { name: /^To deploy/ })).toContainText('Database migration');
});

for (const [part, what] of [['Paths', '1 releaseCould not be read'], ['Versions', 'Not knownCould not be read'], ['History|compare|Code', 'Not knownCould not be read']] as const) {
  test(`when ${part} fails, the rest of the board stays, the page says what is missing, and "Read again" brings it`, async ({ page, slow }) => {
    slow.shop.expected.push(/status of 502/);
    slow.shop.shop.page = 1; // the code does not come with one page
    await slow.first();
    const versions = await row(page, 'Checkout').getByRole('cell').nth(2).innerText();
    while (await slow.next({ fail: new RegExp(part) }));
    await loaded(page);
    await expect(row(page, 'Checkout')).toContainText(what);
    expect(await row(page, 'Checkout').getByRole('cell').nth(2).innerText()).toBe(versions);
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(main(page)).toContainText('GitHub did not give everything about ');
    await expect(main(page)).toContainText('Could not check what is ready for Production');
    expect(await main(page).innerText()).not.toMatch(/Nothing waits|0 releases|No changes|No database migration/);
    await open(page, '#/apps/checkout');
    await expect(page.locator('.title .btn')).toHaveText('Could not be read');
    await open(page, '#/');
    slow.held.hold(/never/);
    slow.shop.github.now = () => NOW + 10_000;
    await page.clock.fastForward(10_000);
    await page.getByRole('button', { name: 'Read again' }).click();
    await expect(page.getByRole('checkbox', { name: /^Add Checkout / })).toBeEnabled();
    await expect(main(page)).not.toContainText('GitHub did not give everything');
  });
}

test('the deployments of all apps come together, because an older one could belong in between', async ({ page, slow }) => {
  await slow.first();
  await open(page, '#/deployments');
  await expect(main(page)).toContainText('Loading the deployments…');
  while (await slow.next());
  await expect(main(page)).not.toContainText('Loading');
  await expect(page.locator('.log > li')).toHaveCount(31);
  await page.getByRole('button', { name: 'Show older' }).click();
  await expect(page.locator('.log > li')).toHaveCount(61);
});
