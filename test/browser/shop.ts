// The live page in a browser: the built page, the real function, and test/fake-github.ts as GitHub.
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { startPreview } from '../../scripts/preview.ts';
import type { BoardConfig } from '../../src/contract.ts';
import { CLIENT, type FakeGitHub, type FakeRepo } from '../fake-github.ts';
import { INFRA, type harborShop } from '../fixtures/harbor-shop.ts';

export const NOW = Date.parse('2026-12-23T10:00:00Z');
export const FILE = '.github/releaseship.json';
/** As the real one answers. The page may read an answer only because of these. */
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'ETag, Link, Location, Retry-After, X-GitHub-OTP, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Used, X-RateLimit-Resource, X-RateLimit-Reset',
};
const PREFLIGHT = { ...CORS, 'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE', 'access-control-allow-headers': 'Authorization, Content-Type, If-Match, If-None-Match, X-Requested-With, User-Agent, X-GitHub-Api-Version' };

interface Sent { method: string; url: string; headers: Record<string, string>; body: string }
export interface Played { github: FakeGitHub; infra: FakeRepo; config: BoardConfig }

/** A shop with its file, our page on a free port, and GitHub played for this browser. */
export async function openShop<S extends Played>(first: BrowserContext, shop: S) {
  shop.infra.commit({ files: { [FILE]: JSON.stringify(shop.config) } });
  const { github } = shop;
  const { server, origin } = await startPreview({ port: 0, clientId: CLIENT.id, clientSecret: CLIENT.secret, slug: 'harbor-shop-releases', fetch: github.fetch });
  github.callbacks = [`${origin}/`];

  const sent: Promise<Sent>[] = [];
  const said: string[] = [];
  /** One more browser in front of the same GitHub. */
  async function join(context: BrowserContext) {
    context.on('request', (r) => { sent.push(r.allHeaders().catch(() => r.headers()).then((headers) => ({ method: r.method(), url: r.url(), headers, body: r.postData() ?? '' }))); });
    context.on('console', (m) => said.push(m.text()));
    context.on('weberror', (e) => said.push(e.error().message));

    // A page with links, not a redirect: a redirect that a test makes up does not count as another website.
    await context.route('https://github.com/login/oauth/authorize?*', (route) => {
      const link = (login: string | null) => `<p><a href="${github.authorize(route.request().url(), login).replaceAll('&', '&amp;')}">${login ?? 'Cancel'}</a></p>`;
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>GitHub</title><h1>GitHub</h1>${link('mona')}${link('hubert')}${link(null)}` });
    });
    await context.route('https://api.github.com/**', async (route) => {
      const request = route.request();
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: PREFLIGHT });
      const asked = github.fetch(request.url(), { method: request.method(), headers: await request.allHeaders(), body: request.postData() });
      const answer = await (github.losesAnswers ? asked.catch(() => null) : asked);
      if (!answer) return route.abort();
      return route.fulfill({ status: answer.status, headers: { ...Object.fromEntries(answer.headers), ...CORS }, body: await answer.text() });
    });
  }
  await join(first);

  return {
    ...shop, origin, said, join,
    /** Everything the browser asked for so far, with the headers it really sent. */
    sent: () => Promise.all(sent),
    /** Messages in the console that a test expects. */
    expected: [] as RegExp[],
    board: `${origin}/?board=${INFRA}`,
    async close(this: { expected: RegExp[] }) {
      server.closeAllConnections();
      server.close();
      expect(said.filter((text) => !this.expected.some((e) => e.test(text)))).toEqual([]);
    },
  };
}
export type Shop<S extends Played = ReturnType<typeof harborShop>> = Awaited<ReturnType<typeof openShop<S>>>;

export const signInButton = (page: Page) => page.getByRole('button', { name: 'Sign in with GitHub' });
/** The button, GitHub, and back. */
export async function signIn(page: Page, login = 'mona') {
  await signInButton(page).click();
  await page.getByRole('link', { name: login }).click();
  await expect(page.getByRole('banner')).toContainText(`Signed in as ${login}`);
}
export const main = (page: Page) => page.getByRole('main');
/** Every part of the first read is there. */
export async function loaded(page: Page) {
  await expect(page.getByRole('table').or(page.locator('#page-title')).first()).toBeVisible();
  await expect(main(page)).not.toContainText(/Reading what|Loading/);
}
export const row = (page: Page, name: string) => page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
