// What the board says when something is not known, one test per row of the table in docs/tasks/02-react-board.md, and
// what it does with answers that the demo never gives. The states come from states.tsx, on a dev server of its own.
import { test as base, expect, type Locator, type Page } from '@playwright/test';
import type { ReleaseRequest } from '../../src/contract.ts';

const test = base.extend<{ quiet: void }>({
  quiet: [async ({ page }, use) => {
    const said: string[] = [];
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) said.push(m.text()); });
    page.on('pageerror', (e) => said.push(e.message));
    await use();
    expect(said).toEqual([]);
  }, { auto: true }],
});

const main = (page: Page) => page.getByRole('main');
const panel = (page: Page) => page.getByRole('complementary', { name: /^To deploy/ });
const row = (page: Page, name: string) => page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
const releaseRow = (page: Page, version: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(`^${version.replaceAll('.', '\\.')} `) }) });
const stage = (page: Page, name: string) => page.getByRole('list', { name: 'The way to Production' }).getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) });
const mark = (within: Locator, name: string) => within.getByRole('img', { name, exact: true });
const bar = (within: Page | Locator) => within.getByRole('img', { name: /^(Part \d of \d|All \d parts|\d of \d parts)/ });
const pick = (page: Page, name: string) => page.getByRole('checkbox', { name: new RegExp(`^Add ${name} `) });
const approve = (page: Page) => panel(page).getByRole('button', { name: /^Approve and deploy/ });
const order = (page: Page) => panel(page).locator('[data-app]').evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.app));
const grip = (page: Page, name: string) => panel(page).getByRole('button', { name: new RegExp(`^Move ${name}, `) });

const dashboard = (page: Page, state: string) => page.goto(`?row=${state}#/`);
const checkout = (page: Page, state: string) => page.goto(`?row=${state}#/apps/checkout`);
const show = (page: Page, state: string) => page.evaluate((to) => window.script.show(to), state);
const asked = (page: Page): Promise<ReleaseRequest[]> => page.evaluate(() => window.script.asked);
const RUN = 'https://github.com/harbor-shop/infra/actions/runs/1';

test.describe('what is not known', () => {
  test('no place: "Version not readable" and the text of the gap', async ({ page }) => {
    await dashboard(page, 'no-place');
    const text = 'Version not readable: GitHub has no file k8s/prod/checkout/kustomization.yaml.';
    await expect(row(page, 'Checkout')).toContainText(`Version not readable${text}`); // the cell, then the reason
    await expect(mark(row(page, 'Checkout'), 'Version not readable')).toBeVisible();
    await expect(pick(page, 'Checkout')).toHaveCount(0);
    await checkout(page, 'no-place');
    await expect(stage(page, 'Production')).toHaveText(`ProductionNot known${text}`);
    await expect(main(page)).not.toContainText('Running now');
  });

  test('health unknown: a neutral mark, the version, "No result reported"', async ({ page }) => {
    await dashboard(page, 'unknown');
    const cell = row(page, 'Checkout').getByRole('cell').nth(2);
    await expect(cell).toHaveText('2.6.0No result reported');
    await expect(mark(cell, 'No result reported')).toHaveClass('mark none');
    await checkout(page, 'unknown');
    await expect(stage(page, 'Production')).toContainText('No result reported');
    for (const place of [stage(page, 'Production'), releaseRow(page, '2.6.0').getByRole('cell').last()]) {
      await expect(mark(place, 'No result reported')).toBeVisible();
      await expect(place).not.toContainText(/Healthy|Running now/);
      await expect(mark(place, 'Healthy')).toHaveCount(0);
    }
  });

  test('health syncing: a blue mark, "Deploying", and the new version is not shown as running', async ({ page }) => {
    await dashboard(page, 'syncing');
    const cell = row(page, 'Checkout').getByRole('cell').nth(2);
    await expect(cell).toHaveText('To 2.8.1Deploying');
    await expect(mark(cell, 'Deploying')).toHaveClass('mark run');
    await checkout(page, 'syncing');
    await expect(stage(page, 'Production')).toContainText('To 2.8.1Deploying');
    await expect(mark(releaseRow(page, '2.8.1'), 'Deploying')).toBeVisible();
    await expect(main(page)).not.toContainText('Running now');
    await page.goto('?row=syncing#/deployments');
    await expect(main(page)).not.toContainText('Running now');
  });

  test('wanted without a version: "X failed. What runs now is not known."', async ({ page }) => {
    await dashboard(page, 'failed-unknown');
    await expect(row(page, 'Checkout')).toContainText('2.8.1 failed. What runs now is not known.');
    await expect(mark(row(page, 'Checkout'), 'Failed')).toBeVisible();
    await checkout(page, 'failed-unknown');
    await expect(stage(page, 'Production')).toContainText('Not known2.8.1 failed');
    await expect(main(page)).toContainText('2.8.1 failed. What runs now is not known.');
    await expect(main(page)).not.toContainText('still runs');
    await page.getByRole('button', { name: 'Back to 2.6.0…' }).click();
    await expect(page.getByRole('dialog', { name: 'Roll back Checkout' })).toContainText('Git asks for2.8.1');
  });

  test('wanted with a version: "X failed. Y still runs."', async ({ page }) => {
    await checkout(page, 'failed-known');
    await expect(stage(page, 'Production')).toContainText('2.6.02.8.1 failed');
    await expect(mark(stage(page, 'Production'), 'Failed')).toBeVisible();
    await expect(main(page)).toContainText('2.6.0 still runs, but Git asks for 2.8.1.');
    await expect(page.getByRole('button', { name: 'Back to 2.6.0…' })).toBeVisible();
  });

  test('sync missing on a live board: nothing about sync', async ({ page }) => {
    await checkout(page, 'live');
    await expect(stage(page, 'Production')).toContainText(/Healthy, 9 days ago/);
    await expect(main(page)).not.toContainText(/sync/i);
    await dashboard(page, 'live');
    await expect(main(page)).not.toContainText(/sync/i);
  });

  test('migration null: "Migrations are not checked for this app"', async ({ page }) => {
    const text = 'Migrations are not checked for this app';
    await dashboard(page, 'migration-null');
    await pick(page, 'Checkout').check();
    await expect(panel(page)).toContainText(text);
    await checkout(page, 'migration-null');
    await page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(text);
    await expect(dialog).not.toContainText('No database migration');
  });

  test('changes null: "Changes unknown"', async ({ page }) => {
    await dashboard(page, 'changes-null');
    await row(page, 'Checkout').getByRole('button', { name: /^2 releases/ }).click();
    await expect(page.getByRole('table').getByRole('listitem').filter({ hasText: 'Refund button' })).toContainText('Changes unknown');
    await checkout(page, 'changes-null');
    await expect(releaseRow(page, '2.8.0')).toContainText('Changes unknown');
    await expect(main(page)).not.toContainText('No changes');
  });

  test('rollback with unsure: the button, and "No result was recorded for this version"', async ({ page }) => {
    await checkout(page, 'unsure');
    const old = releaseRow(page, '2.5.0');
    await expect(old).toContainText('No result was recorded for this version');
    await expect(old).not.toContainText('Ran before');
    await expect(mark(old, 'Ran before')).toHaveCount(0);
    await old.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    await expect(page.getByRole('dialog')).toContainText('No result was recorded for this version');
  });

  test('rollback to a version that production has left, after one that failed: the button, and what is known', async ({ page }) => {
    await checkout(page, 'rollback-failed');
    await expect(releaseRow(page, '2.5.0')).toContainText('Failed');
    await expect(releaseRow(page, '2.4.0').getByRole('button')).toHaveCount(0); // never seen on production
    await releaseRow(page, '2.5.0').getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    await expect(page.getByRole('dialog')).toContainText('A deployment of this version failed, and no other result shows that it ran well.');
  });

  test('by hand, target null: what waits, and "Goes to production another way"', async ({ page }) => {
    await dashboard(page, 'by-hand');
    await expect(row(page, 'Checkout').getByRole('button', { name: '2 releases Goes to production another way' })).toBeVisible();
    await expect(pick(page, 'Checkout')).toHaveCount(0);
    await expect(row(page, 'Checkout').getByRole('checkbox')).toHaveCount(0);
    await checkout(page, 'by-hand');
    await expect(main(page)).toContainText('Goes to production another way2 releases wait for Production.');
    await expect(main(page).getByRole('button', { name: /list|Roll back/ })).toHaveCount(0);
  });

  test('by hand, target tag: "Releases by tag are not built yet", and the manual step', async ({ page }) => {
    const step = 'Push a new tag that starts with v to harbor-shop/website, on this commit';
    await dashboard(page, 'by-hand-tag');
    const news = row(page, 'Checkout').getByRole('button', { name: '2 releases Releases by tag are not built yet' });
    await expect(row(page, 'Checkout').getByRole('checkbox')).toHaveCount(0);
    await news.click();
    await expect(page.getByRole('table')).toContainText(`${step}${'0281'.repeat(10)}`);
    await checkout(page, 'by-hand-tag');
    await expect(main(page)).toContainText('Releases by tag are not built yet');
    await expect(main(page)).toContainText(step);
  });

  test('unconfirmed: "X has no result on Test yet"', async ({ page }) => {
    await dashboard(page, 'unconfirmed');
    await expect(row(page, 'Checkout')).toContainText('2.8.1 has no result on Test yet');
    await expect(row(page, 'Checkout')).not.toContainText('not healthy');
    await expect(row(page, 'Checkout').getByRole('checkbox')).toHaveCount(0);
    await checkout(page, 'unconfirmed');
    await expect(releaseRow(page, '2.8.1')).toContainText('No result on Test yet');
    await expect(main(page)).not.toContainText(/not healthy/i);
  });

  test('confirmed before: it can be released, the page says why, and no health is shown that nobody reported', async ({ page }) => {
    const why = '2.8.1 was healthy on Test before, as reported 3 hours ago, and that result counts for the release.';
    await dashboard(page, 'confirmed-before');
    await expect(row(page, 'Checkout').getByRole('cell').nth(1)).toHaveText('2.8.1No result reported');
    await expect(panel(page)).not.toContainText(why);
    await pick(page, 'Checkout').check();
    await expect(panel(page)).toContainText(why);
    await checkout(page, 'confirmed-before');
    await expect(main(page).locator('p.advice')).toHaveText(why);
    await expect(stage(page, 'Test')).toHaveText('Test2.8.1No result reported, 20 min ago');
    for (const place of [stage(page, 'Test'), releaseRow(page, '2.8.1').getByRole('cell').first()]) {
      await expect(mark(place, 'No result reported')).toBeVisible();
      await expect(mark(place, 'Healthy')).toHaveCount(0);
    }
    await show(page, 'unconfirmed');
    await expect(stage(page, 'Test')).toContainText('2 hours ago');
    await expect(main(page)).not.toContainText('counts');
  });

  test('newest unknown: "New builds are not visible: this app has no test environment"', async ({ page }) => {
    const text = 'New builds are not visible: this app has no test environment';
    await dashboard(page, 'newest-unknown');
    await page.getByRole('combobox', { name: 'Order of the apps' }).selectOption('status');
    await expect(row(page, 'Checkout')).toContainText(text);
    await expect(page.getByRole('rowheader', { name: /^New builds not visible/ })).toBeVisible();
    await expect(main(page)).not.toContainText('Up to date');
    await checkout(page, 'newest-unknown');
    await expect(stage(page, 'Build')).toContainText(text);
  });

  test('a run that goes on: the part it is in, and one link to GitHub', async ({ page }) => {
    await dashboard(page, 'running');
    for (const place of [row(page, 'Checkout'), panel(page)]) await expect(mark(place, 'Deploying')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open in GitHub' })).toHaveAttribute('href', RUN); // the only one, and in the list
    await expect(panel(page).getByRole('link', { name: 'Open in GitHub' })).toBeVisible();
    await expect(panel(page)).toContainText('The workflow is working on it. Nothing new in Git yet');
    await expect(page.locator('body')).not.toContainText(/Argo CD deploys|Healthy after/);
    await expect(pick(page, 'Checkout')).toHaveCount(0);
  });

  test('a refused run: each sentence, a link to the run, and not "Failed"', async ({ page }) => {
    await dashboard(page, 'running');
    await show(page, 'refused');
    await expect(panel(page)).toContainText('The workflow refused the list');
    for (const text of ['checkout: 2.8.1 is blocked.', 'Nothing was deployed.']) await expect(panel(page).getByText(text, { exact: true })).toBeVisible();
    await expect(panel(page).getByRole('link', { name: 'Open in GitHub' })).toHaveAttribute('href', RUN);
    await expect(panel(page)).not.toContainText(/failed/i);
    await expect.poll(() => order(page)).toEqual(['checkout']);
    await expect(panel(page)).toContainText('1 app is back in the list.');
    await expect(page.getByRole('status')).toHaveText('The workflow refused the list');
  });

  test('a script that broke: its text as it is, in the plan and at an app, which is not back in the list', async ({ page }) => {
    await dashboard(page, 'running');
    await show(page, 'plan-broken');
    await expect(panel(page).getByText('BROKEN: TypeError in plan, line 877 of release-prod.py. Nothing was released. The log says more', { exact: true })).toBeVisible();
    await page.goto('about:blank');
    await dashboard(page, 'running');
    await show(page, 'app-broken');
    await expect(panel(page).getByText(/^BROKEN: KeyError in release, line 912/)).toBeVisible();
    await expect(panel(page).getByText('catalog FAILED: the pods do not start', { exact: true })).toBeVisible();
    await expect(panel(page)).toContainText('Not known how it went. Look in GitHub before you start it again.');
    await expect.poll(() => order(page)).toEqual([]);
  });

  test('at 360 px a long refusal and a long message at an app can be read to the end', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    for (const [state, start, end] of [['refused-long', /^Refused: checkout: sha-/, 1600], ['app-broken', /^BROKEN: KeyError/, 300]] as const) {
      await page.goto('about:blank');
      await dashboard(page, 'running');
      await show(page, state);
      if (state === 'app-broken') await panel(page).getByRole('button', { name: /^(Show|Review)$/ }).click(); // a refusal opens by itself
      const text = panel(page).getByText(start);
      await expect(text).toBeVisible();
      expect((await text.textContent())!.length).toBeGreaterThanOrEqual(end);
      const box = await text.evaluate(async (el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        el.scrollIntoView({ block: 'end' });
        const lines = [...range.getClientRects()];
        const last = lines.at(-1)!;
        const list = el.closest('.list-body')!.getBoundingClientRect();
        return { left: Math.min(...lines.map((r) => r.left)), right: Math.max(...lines.map((r) => r.right)), end: last.bottom <= list.bottom + 1 && last.top >= list.top - 1, clipped: el.scrollWidth > el.clientWidth + 1, page: document.documentElement.scrollWidth };
      });
      expect(box, state).toEqual({ left: expect.any(Number), right: expect.any(Number), end: true, clipped: false, page: 360 });
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right, state).toBeLessThanOrEqual(360);
    }
  });

  for (const [state, href] of [['run-unknown', RUN], ['item-unknown', `${RUN}/job/7`]] as const) {
    test(`${state === 'run-unknown' ? 'a run' : 'an item'} without a result: "Not known how it went. Look in GitHub before you start it again."`, async ({ page }) => {
      await dashboard(page, 'running');
      await show(page, state);
      await expect(panel(page)).toContainText('Not known how it went. Look in GitHub before you start it again.');
      await expect(panel(page).getByRole('link', { name: 'Open in GitHub' })).toHaveAttribute('href', href);
      await expect(mark(panel(page), 'No result')).toBeVisible();
      await expect(panel(page)).not.toContainText(/Runs on Production|Finished/);
    });
  }

  test('a problem: its text above the page, how old the data is, and the old data stays', async ({ page }) => {
    await dashboard(page, 'old');
    await page.evaluate(() => window.script.problem({ code: 'offline', text: 'You are offline. Check your connection.' }));
    for (const address of ['#/', '#/deployments', '#/apps/checkout']) {
      await page.evaluate((to) => { location.hash = to; }, address);
      await expect(main(page)).toContainText('You are offline. Check your connection.What you see was read 12 min ago.');
      await expect(main(page)).toContainText('2.6.0');
    }
    await expect(page.getByRole('status')).toHaveText('You are offline. Check your connection.');
    await page.getByRole('button', { name: 'Read again' }).click();
    expect(await page.evaluate(() => window.script.refreshed)).toBe(1);
    await page.evaluate(() => window.script.problem(null));
    await expect(main(page)).not.toContainText('You are offline');
  });

  test('dry run: "Trial: nothing is deployed" on every page', async ({ page }) => {
    await dashboard(page, 'trial');
    for (const address of ['#/', '#/deployments', '#/apps/checkout']) {
      await page.evaluate((to) => { location.hash = to; }, address);
      await expect(main(page).getByText('Trial: nothing is deployed')).toBeVisible();
    }
    await show(page, 'running');
    await show(page, 'trial-done');
    await expect(panel(page)).toContainText('Trial: the workflow accepted the list, and nothing was deployed.');
    await expect(panel(page)).toContainText('1 app is back in the list.');
    await expect(panel(page)).not.toContainText(/Runs on Production|did not start/);
  });

  test('an app without a result in a run that still goes: "Not known how it went" on every page, not "Deploying"', async ({ page }) => {
    await dashboard(page, 'item-lost');
    await expect(row(page, 'Checkout')).toContainText('Not known how it went. Look in GitHub before you start it again.');
    await expect(row(page, 'Checkout').getByRole('link', { name: 'Open in GitHub' })).toHaveAttribute('href', RUN);
    await expect(mark(row(page, 'Checkout'), 'Deploying')).toHaveCount(0);
    await expect(row(page, 'Checkout').getByRole('checkbox')).toHaveCount(0);
    await checkout(page, 'item-lost');
    await expect(main(page).locator('.content')).toContainText('Not known how it went. Look in GitHub before you start it again.');
    await expect(main(page).locator('.content')).not.toContainText(/Deploying|Nothing new in Git/);
    await page.goto('?row=item-lost#/deployments');
    await expect(main(page).getByRole('listitem').filter({ hasText: 'Checkout 2.8.1' }).first()).toContainText('Not known how it went.');
  });

  test('while a run deploys, Production has the new version with the mark and the bar of a run, and nothing says that it runs', async ({ page }) => {
    await checkout(page, 'running-syncing');
    const tile = stage(page, 'Production');
    await expect(tile).toHaveText('Production2.8.1Roll back…');
    await expect(mark(tile, 'Deploying')).toHaveClass('mark run');
    await expect(bar(tile)).toHaveAccessibleName('Part 3 of 5: Written to Git');
    await expect(tile.getByRole('img', { name: /healthy/i })).toHaveCount(0);
    await expect(main(page)).not.toContainText('Running now');
    await expect(panel(page)).toContainText('The workflow is working on it. Nothing new in Git yet');
  });

  test('when nothing could be read yet: why, and a button to read again', async ({ page }) => {
    await dashboard(page, 'nothing');
    await page.evaluate(() => window.script.problem({ code: 'github-refused', text: 'GitHub does not show this to your account.' }));
    await expect(main(page)).toContainText('GitHub does not show this to your account.');
    await page.getByRole('button', { name: 'Read again' }).click();
    expect(await page.evaluate(() => window.script.refreshed)).toBe(1);
  });

  test('a problem that comes back is said again', async ({ page }) => {
    await dashboard(page, 'live');
    const problem = (on: boolean) => page.evaluate((yes) => window.script.problem(yes ? { code: 'offline', text: 'No answer.' } : null), on);
    for (const on of [true, false, true]) {
      await problem(on);
      await expect(page.getByRole('status')).toHaveText(on ? 'No answer.' : '');
    }
  });
});

test.describe('around the table', () => {
  test('the head of an environment counts only healthy as healthy, and names the rest', async ({ page }) => {
    await dashboard(page, 'mixed');
    await expect(page.getByRole('columnheader', { name: /^Production/ })).toHaveText('Production1 healthy, 2 not known');
    await expect(page.getByRole('columnheader', { name: /^Test/ })).toHaveText('Test2 healthy, 1 deploying');
  });

  test('without the ability to unblock, "Unblock" is a link to the file in GitHub', async ({ page }) => {
    await checkout(page, 'blocked');
    await expect(releaseRow(page, '2.8.0')).toContainText('BlockedRefunds fail');
    await expect(releaseRow(page, '2.8.0').getByRole('link', { name: 'Unblock 2.8.0 in GitHub' })).toHaveAttribute('href', 'https://github.com/harbor-shop/infra/blob/main/k8s/blocked.yaml');
    await expect(page.getByRole('button', { name: /Unblock/ })).toHaveCount(0);
  });

  test('the dialog starts with the first version that surely ran, even if an unsure one is newer', async ({ page }) => {
    await checkout(page, 'unsure');
    await stage(page, 'Production').getByRole('button', { name: 'Roll back Checkout' }).click();
    const version = page.getByRole('dialog').getByRole('combobox', { name: 'Version to go back to' });
    await expect(version.locator('option')).toHaveText(['2.5.0', '2.4.0']);
    await expect(version.locator('option:checked')).toHaveText('2.4.0');
  });

  test('a version is shown by its label, with the full one in the title and in the manual step', async ({ page }) => {
    await dashboard(page, 'live');
    const full = '0281'.repeat(10);
    await pick(page, 'Checkout').check();
    await expect(row(page, 'Checkout').getByTitle(full)).toHaveText('2.8.1');
    await expect(page.getByText(full)).toBeHidden(); // only in the closed manual step
    await panel(page).getByText('Do it in GitHub instead').click();
    await expect(panel(page).getByText(`checkout@${full}`)).toBeVisible();
  });

  test('several changes of one release can be opened, and none is said to be none', async ({ page }) => {
    await checkout(page, 'changes-many');
    await expect(releaseRow(page, '2.8.0')).toContainText('No changes');
    await releaseRow(page, '2.8.1').getByText('2 changes').click();
    await expect(releaseRow(page, '2.8.1').getByRole('listitem').filter({ hasText: 'Add an index' })).toContainText('Database migration');
  });

  test('only the demo has the switch that makes a deployment fail, and the title says demo', async ({ page }) => {
    await dashboard(page, 'live');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbor Shop');
    await expect(page).toHaveTitle('Harbor Shop, ReleaseShip');
    await expect(page.getByRole('checkbox', { name: /fail/ })).toHaveCount(0);
  });

  test('a rollback may start while the app deploys, when the source allows it', async ({ page }) => {
    await checkout(page, 'running');
    await expect(releaseRow(page, '2.5.0').getByRole('button', { name: /^Roll back/ })).toBeEnabled();
  });

  test('at 360 px no state is wider than the window', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    for (const state of ['no-place', 'unknown', 'syncing', 'failed-unknown', 'unsure', 'by-hand-tag', 'unconfirmed', 'confirmed-before', 'newest-unknown', 'running', 'part-3', 'part-no-result', 'changes-many', 'blocked', 'trial', 'mixed']) {
      for (const go of [dashboard, checkout]) {
        await go(page, state);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${state} ${go.name}`).toBeLessThanOrEqual(360);
      }
    }
  });
});

test.describe('approving on a live source', () => {
  const all = async (page: Page) => { await dashboard(page, 'live'); await page.getByRole('checkbox', { name: 'Add everything that is ready to the list' }).check(); };

  test('one call per workflow, one after another, without an order; the button is disabled meanwhile', async ({ page }) => {
    await all(page);
    await expect(panel(page).getByRole('button', { name: 'In this order' })).toBeDisabled();
    await expect(panel(page)).toContainText('Different workflows release these apps, so they cannot wait for each other.');
    await approve(page).dblclick();
    await expect(approve(page)).toBeDisabled();
    expect((await asked(page)).map((r) => r.items.map((i) => i.app))).toEqual([['catalog', 'checkout']]);
    await page.evaluate(() => window.script.answer({ runId: 'run-1' }));
    await expect.poll(async () => (await asked(page)).length).toBe(2);
    await expect.poll(() => order(page)).toEqual(['search']);
    await page.evaluate(() => window.script.answer({ runId: 'run-2' }));
    await expect(approve(page)).toHaveCount(0);
    expect(await asked(page)).toEqual([
      { env: 'prod', items: [{ app: 'catalog', from: 'catalog-2', to: 'catalog-3' }, { app: 'checkout', from: '0260'.repeat(10), to: '0281'.repeat(10) }], inOrder: false, block: null },
      { env: 'prod', items: [{ app: 'search', from: 'search-2', to: 'search-3' }], inOrder: false, block: null }]);
    // The runs are not visible yet, so nothing can be sent a second time.
    await expect(panel(page)).toContainText('Sent: Search. Waiting for GitHub to show the run.');
    await expect(page.getByRole('status')).toHaveText('Sent: Search');
    await expect(page.getByRole('table').getByRole('checkbox')).toHaveCount(0);
    await expect(panel(page).getByRole('button', { name: 'Clear' })).toHaveCount(0); // it would forget the start
    await show(page, 'running');
    await expect(panel(page)).not.toContainText('Sent: Checkout');
    await expect(panel(page)).toContainText('Sent: Search');
    await expect(panel(page).getByRole('link', { name: 'Open in GitHub' })).toBeVisible();
    await show(page, 'live'); // the run is gone from the answer, which does not make it a new start
    await expect(panel(page)).not.toContainText('Sent: Checkout');
    await expect(pick(page, 'Checkout')).toBeVisible();
  });

  test('a start without the id of its run is known by its app', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await page.evaluate(() => { window.script.answers = [{ runId: null }]; });
    await approve(page).click();
    await expect(panel(page)).toContainText('Sent: Checkout');
    await show(page, 'refused'); // so quick that nobody saw it running
    await expect(panel(page)).toContainText('The workflow refused the list');
    await expect(panel(page)).not.toContainText('Sent:');
    await expect.poll(() => order(page)).toEqual(['checkout']);
  });

  test('a start whose run never shows up can be cleared after two minutes', async ({ page }) => {
    await page.clock.install();
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await page.evaluate(() => { window.script.answers = [{ runId: 'lost' }]; });
    await approve(page).click();
    await expect(panel(page)).toContainText('Sent: Checkout');
    await page.clock.runFor(100_000);
    await expect(panel(page).getByRole('button', { name: 'Clear' })).toHaveCount(0);
    await page.clock.runFor(60_000);
    await panel(page).getByRole('button', { name: 'Clear' }).click();
    await expect(pick(page, 'Checkout')).toBeEnabled();
  });

  test('an app taken out while an earlier call is open is not sent', async ({ page }) => {
    await all(page);
    await approve(page).click();
    await panel(page).getByRole('button', { name: 'Remove Search' }).click();
    await page.evaluate(() => window.script.answer({ runId: 'run-1' }));
    await expect(panel(page)).toContainText('Sent: Catalog, Checkout');
    expect((await asked(page)).length).toBe(1);
  });

  test('a rollback that is on its way is not sent twice, and takes its app out of the list', async ({ page }) => {
    await checkout(page, 'live');
    await releaseRow(page, '2.8.1').getByRole('button', { name: 'Add to the list: Checkout 2.8.1' }).click();
    const rollBack = async () => {
      await page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Roll back to 2.5.0' }).click();
    };
    await rollBack();
    await page.keyboard.press('Escape');
    await rollBack();
    await expect(page.getByRole('dialog').getByText('Checkout was sent a moment ago. Wait until its run shows up.')).toBeFocused();
    expect((await asked(page)).length).toBe(1);
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.script.answer({ runId: 'run-1' }));
    await expect(panel(page)).toContainText('Sent: Checkout');
    await show(page, 'live');
    await expect.poll(() => order(page)).toEqual([]);
    await expect(page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' })).toBeDisabled();
  });

  test('a refused rollback is told, also on a narrow page, and does not land in the list', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await checkout(page, 'live');
    await page.getByRole('button', { name: 'Roll back Checkout to 2.4.0' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Roll back to 2.4.0' }).click();
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.script.answer({ refuse: { code: 'busy', text: 'Checkout is still deploying.', app: 'checkout' } }));
    await expect(panel(page).getByText('Checkout is still deploying.')).toBeFocused();
    await panel(page).getByRole('button', { name: 'Close' }).click();
    // Refused once more: only the last answer counts.
    await page.getByRole('button', { name: 'Roll back Checkout to 2.4.0' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Roll back to 2.4.0' }).click();
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.script.answer({ refuse: { code: 'busy', text: 'Checkout is deploying again.', app: 'checkout' } }));
    await expect(panel(page).getByText('Checkout is deploying again.')).toBeFocused();
    await expect(panel(page)).not.toContainText('Checkout is still deploying.');
    await panel(page).getByRole('button', { name: 'Close' }).click();
    await page.evaluate(() => { window.script.answers = [{ runId: 'run-1' }]; });
    await page.getByRole('button', { name: 'Roll back Checkout to 2.4.0' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Roll back to 2.4.0' }).click();
    await show(page, 'rollback-refused');
    await expect(panel(page).getByText('2.4.0 is not in the registry.')).toBeVisible();
    await expect(panel(page)).not.toContainText('back in the list');
    await page.evaluate(() => { location.hash = '#/'; });
    await expect(pick(page, 'Checkout')).not.toBeChecked();
  });

  test('apps of one workflow keep their order', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await pick(page, 'Catalog').check();
    await panel(page).getByRole('button', { name: 'In this order' }).click();
    await approve(page).click();
    expect((await asked(page)).map((r) => r.inOrder)).toEqual([true]);
  });

  test('a refusal: its apps stay, the text stands next to the app it names and has the focus', async ({ page }) => {
    await all(page);
    await page.evaluate(() => { window.script.answers = [{ refuse: { code: 'blocked', text: 'Catalog 1.3.0 was blocked a minute ago.', app: 'catalog' } }, { runId: 'run-2' }]; });
    await approve(page).click();
    const text = panel(page).locator('[data-app=catalog]').getByText('Catalog 1.3.0 was blocked a minute ago.');
    await expect(text).toBeFocused();
    await expect.poll(() => order(page)).toEqual(['catalog', 'checkout']); // Search went out
    await expect(approve(page)).toBeEnabled();
    expect((await asked(page)).length).toBe(2); // nothing is sent again by itself
    await pick(page, 'Checkout').uncheck();
    await expect(pick(page, 'Checkout')).toBeFocused(); // an old refusal does not take the focus back
    await expect(text).toBeVisible();
  });

  /** Picks these apps and approves them, and no answer comes back. */
  const lose = async (page: Page, ...names: string[]) => {
    for (const name of names) await pick(page, name).check();
    await page.evaluate(() => { window.script.answers.push({ break: 'Failed to fetch' }); });
    await approve(page).click();
  };
  const heldNote = (page: Page, text: string) => panel(page).locator('[data-refusal=maybe-started]').filter({ hasText: text });
  const heldText = (what: string) => `No answer came back for ${what}, so it may have started. Look in GitHub first. If it did start and you allow another try, it can be deployed twice.`;
  const allow = (page: Page, name: string) => panel(page).getByRole('button', { name: `Allow another try: ${name}` });

  test('no answer: the app is held, and one more click sends nothing', async ({ page }) => {
    await dashboard(page, 'live');
    await lose(page, 'Checkout');
    const text = heldNote(page, heldText('Checkout 2.8.1'));
    await expect(text).toBeFocused();
    await expect(text.getByRole('link', { name: 'Look in GitHub first' })).toHaveAttribute('href', 'https://github.com/harbor-shop/infra/actions/workflows/promote.yml');
    await expect(approve(page)).toHaveCount(0);
    await expect(pick(page, 'Checkout')).toHaveCount(0);
    await expect(panel(page).getByRole('button', { name: 'Clear' })).toHaveCount(0); // it would forget the start
    await page.getByRole('checkbox', { name: 'Add everything that is ready to the list' }).check();
    await expect.poll(() => order(page)).toEqual(['catalog', 'search']);
    expect((await asked(page)).length).toBe(1);
  });

  test('no answer, told by the server: held in the same way', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await page.evaluate(() => { window.script.answers = [{ refuse: { code: 'maybe-started', text: 'GitHub did not answer. The release may have started. Look in GitHub before you try again.' } }]; });
    await approve(page).click();
    await expect(panel(page).getByText(heldText('Checkout 2.8.1'))).toBeVisible();
    await expect(approve(page)).toHaveCount(0);
  });

  test('a start that GitHub took, but whose run it never shows: held like one without an answer', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await page.evaluate(() => { window.script.answers = [{ runId: 'run-1' }]; });
    await approve(page).click();
    await show(page, 'run-missing');
    const note = heldNote(page, 'GitHub took the start of Checkout 2.8.1, but shows no run of it, so it may have started.');
    await expect(note).toBeVisible();
    await expect(pick(page, 'Checkout')).toHaveCount(0);
    await show(page, 'run-missing');
    await show(page, 'running'); // there it is
    await expect(note).toHaveCount(0);
    await expect(pick(page, 'Checkout')).toHaveCount(0);
    await show(page, 'refused');
    await expect.poll(() => order(page)).toEqual(['checkout']); // and it ended without a start
    expect(await asked(page)).toHaveLength(1);
  });

  test('a start whose run never shows can be tried again only when the person allows it', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await page.evaluate(() => { window.script.answers = [{ runId: 'run-1' }]; });
    await approve(page).click();
    await show(page, 'run-missing');
    await allow(page, 'Checkout').click();
    await show(page, 'run-missing'); // the next read does not hold it again
    await pick(page, 'Checkout').check();
    await approve(page).click();
    await expect.poll(async () => (await asked(page)).length).toBe(2);
  });

  test('a run that shows up and goes missing again is held again, also while somebody else starts the same app', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await page.evaluate(() => { window.script.answers = [{ runId: 'run-1' }]; });
    await approve(page).click();
    await show(page, 'run-missing');
    const note = heldNote(page, 'GitHub took the start of Checkout 2.8.1');
    await expect(note).toBeVisible();
    await show(page, 'run-missing-and-other');
    await expect(panel(page)).toContainText('GitHub took the start of Checkout 2.8.1');
    await expect(pick(page, 'Checkout')).toHaveCount(0);
    await show(page, 'running');
    await expect(note).toHaveCount(0);
    await show(page, 'run-missing');
    await expect(note).toBeVisible();
    await expect(pick(page, 'Checkout')).toHaveCount(0);
  });

  test('a start whose run never shows, but whose version Git has: the app is free for the next one', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await page.evaluate(() => { window.script.answers = [{ runId: 'run-1' }]; });
    await approve(page).click();
    await show(page, 'run-missing-deployed');
    await expect(pick(page, 'Checkout')).toBeVisible();
    await expect(heldNote(page, 'Checkout')).toHaveCount(0);
  });

  test('a version that somebody released and took back between two reads leaves the list', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await pick(page, 'Catalog').check();
    await show(page, 'there-and-back');
    await expect.poll(() => order(page)).toEqual(['catalog']);
    await pick(page, 'Checkout').check(); // chosen again, with this on the screen
    await show(page, 'there-and-back');
    await expect.poll(() => order(page)).toEqual(['catalog', 'checkout']);
  });

  test('what somebody else released meanwhile does not come back into the list when they take it back', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await show(page, 'syncing'); // production gets 2.8.1
    await expect.poll(() => order(page)).toEqual([]);
    await show(page, 'live'); // and goes back to 2.6.0
    await pick(page, 'Catalog').check();
    await expect.poll(() => order(page)).toEqual(['catalog']);
    // What only cannot be read for a moment stays chosen.
    await pick(page, 'Checkout').check();
    await show(page, 'no-place');
    await expect.poll(() => order(page)).toEqual(['catalog']);
    await show(page, 'live');
    await expect.poll(() => order(page)).toEqual(['catalog', 'checkout']);
  });

  test('two workflows, and the board is gone for a moment: the page can still approve and roll back', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Search').check();
    await pick(page, 'Checkout').check();
    await approve(page).click();
    await expect.poll(async () => (await asked(page)).length).toBe(1);
    await page.evaluate(() => {
      window.script.show('nothing');
      window.script.problem({ code: 'no-board', text: 'There is no board.' });
      window.script.answers = [{ refuse: { code: 'no-board', text: 'There is no board. Nothing was started.' } }];
      window.script.answer({ refuse: { code: 'no-board', text: 'There is no board. Nothing was started.' } });
    });
    await expect.poll(async () => (await asked(page)).length).toBe(2);
    await page.evaluate(() => { window.script.problem(null); window.script.show('live'); });
    await expect(approve(page)).toBeEnabled();
    await page.evaluate(() => { window.script.answers = [{ runId: 'run-8' }]; location.hash = '#/apps/checkout'; });
    await page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Roll back to 2.5.0' }).click();
    await expect.poll(async () => (await asked(page)).length).toBe(3);
  });

  test('of two apps the held one stays behind, until the person allows another try', async ({ page }) => {
    await dashboard(page, 'live');
    await lose(page, 'Checkout');
    await pick(page, 'Catalog').check();
    await page.evaluate(() => { window.script.answers = [{ runId: 'run-7' }, { runId: 'run-8' }]; });
    await expect(approve(page)).toHaveText('Approve and deploy 1 app');
    await approve(page).click();
    await expect(panel(page)).toContainText('Sent: Catalog');
    await show(page, 'catalog-done');
    await expect(panel(page)).toContainText('Runs on Production');
    await expect(panel(page)).not.toContainText('Finished'); // nobody knows that about Checkout
    expect((await asked(page)).map((r) => r.items.map((i) => i.app))).toEqual([['checkout'], ['catalog']]);
    await expect(panel(page)).toContainText(heldText('Checkout 2.8.1'));
    await allow(page, 'Checkout').click();
    await expect(page.getByRole('status')).toHaveText('Checkout can be released again');
    await expect(panel(page)).not.toContainText('No answer came back');
    expect((await asked(page)).length).toBe(2); // allowing sends nothing
    await expect.poll(() => order(page)).toEqual(['checkout']);
    await approve(page).click();
    await expect(panel(page)).toContainText('Sent: Checkout');
    expect((await asked(page)).at(-1)!.items.map((i) => i.app)).toEqual(['checkout']);
  });

  test('two workflows, and only the first gives no answer: only its app is held', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Search').check();
    await page.evaluate(() => { window.script.answers = [{ break: 'Failed to fetch' }, { runId: 'run-7' }]; });
    await pick(page, 'Checkout').check();
    await approve(page).click();
    await expect(panel(page)).toContainText('Sent: Checkout');
    await expect(heldNote(page, heldText('Search 1.3.0'))).toBeFocused();
    expect((await asked(page)).map((r) => r.items.map((i) => i.app))).toEqual([['search'], ['checkout']]);
  });

  test('a double click on "Allow another try" allows one app, and not the one that moves up', async ({ page }) => {
    await dashboard(page, 'live');
    await lose(page, 'Checkout', 'Catalog');
    const box = (await allow(page, 'Checkout').boundingBox())!;
    const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
    await page.mouse.click(...at);
    await expect(allow(page, 'Checkout')).toHaveCount(0);
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await expect(page.getByRole('status')).toHaveText('Checkout can be released again');
    await expect(allow(page, 'Catalog')).toBeVisible();
  });

  test.describe('on a phone', () => {
    test.use({ hasTouch: true });
    test('a double tap counts as one, also in a browser that reports two first clicks', async ({ page }) => {
      await dashboard(page, 'live');
      await lose(page, 'Checkout', 'Catalog');
      await page.evaluate(() => { Object.defineProperty(UIEvent.prototype, 'detail', { get: () => 1 }); }); // as Safari does for touch
      const box = (await allow(page, 'Checkout').boundingBox())!;
      const tap = () => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await tap();
      await tap();
      await expect(page.getByRole('status')).toHaveText('Checkout can be released again');
      await expect(allow(page, 'Catalog')).toBeVisible();
      await page.waitForTimeout(600);
      await tap(); // a new one, on what is there now
      await expect(allow(page, 'Catalog')).toHaveCount(0);
    });
  });

  test('one lost call with two apps: each is held, and allowed, on its own', async ({ page }) => {
    await page.clock.install();
    await dashboard(page, 'live');
    await lose(page, 'Checkout', 'Catalog');
    await page.clock.runFor(150_000);
    await show(page, 'running'); // Checkout is in it, and Catalog may still follow
    await expect(allow(page, 'Checkout')).toHaveCount(0);
    await expect.poll(() => order(page)).toEqual([]);
    await allow(page, 'Catalog').click();
    await expect.poll(() => order(page)).toEqual(['catalog']);
    await expect(panel(page)).not.toContainText('No answer came back');
    await expect(panel(page).getByRole('link', { name: 'Open in GitHub' })).toBeVisible();
    await show(page, 'live'); // over: Checkout is not put into the list again by itself
    await expect.poll(() => order(page)).toEqual(['catalog']);
    await expect(pick(page, 'Checkout')).not.toBeChecked();
  });

  test('a held app is free after a read that is two minutes younger than the start and shows no run', async ({ page }) => {
    await page.clock.install();
    await dashboard(page, 'live');
    await lose(page, 'Checkout');
    await show(page, 'live'); // read right after the start: GitHub may not show the run yet
    await expect(allow(page, 'Checkout')).toBeVisible();
    await page.clock.runFor(150_000);
    await expect(allow(page, 'Checkout')).toBeVisible(); // time alone proves nothing
    await expect(approve(page)).toHaveCount(0);
    await show(page, 'live');
    await expect(allow(page, 'Checkout')).toHaveCount(0);
    await expect(approve(page)).toBeEnabled();
    expect((await asked(page)).length).toBe(1);
  });

  test('a rollback of a held app needs a confirmation in words, and is then sent', async ({ page }) => {
    await dashboard(page, 'live');
    await lose(page, 'Checkout');
    await page.evaluate(() => { location.hash = '#/apps/checkout'; });
    await expect(releaseRow(page, '2.8.1').getByRole('button')).toBeDisabled(); // no second deployment
    await page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    const dialog = page.getByRole('dialog');
    const sure = dialog.getByRole('checkbox', { name: 'Start this anyway. An earlier start of Checkout got no answer: both may run, and the one that writes last decides what runs on Production.' });
    await dialog.getByRole('button', { name: 'Roll back to 2.5.0' }).click();
    await expect(sure).toBeFocused(); // the browser asks for it
    expect((await asked(page)).length).toBe(1);
    await sure.check();
    await page.evaluate(() => { window.script.answers = [{ runId: 'run-9' }]; });
    await dialog.getByRole('button', { name: 'Roll back to 2.5.0' }).click();
    await expect(dialog).toHaveCount(0);
    expect((await asked(page)).at(-1)!.items).toEqual([{ app: 'checkout', from: '0260'.repeat(10), to: '0250'.repeat(10) }]);
    await expect(panel(page)).toContainText('Sent: Checkout');
    await expect(panel(page)).not.toContainText('No answer came back'); // the new start took its place
  });

  test('a rollback without an answer: the next click in the same dialog sends nothing without the confirmation', async ({ page }) => {
    await checkout(page, 'live');
    await page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    const dialog = page.getByRole('dialog');
    const send = dialog.getByRole('button', { name: 'Roll back to 2.5.0' });
    await expect(dialog.getByRole('checkbox', { name: /^Start this anyway/ })).toHaveCount(0);
    for (const n of [1, 2]) {
      await page.evaluate(() => { window.script.answers = [{ break: 'Failed to fetch' }]; });
      await send.click();
      await expect(dialog.getByText('No answer came back, so the release of Checkout may have started. Look in GitHub before you try again.')).toBeFocused();
      await expect(dialog.getByRole('checkbox', { name: /^Start this anyway/ })).not.toBeChecked(); // each confirmation is for one start
      await send.click();
      expect((await asked(page)).length).toBe(n);
      await dialog.getByRole('checkbox', { name: /^Start this anyway/ }).check();
    }
    await page.keyboard.press('Escape');
    await expect(panel(page).getByText(heldText('Checkout 2.5.0'))).toBeVisible();
    await show(page, 'running'); // one of the two starts
    await expect(panel(page).getByRole('link', { name: 'Open in GitHub' })).toBeVisible();
    await expect(allow(page, 'Checkout')).toBeVisible();
  });

  test('a rollback without an answer whose run shows up while the dialog is open: another one still needs the confirmation', async ({ page }) => {
    await checkout(page, 'live');
    await page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    const dialog = page.getByRole('dialog');
    await page.evaluate(() => { window.script.answers = [{ break: 'Failed to fetch' }]; });
    await dialog.getByRole('button', { name: 'Roll back to 2.5.0' }).click();
    await show(page, 'running');
    await dialog.getByRole('button', { name: 'Roll back to 2.5.0' }).click();
    await expect(dialog.getByRole('checkbox', { name: /^Start this anyway/ })).toBeFocused();
    expect((await asked(page)).length).toBe(1);
  });

  test('an app that got held while an earlier call was open does not go out with the rest of the list', async ({ page }) => {
    await dashboard(page, 'live');
    for (const name of ['Search', 'Checkout', 'Catalog']) await pick(page, name).check();
    await approve(page).click(); // the call for Search stays open
    await page.evaluate(() => { location.hash = '#/apps/checkout'; });
    await page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    await page.evaluate(() => { window.script.answers = [{ break: 'Failed to fetch' }, { runId: 'run-8' }]; });
    await page.getByRole('dialog').getByRole('button', { name: 'Roll back to 2.5.0' }).click();
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: /^Start this anyway/ })).toBeVisible();
    await page.evaluate(() => { window.script.answer({ runId: 'run-7' }); });
    await expect(panel(page)).toContainText('Sent: Catalog');
    expect((await asked(page)).map((r) => r.items.map((i) => `${i.app} ${i.to}`))).toEqual([['search search-3'], [`checkout ${'0250'.repeat(10)}`], ['catalog catalog-3']]);
  });

  test('a start without an answer that ran unseen is found in the deployments, and is not offered again by itself', async ({ page }) => {
    await page.clock.install();
    await dashboard(page, 'live');
    await lose(page, 'Checkout');
    await page.clock.runFor(150_000);
    await show(page, 'ran-unseen');
    await expect(allow(page, 'Checkout')).toHaveCount(0);
    await expect.poll(() => order(page)).toEqual([]);
    await expect(pick(page, 'Checkout')).not.toBeChecked();
  });

  test('after a failure the way back stays open for a held app', async ({ page }) => {
    await checkout(page, 'failed-known');
    const back = page.getByRole('button', { name: 'Back to 2.6.0…' });
    await back.click();
    await page.evaluate(() => { window.script.answers = [{ break: 'Failed to fetch' }]; });
    await page.getByRole('dialog').getByRole('button', { name: 'Roll back to 2.6.0' }).click();
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: /^Start this anyway/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(back).toBeVisible();
    await expect(releaseRow(page, '2.8.1').getByRole('button', { name: /^Try again/ })).toBeEnabled();
  });

  test('without a tick nothing is blocked, also after a reason was typed; a tick without a reason has one', async ({ page }) => {
    await checkout(page, 'live');
    const dialog = page.getByRole('dialog');
    const block = dialog.getByRole('checkbox', { name: 'Block 2.6.0, so nobody can deploy it again' });
    const blocks = async () => (await asked(page) as { block: string | null }[]).map((r) => r.block);
    const send = async () => {
      await dialog.getByRole('button', { name: 'Roll back to 2.5.0' }).click();
      await page.evaluate(() => window.script.answer({ refuse: { code: 'moved', text: 'Look again.', app: 'checkout' } }));
      await expect(dialog.getByText('Look again.')).toBeFocused();
    };
    await page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    await send();
    expect(await blocks()).toEqual([null]);
    await block.check();
    await dialog.getByRole('textbox', { name: 'Reason for blocking' }).fill('Broken');
    await expect(dialog).toContainText('To take it back, somebody has to change the file with the blocked versions.');
    await expect(dialog.getByRole('link', { name: 'the file with the blocked versions' })).toHaveAttribute('href', 'https://github.com/harbor-shop/infra/blob/main/k8s/blocked.yaml');
    await block.uncheck();
    await expect(dialog.getByRole('link')).toHaveCount(0);
    await send();
    expect(await blocks()).toEqual([null, null]);
    await block.check();
    await dialog.getByRole('textbox', { name: 'Reason for blocking' }).fill('');
    await send();
    expect(await blocks()).toEqual([null, null, 'Rolled back']);
  });

  test('a refused rollback: the dialog stays open, with the text', async ({ page }) => {
    await checkout(page, 'live');
    await page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Roll back to 2.5.0' }).click();
    await expect(dialog.getByRole('button', { name: 'Roll back to 2.5.0' })).toBeDisabled();
    await page.evaluate(() => window.script.answer({ refuse: { code: 'moved', text: 'Git asks for another version now.', app: 'checkout' } }));
    await expect(dialog.getByText('Git asks for another version now.')).toBeFocused();
    expect(await asked(page)).toEqual([{ env: 'prod', items: [{ app: 'checkout', from: '0260'.repeat(10), to: '0250'.repeat(10) }], inOrder: false, block: null }]);
    await dialog.getByRole('button', { name: 'Roll back to 2.5.0' }).click();
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.script.answer({ refuse: { code: 'busy', text: 'Checkout is still deploying.', app: 'checkout' } }));
    await expect(panel(page).getByText('Checkout is still deploying.')).toBeFocused(); // closed too early, still told
  });

  test('what somebody else started does not come into the list', async ({ page }) => {
    await dashboard(page, 'elsewhere-running');
    await pick(page, 'Checkout').check();
    await show(page, 'elsewhere-refused');
    await expect(panel(page)).toContainText('The workflow refused the list');
    await expect.poll(() => order(page)).toEqual(['checkout']);
    await expect(panel(page).getByRole('button', { name: 'Approve and deploy 1 app' })).toBeVisible();
  });

  test('a start goes along with the board that was on the screen, not with one that arrived since', async ({ page }) => {
    const trials = () => page.evaluate(() => window.script.trials);
    // The second workflow of one approval.
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await pick(page, 'Search').check();
    await panel(page).getByRole('button', { name: 'Approve and deploy 2 apps' }).click();
    await expect.poll(trials).toEqual([false]);
    await show(page, 'trial');
    await expect(main(page)).toContainText('Trial: nothing is deployed');
    await page.evaluate(() => window.script.answer({ runId: 'run-9' }));
    await expect.poll(trials).toEqual([false, false]);
  });

  test('a list from a trial does not go out for real: when the trial ends it is emptied, and the page says so', async ({ page }) => {
    await dashboard(page, 'trial');
    await pick(page, 'Checkout').check();
    await pick(page, 'Search').check();
    await panel(page).getByRole('button', { name: 'Approve and deploy 2 apps' }).click();
    await expect.poll(async () => (await asked(page)).length).toBe(1);
    await show(page, 'live');
    await expect(panel(page).getByText('The trial is over')).toBeFocused();
    await expect.poll(() => order(page)).toEqual([]);
    await page.evaluate(() => window.script.answer({ runId: 'run-9' }));
    await expect(panel(page)).toContainText('Sent: Checkout');
    expect(await asked(page)).toHaveLength(1); // Search was chosen in the trial
    await show(page, 'live');
    await pick(page, 'Search').check(); // chosen again
    await expect(panel(page).getByRole('button', { name: 'Approve and deploy 1 app' })).toBeEnabled();
  });

  test('when somebody puts the trial back, the page does not say any more that it is over', async ({ page }) => {
    await dashboard(page, 'trial');
    await pick(page, 'Checkout').check();
    await show(page, 'live');
    await expect(panel(page)).toContainText('The trial is over');
    await show(page, 'trial');
    await expect(main(page)).toContainText('Trial: nothing is deployed');
    await expect(panel(page)).not.toContainText('The trial is over');
  });

  test('an open rollback keeps saying and sending the same, also when the history is gone from the next read', async ({ page }) => {
    await checkout(page, 'live');
    await page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    await page.getByRole('checkbox', { name: /^Block / }).check();
    await page.getByRole('textbox', { name: 'Reason for blocking' }).fill('Broken');
    await show(page, 'no-history');
    await page.getByRole('dialog').getByRole('button', { name: 'Roll back to 2.5.0' }).click();
    await expect.poll(() => asked(page)).toEqual([{ env: 'prod', items: [{ app: 'checkout', from: '0260'.repeat(10), to: '0250'.repeat(10) }], inOrder: false, block: 'Broken' }]);
  });

  test('an app that was rolled back meanwhile does not come back into the list', async ({ page }) => {
    await dashboard(page, 'order-running');
    await show(page, 'order-overtaken');
    await expect(panel(page)).toContainText('Failed');
    await expect.poll(() => order(page)).toEqual([]);
  });

  test('while a row is dragged nothing can be approved, because the order is not settled', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await pick(page, 'Catalog').check();
    const approve = panel(page).getByRole('button', { name: 'Approve and deploy 2 apps' });
    const box = (await grip(page, 'Checkout').boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(box.x + 5, box.y + 90, { steps: 5 });
    await expect(approve).toBeDisabled();
    await page.mouse.up();
    await expect(approve).toBeEnabled();
  });

  test('a dialog that was open all the time goes along with the board from when it was opened', async ({ page }) => {
    const trials = () => page.evaluate(() => window.script.trials);
    await checkout(page, 'trial');
    await page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    await show(page, 'live');
    await page.getByRole('dialog').getByRole('button', { name: 'Roll back to 2.5.0' }).click();
    await expect.poll(trials).toEqual([true]);
  });

  test('once a rollback is on its way, the dialog can be closed but does not say "Cancel"', async ({ page }) => {
    await checkout(page, 'live');
    await page.getByRole('button', { name: 'Roll back Checkout to 2.5.0' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Roll back to 2.5.0' }).click();
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  });

  test('what a run did not start goes back into the list once', async ({ page }) => {
    await dashboard(page, 'running');
    await show(page, 'run-failed');
    await expect(panel(page)).toContainText('Failed. What runs now is not known.');
    await expect(panel(page)).toContainText('1 app after it did not start and is back in the list.');
    await expect.poll(() => order(page)).toEqual(['catalog']);
    await panel(page).getByRole('button', { name: 'Remove Catalog' }).click();
    await show(page, 'run-failed');
    await expect.poll(() => order(page)).toEqual([]);
    await panel(page).getByRole('button', { name: 'Clear' }).click();
    await show(page, 'run-failed');
    await expect(panel(page)).toContainText('Nothing chosen yet');
  });
});

test.describe('while data arrives', () => {
  test('a poll that brings nothing new says nothing, and keeps focus and an open dialog', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await expect(page.getByRole('status')).toHaveText('Checkout 2.8.1 added to the list');
    await page.getByRole('status').evaluate((el) => { new MutationObserver(() => { el.dataset.changed = 'yes'; }).observe(el, { childList: true, characterData: true, subtree: true }); });
    await show(page, 'live');
    await expect(pick(page, 'Checkout')).toBeFocused();
    await page.waitForTimeout(100);
    expect(await page.getByRole('status').getAttribute('data-changed')).toBeNull();
    await page.evaluate(() => { location.hash = '#/apps/checkout'; });
    await page.getByRole('button', { name: 'Roll back Checkout to 2.4.0' }).click();
    await page.getByRole('checkbox', { name: /^Block / }).check();
    await page.getByRole('textbox', { name: 'Reason for blocking' }).fill('Stock is');
    await show(page, 'live');
    await page.keyboard.type(' wrong');
    await expect(page.getByRole('textbox', { name: 'Reason for blocking' })).toHaveValue('Stock is wrong');
  });

  test('new data does not move the rows while one is dragged', async ({ page }) => {
    await dashboard(page, 'live');
    for (const name of ['Search', 'Checkout', 'Catalog']) await pick(page, name).check();
    const [from, to] = [await grip(page, 'Search').boundingBox(), await grip(page, 'Catalog').boundingBox()];
    const x = from!.x + from!.width / 2;
    await page.mouse.move(x, from!.y + 16);
    await page.mouse.down();
    await page.mouse.move(x, to!.y + 16, { steps: 6 });
    const y = (await grip(page, 'Search').boundingBox())!.y;
    await show(page, 'blocked'); // a new snapshot
    await show(page, 'running'); // Checkout leaves the list
    expect((await grip(page, 'Search').boundingBox())!.y).toBe(y);
    expect(await order(page)).toEqual(['search', 'checkout', 'catalog']);
    await page.mouse.up();
    await expect.poll(() => order(page)).toEqual(['catalog', 'search']);
    await expect(grip(page, 'Search')).toBeFocused();
  });

  test('when the focused element disappears, the focus goes to the heading of the list', async ({ page }) => {
    await dashboard(page, 'running');
    const heading = panel(page).getByRole('heading', { level: 2 });
    await pick(page, 'Catalog').check();
    await panel(page).getByRole('button', { name: 'Remove Catalog' }).press('Enter');
    await expect(heading).toBeFocused();
    await pick(page, 'Catalog').check();
    await page.evaluate(() => { window.script.answers = [{ runId: 'run-1' }]; });
    await approve(page).press('Enter');
    await expect(approve(page)).toHaveCount(0);
    await expect(heading).toBeFocused();
    await show(page, 'item-unknown');
    await panel(page).getByRole('button', { name: 'Clear' }).press('Enter');
    await expect(heading).toBeFocused();
  });
});

test.describe('signing in', () => {
  const signIn = (page: Page) => page.getByRole('button', { name: 'Sign in with GitHub' });
  const BOARD = 'harbor-shop/infra, branch trial/release-demo';

  test('signed out: one sentence, the button, which board the link opens, and who made it', async ({ page }) => {
    await page.goto(`?row=nothing&problem=signed-out&board=${BOARD}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('ReleaseShip');
    await expect(main(page)).toHaveText(`ReleaseShip${BOARD}See what runs on test and production, and what is still waiting to go out.Sign in with GitHuborOpen demo Made by Liczi TechReleaseShip on GitHub`);
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Liczi Tech' })).toHaveAttribute('target', '_blank');
    await page.keyboard.press('Tab');
    await expect(signIn(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(signIn(page)).toBeDisabled(); // one sign-in at a time
    expect(await page.evaluate(() => window.script.clicked)).toEqual(['in']);
    await page.evaluate(() => { window.script.problem({ code: 'signed-out', text: 'The sign-in did not work. Try again.' }); window.script.arrived(); });
    await expect(signIn(page)).toBeEnabled();
    await expect(main(page)).toContainText('The sign-in did not work. Try again.');
    await expect(page.getByRole('status')).toHaveText('The sign-in did not work. Try again.');
  });

  test('signed in: who it is, and which board on every page', async ({ page }) => {
    for (const [to, name] of [['#/', 'Harbor Shop'], ['#/apps/checkout', 'Checkout'], ['#/deployments', 'Deployments']] as const) {
      await page.goto(`?row=live&viewer=mona&board=${BOARD}${to}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
      await expect(main(page).getByText(BOARD, { exact: true })).toBeVisible();
      await expect(page.getByRole('banner')).toContainText('Signed in as mona');
    }
  });

  test('sign out leaves nothing of the person, and the next one starts afresh', async ({ page }) => {
    await page.goto('?row=live&viewer=mona&board=harbor-shop/infra');
    await pick(page, 'Checkout').check();
    await page.getByRole('searchbox').fill('Check');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(main(page)).toContainText('You are signed out.');
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.outerHTML + document.title)).not.toMatch(/mona|Checkout|Harbor Shop/i);
    await page.evaluate(() => { window.script.viewer({ id: 2, login: 'hubert', name: null }); window.script.show('live'); window.script.problem(null); });
    await expect(page.getByRole('banner')).toContainText('Signed in as hubert');
    await expect(panel(page)).toContainText('Nothing chosen yet');
    await expect(page.getByRole('searchbox')).toHaveValue('');
  });

  test('after 8 hours the old data stays with its age, and nothing can be approved', async ({ page }) => {
    await page.goto('?row=old&viewer=mona');
    await pick(page, 'Checkout').check();
    await expect(approve(page)).toBeEnabled();
    await page.evaluate(() => window.script.problem({ code: 'signed-out', text: 'Your sign-in has ended. Sign in again.' }));
    await expect(main(page)).toContainText('Your sign-in has ended. Sign in again.What you see was read 12 min ago. The way to GitHub leaves this page, so your list is lost.');
    await expect(row(page, 'Checkout')).toContainText('2.6.0');
    await expect(approve(page)).toBeDisabled();
    await expect(pick(page, 'Checkout')).toBeChecked(); // the list is still there
    await expect(page.getByText('Signed in as')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Read again' })).toHaveCount(0);
    await signIn(page).click();
    expect(await page.evaluate(() => window.script.clicked)).toEqual(['in']);
    await pick(page, 'Checkout').uncheck();
    await expect(main(page)).not.toContainText('your list is lost');
  });

  test('after 8 hours an open dialog starts nothing either', async ({ page }) => {
    await page.goto('?row=live&viewer=mona#/apps/checkout');
    await page.getByRole('button', { name: /^Roll back Checkout$/ }).first().click();
    await page.evaluate(() => window.script.problem({ code: 'signed-out', text: 'Your sign-in has ended. Sign in again.' }));
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /^Roll back to/ }).click();
    await expect(dialog).toContainText('Your sign-in has ended. Sign in again.');
    expect(await asked(page)).toEqual([]);
  });

  test('no board: a field for its repository, which opens it', async ({ page }) => {
    await page.goto('?row=nothing&problem=no-board&viewer=mona');
    await expect(main(page)).toContainText('The address names no repository.');
    await expect(page.getByRole('button', { name: 'Read again' })).toHaveCount(0); // there is nothing to read
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await page.route('**/?board=*', (route) => route.fulfill({ body: 'opened' }));
    await page.getByRole('textbox', { name: 'Repository with the board' }).fill(' harbor-shop/infra ');
    await page.keyboard.press('Enter');
    await page.waitForURL('**/?board=harbor-shop/infra');
  });

  test('a file with mistakes: one line for each, and "Read again"', async ({ page }) => {
    await page.goto('?row=nothing&problem=bad-config&viewer=mona&board=harbor-shop/infra');
    const text = main(page).getByText('has to be corrected');
    await expect(text).toContainText('apps[1] has no name.');
    expect((await text.boundingBox())!.height).toBeGreaterThan(60); // three lines
    await expect(page.getByRole('button', { name: 'Read again' })).toBeVisible();
  });

  test('at 360 px the maker is at the end of the page, and nothing is wider than the window', async ({ page }) => {
    const long = `harbor-shop/infrastructure-of-the-whole-shop, branch trial/${'release-demo-'.repeat(8)}`;
    for (const [state, colorScheme] of [['row=nothing&problem=signed-out', 'light'], ['row=nothing&problem=no-board&viewer=mona', 'dark'], ['row=old&problem=signed-out&viewer=mona', 'light'], ['row=live&viewer=somebody-with-a-very-long-name-at-github', 'dark']] as const) {
      await page.setViewportSize({ width: 360, height: 740 });
      await page.emulateMedia({ colorScheme });
      await page.goto(`?${state}&board=${long}`);
      const maker = page.getByRole('link', { name: 'Liczi Tech' });
      await expect(maker).toHaveCount(1);
      const [box, end] = [(await maker.boundingBox())!, await page.evaluate(() => document.documentElement.scrollHeight)];
      expect(end - box.y - box.height, state).toBeLessThan(state.includes('nothing') ? 740 : 60);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), state).toBeLessThanOrEqual(360);
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(maker).toHaveCount(1);
    }
  });
});

test.describe('how far a run is', () => {
  /** The run is there already when the page opens, as after a reload. */
  const line = async (page: Page, state: string) => { await dashboard(page, 'running'); await show(page, state); return panel(page); };

  test('each state has its words and its bar, and only a reported result is healthy', async ({ page }) => {
    for (const [state, words, name] of [
      ['part-1', 'Pipeline checks, 1 min', 'Part 2 of 5: Pipeline checks'],
      ['running', 'The workflow is working on it. Nothing new in Git yet, 1 min', 'Part 3 of 5: Written to Git'],
      ['part-3', 'No news yet. A few minutes are normal.', 'Part 4 of 5: Argo CD deploys'],
      ['part-3-syncing', 'Argo CD deploys, 1 min', 'Part 4 of 5: Argo CD deploys'],
      ['part-3-failed', 'Argo CD reports a failure, 1 min', 'Part 4 of 5: Argo CD deploys, failed'],
      ['run-failed', 'Failed. What runs now is not known.', 'Part 3 of 5: Written to Git, failed'],
      ['part-4', 'Healthy, and the workflow is ending, 5 min 5 s', '4 of 5 parts are done'],
      ['part-4-again', 'Argo CD deploys once more, 1 min', '4 of 5 parts are done'],
      ['part-4-failed', 'Argo CD reports a failure, 1 min', '4 of 5 parts are done, failed'],
      ['part-done-again', 'The run ended, and Argo CD still deploys this version.', '4 of 5 parts are done'],
      ['part-cancelled', 'The run ended before every app had started.', 'Part 2 of 5: Pipeline checks'],
      ['part-done', 'Healthy after 5 min 5 s. Runs on Production', 'All 5 parts are done'],
      ['part-no-result', 'Argo CD reported nothing for this version since it began', 'Part 4 of 5: Argo CD deploys, not known'],
      ['run-unknown', 'Not known how it went', 'Part 3 of 5: Written to Git, not known'],
      ['second-try', 'Try 2', 'Part 2 of 5: Pipeline checks'],
      ['trial-checks', 'Pipeline checks, 1 min', 'Part 2 of 3: Pipeline checks'],
      ['trial-done', 'nothing was deployed', 'All 3 parts are done'],
    ] as const) {
      await page.goto('about:blank');
      const list = await line(page, state);
      await expect(list, state).toContainText(words);
      await expect(bar(list).first(), state).toHaveAccessibleName(name);
      if (state !== 'part-4' && state !== 'part-done') { await expect(list, state).not.toContainText(/healthy|runs on/i); await expect(list.getByRole('img', { name: /healthy/i }), state).toHaveCount(0); }
    }
  });

  test('a trial that the workflow does not obey never says that nothing was deployed', async ({ page }) => {
    const list = await line(page, 'trial-disobeyed');
    await expect(list).toContainText('The workflow runs this app');
    await expect(list).not.toContainText(/nothing was deployed/i);
    await expect(bar(list)).toHaveAccessibleName('2 of 3 parts are done');
  });

  for (const width of [1280, 360]) test(`after two minutes without a version in Git a hint says why that can be, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.clock.install();
    for (const open of [dashboard, checkout]) {
      await open(page, 'running'); // for one minute until now
      if (width === 360) await panel(page).getByRole('button', { name: /^(Show|Review)$/ }).click();
      await expect(panel(page)).toContainText('The workflow is working on it. Nothing new in Git yet, 1 min');
      await expect(main(page)).not.toContainText('Tests and builds');
      await page.clock.fastForward(61_000); // and nothing new comes
      await expect(panel(page)).toContainText('Tests and builds can take a while.');
      await expect(main(page).locator('.content')).not.toContainText(/Nothing new in Git|Tests and builds/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await show(page, 'part-3');
      await expect(main(page)).not.toContainText('Tests and builds');
      await page.goto('about:blank');
    }
  });

  test('a clock that is behind shows no time, and no time below zero', async ({ page }) => {
    const list = await line(page, 'clock-behind');
    await expect(list).toContainText('The workflow is working on it. Nothing new in Git yet');
    await expect(list).not.toContainText(/Nothing new in Git yet,|-\d/);
  });

  test('the present part moves, and with less motion it is half full and stands still', async ({ page }) => {
    const present = () => page.evaluate(() => {
      const now = document.querySelector('.list .progress .now')!;
      const [part, full] = [getComputedStyle(now, '::after'), getComputedStyle(document.querySelector('.list .progress .done')!)];
      return { moves: part.animationName !== 'none', width: parseFloat(part.width) / now.clientWidth, seen: part.backgroundColor === full.backgroundColor };
    });
    await line(page, 'running');
    expect((await present()).moves).toBe(true);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await present()).toEqual({ moves: false, width: expect.closeTo(0.5, 1), seen: true });
  });

  test('a new part is heard once, and a snapshot that brings nothing new says nothing', async ({ page }) => {
    await dashboard(page, 'part-1');
    await page.evaluate(() => { const heard: string[] = (window as any).heard = []; const el = document.getElementById('live')!; new MutationObserver(() => heard.push(el.textContent!)).observe(el, { childList: true, characterData: true, subtree: true }); });
    for (const state of ['part-1', 'running', 'running', 'part-3', 'part-3-syncing', 'part-3']) await show(page, state);
    await expect.poll(() => page.evaluate(() => (window as any).heard)).toEqual(['Deploying Checkout 2.8.1: The workflow is working on it. Nothing new in Git yet', 'Checkout 2.8.1: Argo CD deploys']);
  });

  test('a good result that is taken back is heard', async ({ page }) => {
    await dashboard(page, 'part-3');
    for (const [state, text] of [['part-4', 'Healthy, and the workflow is ending'], ['part-4-again', 'Argo CD deploys once more'], ['part-4-failed', 'Argo CD reports a failure']] as const) {
      await show(page, state);
      await expect(page.locator('#live')).toHaveText(`Checkout 2.8.1: ${text}`);
    }
  });

  test('the focus stays on the link when the app goes on', async ({ page }) => {
    await checkout(page, 'part-1');
    const link = panel(page).getByRole('link', { name: 'Open in GitHub: Checkout' });
    await link.focus();
    for (const state of ['running', 'part-done']) {
      await show(page, state);
      await expect(link).toBeFocused();
    }
  });

  test('a start whose run never shows up does not move for ever', async ({ page }) => {
    await page.clock.install();
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await page.evaluate(() => { window.script.answers = [{ runId: null }]; });
    await approve(page).click();
    await expect(bar(row(page, 'Checkout'))).toHaveAccessibleName('Part 1 of 5: Requested');
    await page.clock.fastForward(3 * 60 * 60_000);
    await show(page, 'live');
    for (const place of [row(page, 'Checkout'), panel(page)]) {
      await expect(bar(place)).toHaveAccessibleName('Part 1 of 5: Requested, not known');
      await expect(place).not.toContainText(/\d h \d/);
    }
    await expect(row(page, 'Checkout')).toContainText('Not known how it went. Look in GitHub before you start it again.');
  });

  test('a start without the number of its run stays in the first part', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await page.evaluate(() => { window.script.answers = [{ runId: null }]; });
    await approve(page).click();
    await expect(bar(row(page, 'Checkout'))).toHaveAccessibleName('Part 1 of 5: Requested');
    await expect(panel(page)).toContainText('Sent: Checkout. Waiting for GitHub to show the run.');
    await expect(bar(panel(page))).toHaveAccessibleName('Part 1 of 5: Requested');
    await page.evaluate(() => { location.hash = '#/apps/checkout'; });
    await expect(bar(stage(page, 'Production'))).toHaveAccessibleName('Part 1 of 5: Requested');
  });

  test('two workflows: the bars of both begin at the click, and the one that is refused goes', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Search').check();
    await pick(page, 'Checkout').check();
    await approve(page).click();
    await expect.poll(async () => (await asked(page)).length).toBe(1);
    for (const name of ['Search', 'Checkout']) {
      await expect(bar(row(page, name))).toHaveAccessibleName('Part 1 of 5: Requested');
      await expect(panel(page).locator(`[data-app=${name.toLowerCase()}]`)).toContainText('Checking and requesting…');
    }
    await page.evaluate(() => { window.script.answers = [{ refuse: { code: 'moved', text: 'Something changed.' } }]; window.script.answer({ runId: 'run-7' }); });
    await expect(panel(page)).toContainText('Something changed.');
    await expect(bar(row(page, 'Checkout'))).toHaveCount(0);
    await expect(bar(row(page, 'Search'))).toHaveAccessibleName('Part 1 of 5: Requested');
  });

  test('no answer: the bar goes, and the app is held', async ({ page }) => {
    await dashboard(page, 'live');
    await pick(page, 'Checkout').check();
    await approve(page).click();
    await expect(bar(row(page, 'Checkout'))).toBeVisible();
    await page.evaluate(() => window.script.answer({ break: 'Failed to fetch' }));
    await expect(panel(page)).toContainText('No answer came back for Checkout 2.8.1');
    await expect(bar(page)).toHaveCount(0);
  });
});

test.describe('the matrix while an app deploys', () => {
  const bar = (within: Page | Locator) => within.getByRole('img', { name: /^(Part \d of \d|\d of \d parts)/ });
  const production = (page: Page, name = 'Checkout') => row(page, name).getByRole('cell').nth(2);
  const WIDTHS = [1280, 360];

  test('the cell has the mark, the version and the bar, and the list has all the words', async ({ page }) => {
    for (const [state, app, sign, version, name, words] of [
      ['part-1', 'Checkout', 'Waiting', '2.6.0', 'Part 2 of 5: Pipeline checks', 'Pipeline checks, 1 min'],
      ['running', 'Checkout', 'Deploying', '2.8.1', 'Part 3 of 5: Written to Git', 'The workflow is working on it. Nothing new in Git yet, 1 min'],
      ['order-running', 'Catalog', 'Waiting', '1.2.0', 'Part 3 of 5: Written to Git', 'Waits for Checkout, 1 min'],
      ['part-3', 'Checkout', 'Deploying', '2.8.1', 'Part 4 of 5: Argo CD deploys', 'No news yet. A few minutes are normal.'],
      ['part-3-failed', 'Checkout', 'Deploying', '2.8.1', 'Part 4 of 5: Argo CD deploys, failed', 'Argo CD reports a failure, 1 min'],
      ['part-4', 'Checkout', 'Deploying', '2.8.1', '4 of 5 parts are done', 'Healthy, and the workflow is ending, 5 min 5 s'],
      ['part-4-failed', 'Checkout', 'Deploying', '2.8.1', '4 of 5 parts are done, failed', 'Argo CD reports a failure, 1 min'],
      ['second-try', 'Checkout', 'Waiting', '2.6.0', 'Part 2 of 5: Pipeline checks', 'Try 2'],
      ['trial-checks', 'Checkout', 'Waiting', '2.6.0', 'Part 2 of 3: Pipeline checks', 'Pipeline checks, 1 min'],
    ] as const) {
      await page.goto('about:blank');
      await dashboard(page, state); // as after a reload
      await expect(production(page, app), state).toHaveText(state.endsWith('-failed') ? `${version}Failing` : version);
      await expect(mark(production(page, app), sign), state).toBeVisible();
      await expect(bar(production(page, app)), state).toHaveAccessibleName(name);
      await expect(production(page, app).getByRole('link'), state).toHaveCount(0);
      const line = panel(page).getByRole('listitem').filter({ has: page.getByRole('link', { name: app, exact: true }) });
      await expect(line, state).toContainText(words);
      await expect(line.getByRole('link', { name: `Open in GitHub: ${app}` }), state).toBeVisible();
    }
  });

  test('at every moment the card of the app has the mark, the version and the bar of the cell in the matrix', async ({ page }) => {
    const whole = (within: Locator) => within.evaluate((el) => ({
      mark: el.querySelector('.mark')!.getAttribute('aria-label') ?? el.querySelector('.mark')!.textContent,
      version: el.querySelector('.top, .version')!.textContent, bar: el.querySelector('.progress')?.getAttribute('aria-label'),
    }));
    for (const [state, app = 'checkout'] of [['live'], ['part-1'], ['running'], ['order-running'], ['order-running', 'catalog'], ['part-3'], ['part-3-syncing'], ['part-3-failed'], ['part-4'], ['part-4-again'],
      ['part-4-failed'], ['part-done'], ['part-done-again'], ['second-try'], ['item-lost'], ['run-failed'], ['running-syncing'], ['trial-checks'], ['trial-disobeyed'],
      ['syncing'], ['unknown'], ['failed-unknown'], ['failed-known'], ['waits-unhealthy'], ['waits-failed'], ['waits-syncing'], ['four-stage-running']]) {
      await page.goto('about:blank');
      await dashboard(page, state!);
      const name = app === 'catalog' ? 'Catalog' : 'Checkout';
      const cells: Record<string, Awaited<ReturnType<typeof whole>>> = {};
      for (const cell of await row(page, name).locator('td[data-label]').all()) cells[(await cell.getAttribute('data-label'))!] = await whole(cell);
      expect(Object.keys(cells).length, state).toBeGreaterThan(1);
      await row(page, name).getByRole('link', { name, exact: true }).click();
      await expect(page.locator('#page-title')).toHaveText(name);
      for (const [env, cell] of Object.entries(cells)) expect(await whole(stage(page, env)), `${state}, ${env}`).toEqual(cell);
    }
  });

  test('while an app waits, its card says what runs now and how it is', async ({ page }) => {
    for (const [state, text] of [['part-1', 'Production2.6.0Healthy'], ['waits-unhealthy', 'Production2.6.0Not healthy'], ['waits-failed', 'Production2.6.02.8.0 failed'], ['waits-syncing', 'ProductionTo 2.6.0Deploying']] as const) {
      await page.goto('about:blank');
      await checkout(page, state);
      await expect(stage(page, 'Production'), state).toHaveText(new RegExp(`^${text}(Roll back…)?$`));
      await expect(bar(stage(page, 'Production')), state).toHaveAccessibleName('Part 2 of 5: Pipeline checks');
    }
  });

  test('a failure during a run is said in words in the matrix, on the card and in the table below it, and nothing gets higher', async ({ page }) => {
    for (const width of [1280, 700, 360]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [state, env] of [['part-3', 'Production'], ['part-4', 'Production'], ['four-stage-part-3', 'Stage']] as const) {
        await page.goto('about:blank');
        await dashboard(page, state);
        const failed = state === 'four-stage-part-3' ? 'four-stage-failing' : `${state}-failed`;
        const height = async (el: Locator) => (await el.boundingBox())!.height;
        const cell = row(page, 'Checkout').locator(`td[data-label="${env}"]`);
        let before = await height(row(page, 'Checkout'));
        await show(page, failed);
        await expect(cell, state).toHaveText('2.8.1Failing');
        await expect(bar(cell), state).toHaveAccessibleName(/, failed$/);
        expect(await cell.evaluate((el) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 4; }), `${state} at ${width} px: nothing stands out of its cell, but for the edge of a letter`).toBe(true);
        expect(await height(row(page, 'Checkout')), `${state} at ${width} px`).toBe(before);
        await page.goto('about:blank');
        await checkout(page, state);
        if (env === 'Stage') { await page.getByRole('radio', { name: env }).locator('..').click(); await expect(page.getByRole('radio', { name: env })).toBeChecked(); }
        before = await height(stage(page, env));
        await show(page, failed);
        for (const place of [stage(page, env), releaseRow(page, '2.8.1')]) await expect(place, state).toContainText('Failing');
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${state}: the page does not scroll sideways`).toBeLessThanOrEqual(width);
        expect(await height(stage(page, env)), `the card, ${state} at ${width} px`).toBe(before);
      }
    }
  });

  test('the words stay where a bar alone would hide that something is wrong or not known', async ({ page }) => {
    for (const [state, words, name] of [
      ['item-lost', 'Not known how it went. Look in GitHub before you start it again.', 'Part 3 of 5: Written to Git, not known'],
      ['trial-disobeyed', 'The workflow runs this app', '2 of 3 parts are done'],
    ] as const) {
      await page.goto('about:blank');
      await dashboard(page, state);
      await expect(production(page), state).toContainText(words);
      await expect(bar(production(page)), state).toHaveAccessibleName(name);
      await expect(production(page).getByRole('link', { name: 'Open in GitHub: Checkout' }), state).toHaveAttribute('href', RUN);
    }
    await show(page, 'run-failed'); // the run ended
    await expect(production(page)).toHaveText('Not known2.8.1 failed');
    await show(page, 'running');
    await expect(production(page)).toHaveText('2.8.1');
    await page.evaluate(() => window.script.problem({ code: 'signed-out', text: 'Your sign-in has ended.' })); // nobody looks any more
    await expect(production(page)).toContainText('Last seen: The workflow is working on it. Nothing new in Git yet');
  });

  test('a failure while the run goes on can be told without colour', async ({ page }) => {
    /** The height of each part. */
    const parts = () => production(page).locator('.progress > span').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height));
    await dashboard(page, 'part-3-syncing');
    await expect(bar(production(page))).toBeVisible();
    expect(await parts()).toEqual([6, 6, 6, 6, 6]);
    await show(page, 'part-3-failed');
    await expect(bar(production(page))).toHaveAccessibleName(/, failed$/);
    expect(await parts()).toEqual([6, 6, 6, 12, 6]);
    // Where the system has colours of its own, the bar has no words beside it that would do.
    await page.emulateMedia({ forcedColors: 'active' });
    const colours = await production(page).locator('.progress > span').evaluateAll((all) => all.map((el) => getComputedStyle(el).backgroundColor));
    expect(new Set(colours).size, colours.join()).toBe(3); // done, failed, still to come
  });

  for (const width of WIDTHS) test(`the row keeps its height from the start to the end of a run, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await dashboard(page, 'live');
    const height = async () => (await row(page, 'Checkout').boundingBox())!.height;
    const before = await height();
    const during: number[] = [];
    for (const state of ['part-1', 'running', 'part-3', 'part-3-syncing', 'part-3-failed', 'part-4', 'part-4-again', 'second-try']) {
      await show(page, state);
      await expect(bar(production(page)), state).toBeVisible();
      during.push(await height());
    }
    expect(new Set(during).size, during.join()).toBe(1);
    expect(Math.abs(during[0]! - before)).toBeLessThanOrEqual(1);
    await show(page, 'part-done');
    await expect(bar(production(page))).toHaveCount(0);
    expect(await height()).toBe(before);
  });

  for (const width of WIDTHS) test(`the list tells about a run of somebody else, and about a new one after it was cleared, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const open = async () => { if (width === 360) await panel(page).getByRole('button', { name: 'Show' }).click(); };
    await dashboard(page, 'elsewhere-running');
    await expect(bar(production(page, 'Catalog'))).toBeVisible();
    await open();
    await expect(panel(page)).toContainText('The workflow is working on it. Nothing new in Git yet, 1 min');
    await show(page, 'part-done');
    await panel(page).getByRole('button', { name: 'Clear' }).click();
    await expect(page.locator('body')).not.toContainText('Runs on Production');
    await show(page, 'running');
    await expect(bar(production(page))).toBeVisible();
    await open();
    await expect(panel(page)).toContainText('The workflow is working on it. Nothing new in Git yet, 1 min');
  });
});
