// The live page in a browser: the built page, the real server, and test/fake-github.ts instead of GitHub.
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { expect, test as base, type Page } from '@playwright/test';
import { createGitHub } from '../../src/github/client.ts';
import { startServer } from '../../server/local.ts';
import { file, harborShop, kustomization } from '../fixtures/harbor-shop.ts';

const NOW = Date.parse('2026-12-23T10:00:00Z');
const TOKEN = 'ghp_test_must_not_leak';

interface Live {
  shop: ReturnType<typeof harborShop>;
  /** Lets the time pass for the server and for the page, which then asks again. */
  pass: (ms: number) => Promise<void>;
  /** Messages in the console that a test expects. */
  expected: RegExp[];
}
/** Each test has a server and a shop of its own. Every message in the console fails it: a broken header shows up there. */
const test = base.extend<{ live: Live }>({
  live: [async ({ page }, use) => {
    const shop = harborShop();
    let now = NOW;
    const server = await startServer({
      config: shop.config, github: createGitHub({ token: TOKEN, fetch: shop.github.fetch }), folder: fileURLToPath(new URL('../../dist/app/', import.meta.url)), port: 0, dryRun: false, now: () => now,
    });
    const said: string[] = [];
    page.on('console', (m) => said.push(m.text()));
    page.on('pageerror', (e) => said.push(e.message));
    const bodies: Promise<string>[] = [];
    page.on('response', (r) => { bodies.push(r.text().catch(() => '')); });
    await page.clock.install({ time: NOW });
    const expected: RegExp[] = [];
    const answer = await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    expect(answer?.headers()['content-security-policy']).toContain("default-src 'none'");
    await use({ shop, expected, pass: async (ms) => { now += ms; await page.clock.fastForward(ms); } });
    expect(said.filter((text) => !expected.some((e) => e.test(text)))).toEqual([]);
    expect((await Promise.all(bodies)).join()).not.toContain(TOKEN);
    server.closeAllConnections();
    server.close();
  }, { auto: true }],
});

const main = (page: Page) => page.getByRole('main');
const row = (page: Page, name: string) => page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
const cell = (page: Page, name: string, env: 'Test' | 'Production') => row(page, name).getByRole('cell').nth(env === 'Test' ? 1 : 2);
const mark = (page: Page, name: string, env: 'Test' | 'Production', says: string) => cell(page, name, env).getByRole('img', { name: says, exact: true });

test('versions and results from GitHub are on the dashboard and on the page of an app', async ({ page, live }) => {
  const { one, two, three } = live.shop.commits;
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbor Shop');
  await expect(cell(page, 'Catalog', 'Test')).toContainText(three.slice(0, 7));
  await expect(mark(page, 'Catalog', 'Test', 'Healthy')).toBeVisible();
  await expect(cell(page, 'Catalog', 'Production')).toContainText(one.slice(0, 7));
  await expect(cell(page, 'Checkout', 'Production')).toHaveText(`Not known${two.slice(0, 7)} failed`);
  await expect(mark(page, 'Checkout', 'Production', 'Failed')).toBeVisible();
  await expect(cell(page, 'Mailer', 'Production')).toHaveText('1.10No result reported');
  await expect(mark(page, 'Mailer', 'Production', 'Healthy')).toHaveCount(0);

  await row(page, 'Checkout').getByRole('link', { name: 'Checkout', exact: true }).click();
  await expect(main(page)).toContainText(`${two.slice(0, 7)} failed. What runs now is not known.`);
  await expect(main(page)).toContainText('Refunds by order line');
  await expect(main(page)).toContainText('Refunds are paid twice'); // why it is blocked
  await page.getByRole('link', { name: 'Deployments' }).first().click();
  await expect(main(page)).toContainText('oskar');
});

test('what GitHub does not show is named, and never looks healthy', async ({ page }) => {
  for (const [name, reason] of [
    ['Search', 'Version not readable: There is no k8s/test/search/kustomization.yaml on branch trial of harbor-shop/infra.'],
    ['Payments', 'Version not readable: There is no branch gone in harbor-shop/infra.'],
    ['Website', 'Version not readable: GitHub does not show harbor-shop/secret to your account, or it does not exist.'],
  ] as const) {
    await expect(row(page, name)).toContainText(reason);
    for (const env of ['Test', 'Production'] as const) await expect(mark(page, name, env, 'Version not readable')).toBeVisible();
    await expect(row(page, name).getByRole('img', { name: 'Healthy' })).toHaveCount(0);
  }
  await row(page, 'Search').getByRole('link', { name: 'Search', exact: true }).click();
  await expect(main(page)).toContainText('No version found');
  await expect(page.getByRole('table')).toHaveCount(0); // it would be empty
  await page.goBack();
  await row(page, 'Mailer').getByRole('link', { name: 'Mailer', exact: true }).click();
  await expect(main(page)).toContainText('No result for 1.10 on Production: none was found. Argo CD has to report it to GitHub.');
  await expect(main(page)).toContainText('Changes unknown for 0.4.0, 1.10: the image tag names no commit.');
});

test('nothing can be approved, rolled back or tried again', async ({ page, live }) => {
  await expect(row(page, 'Catalog')).toContainText('The board cannot start this release yet');
  for (const { id, name } of [{ id: '', name: 'Harbor Shop' }, ...live.shop.config.apps]) {
    await page.evaluate((to) => { location.hash = to ? `#/apps/${to}` : '#/'; }, id);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /list|approve|roll back|back to|again|sync/i })).toHaveCount(0);
  }
  await expect(page.getByRole('complementary', { name: /^To deploy/ })).toContainText('Nothing chosen yet');
  expect(live.shop.github.seen.filter((x) => !/^(POST \/graphql \w+|GET \/repos\/harbor-shop\/shop\/compare\/.*)$/.test(x))).toEqual([]); // it only read
});

test('a GitHub that fails keeps the old data with its age, and the next good read replaces it', async ({ page, live }) => {
  const { shop: { github, infra, commits: { one, three } }, expected, pass } = live;
  await expect(cell(page, 'Catalog', 'Production')).toContainText(one.slice(0, 7));
  await expect(main(page)).not.toContainText('What you see was read');
  infra.commit({ branch: 'trial', files: { [file('prod', 'catalog')]: kustomization({ catalog: `sha-${three}` }) } });
  github.instead = () => new Response('', { status: 500 });
  expected.push(/status of 502/); // the browser reports the answer of the server
  await pass(5 * 60_000);
  await expect(main(page)).toContainText('GitHub did not answer as expected. Try again in a minute.What you see was read 5 min ago.');
  await expect(cell(page, 'Catalog', 'Production')).toContainText(one.slice(0, 7));
  await expect(mark(page, 'Catalog', 'Production', 'Healthy')).toBeVisible();

  github.instead = () => undefined;
  await pass(6_000); // the server waits 5 seconds after a failure
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect(cell(page, 'Catalog', 'Production')).toHaveText(`${three.slice(0, 7)}No result reported`);
  await expect(main(page)).not.toContainText('What you see was read');
});

test('when the first read fails the page says why, and shows nothing as known', async ({ page, live }) => {
  live.shop.github.instead = () => new Response('', { status: 401 });
  live.expected.push(/status of 502/);
  await live.pass(61_000);
  await page.reload();
  await expect(main(page)).toContainText('GitHub does not accept the login. Sign in again.');
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Read again' })).toBeVisible();
});

test('at 360 px no page is wider than the window, in light and dark', async ({ page, live }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const { id, name } of [{ id: '', name: 'Harbor Shop' }, ...live.shop.config.apps]) {
      await page.evaluate((to) => { location.hash = to ? `#/apps/${to}` : '#/'; }, id);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(360);
    }
  }
});
