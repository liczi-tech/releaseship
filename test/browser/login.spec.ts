// Signing in, in a real browser on the built page. Tests named "attack" are lines of the table in docs/tasks/06-static-page.md.
import { once } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test as base, type Page, type PlaywrightWorkerArgs } from '@playwright/test';
import { startPreview, throughCloudflare } from '../../scripts/preview.ts';
import { file, harborShop, kustomization } from '../fixtures/harbor-shop.ts';
import { FILE, loaded, main, NOW, openShop, row, signIn, signInButton, type Shop } from './shop.ts';

const HOUR = 3_600_000;
const test = base.extend<{ shop: Shop }>({
  shop: async ({ context }, use) => {
    const shop = await openShop(context, harborShop());
    await use(shop);
    await shop.close();
  },
});
const title = (page: Page) => page.getByRole('heading', { level: 1 });
/** Everything of the page that a script or the next person could read. */
const everything = (page: Page) => page.evaluate(() => [document.documentElement.outerHTML, document.title, location.href, JSON.stringify(history.state), JSON.stringify({ ...sessionStorage }), JSON.stringify({ ...localStorage }), document.cookie].join('\n'));

test('sign in, see the name, reload, sign out, sign in as somebody else', async ({ page, shop }) => {
  await page.goto(`${shop.board}#/apps/checkout`);
  await expect(title(page)).toHaveText('ReleaseShip');
  await signIn(page);
  await expect(title(page)).toHaveText('Checkout'); // back where the person was
  expect(page.url()).toBe(`${shop.board}#/apps/checkout`);
  await page.reload();
  await expect(page.getByRole('banner')).toContainText('Signed in as mona');
  await expect(title(page)).toHaveText('Checkout');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(main(page)).toContainText('You are signed out.');
  await expect.poll(() => shop.github.tokens.size).toBe(0);
  await signIn(page, 'hubert');
  await expect(title(page)).toHaveText('Checkout');
  expect([...shop.github.tokens.values()].map((t) => t.person.login)).toEqual(['hubert']);
});

test('cancel at GitHub: nothing changed, and the way to try again', async ({ page, shop }) => {
  await page.goto(shop.board);
  await signInButton(page).click();
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(main(page)).toContainText('You cancelled the sign-in at GitHub. Sign in when you are ready.');
  expect(page.url()).toBe(shop.board);
  await signIn(page);
  await expect(title(page)).toHaveText('Harbor Shop');
});

test('a sign-in that GitHub refuses says why: a wrong client secret, or too many sign-ins', async ({ page, shop }) => {
  shop.expected.push(/Failed to load resource/); // the browser reports the status of our function
  for (const [answer, sentence] of [
    [() => Response.json({ error: 'incorrect_client_credentials' }), 'GitHub does not accept the App of this page. Whoever runs the page has to check its client id and its client secret.'],
    [() => new Response('', { status: 429 }), 'GitHub takes no more sign-ins for now. Try again in a few minutes.'],
  ] as const) {
    shop.github.instead = (what) => (what === 'POST /login/oauth/access_token' ? answer() : undefined);
    await page.goto(shop.board);
    await signInButton(page).click();
    await page.getByRole('link', { name: 'mona' }).click();
    await expect(main(page)).toContainText(sentence);
  }
});

test('after 8 hours the old data stays with its age, and one click signs in again', async ({ page, shop }) => {
  let now = NOW;
  shop.github.now = () => now;
  await page.clock.install({ time: NOW });
  await page.goto(shop.board);
  await signIn(page);
  await expect(row(page, 'Checkout')).toBeVisible();
  await loaded(page);
  now += 8 * HOUR;
  await page.clock.fastForward(8 * HOUR);
  await expect(main(page)).toContainText('Your sign-in has ended. Sign in again.What you see was read');
  await expect(row(page, 'Checkout')).toBeVisible();
  expect(await page.evaluate(() => ({ ...sessionStorage }))).toEqual({ ended: 'true' });
  await page.reload();
  await expect(main(page)).toContainText('Your sign-in has ended. Sign in again.');
  await signIn(page);
  await expect(main(page)).not.toContainText('Your sign-in has ended');
});

test('attack: the token goes elsewhere, or the refresh token gets into the page', async ({ page, shop }) => {
  const seen: string[] = [];
  const look = async () => { seen.push(await everything(page)); };
  await page.goto(shop.board);
  await signIn(page);
  await expect(row(page, 'Checkout')).toBeVisible();
  const [token] = [...shop.github.tokens.keys()] as [string];
  const kept = await page.evaluate(() => sessionStorage.getItem('session'));
  expect(JSON.parse(kept!).token).toBe(token);
  await page.evaluate(() => { location.hash = '#/apps/checkout'; });
  await expect(title(page)).toHaveText('Checkout');
  await look();
  await page.reload();
  await expect(title(page)).toHaveText('Checkout');
  await look();
  // A release too, and what the workflow says about it.
  await page.evaluate(() => { location.hash = '#/'; });
  await row(page, 'Catalog').getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Approve and deploy 1 app' }).click();
  await expect(page.getByRole('complementary', { name: /^To deploy/ })).toContainText('Pipeline checks');
  await look();
  expect(shop.github.dispatched).toHaveLength(1);
  expect(JSON.stringify(shop.github.dispatched)).not.toContain('must_not_leak');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(main(page)).toContainText('You are signed out.');
  await look();
  await expect.poll(() => shop.github.tokens.size).toBe(0);

  const places = new Set<string>();
  for (const { method, url, headers, body } of await shop.sent()) {
    const { origin, pathname } = new URL(url);
    if (url.includes(token)) places.add(`address ${url}`);
    for (const [name, value] of Object.entries(headers)) if (value.includes(token)) places.add(`${name} to ${origin}`);
    if (body.includes(token)) places.add(`body of ${method} ${origin === shop.origin ? '' : origin}${pathname}`);
    expect(url + JSON.stringify(headers) + body).not.toContain('ghr_');
    expect(headers.referer, url).toBeUndefined();
  }
  expect([...places].sort()).toEqual(['authorization to https://api.github.com', 'body of POST /api/end']);
  expect(seen.map((text) => text.split(token).length - 1)).toEqual([1, 1, 1, 0]); // in sessionStorage, and nowhere after the sign-out
  expect(seen[0]!.replace(JSON.stringify({ session: kept }), '')).not.toContain(token);
  expect(seen.join() + shop.said.join()).not.toMatch(/ghr_|refresh_token/);
  expect(shop.said.join()).not.toContain('must_not_leak');
});

test('attack: a lure and a replayed code, opened twice, loaded again and reached with Back', async ({ page, shop }) => {
  const exchanged = () => shop.github.seen.filter((x) => x === 'POST /login/oauth/access_token').length;
  const lure = shop.github.authorize(`https://github.com/login/oauth/authorize?${new URLSearchParams({ client_id: 'Iv23harborshop', redirect_uri: `${shop.origin}/`, state: 'state_of_the_attacker', code_challenge: 'x', code_challenge_method: 'S256' })}`, 'mona');
  await page.goto(lure);
  await expect(main(page)).toContainText('This sign-in was not started in this tab');
  expect(await everything(page)).not.toMatch(/must_not_leak|state_of_the_attacker|[?&](code|state)=/);
  expect(page.url()).toBe(`${shop.origin}/`);

  await page.goto(shop.board);
  let callback = '';
  page.on('framenavigated', (frame) => { if (frame.url().includes('code=')) callback = frame.url(); });
  await signIn(page);
  expect(callback).toContain('code_must_not_leak');
  expect(page.url()).toBe(shop.board);
  await page.reload();
  await expect(title(page)).toHaveText('Harbor Shop');
  await page.goto(callback);
  await expect(page.getByRole('banner')).toContainText('Signed in as mona'); // a refused one changes nothing
  expect(page.url()).toBe(`${shop.origin}/`);
  await page.goBack();
  await expect(title(page)).toHaveText('Harbor Shop');
  await page.goBack(); // GitHub
  await page.goForward();
  await expect(title(page)).toHaveText('Harbor Shop');
  expect(exchanged()).toBe(1);

  const { searchParams } = new URL(callback);
  const secrets = [searchParams.get('code')!, searchParams.get('state')!, 'state_of_the_attacker', new URL(lure).searchParams.get('code')!];
  const requests = (await shop.sent()).filter((r) => r.url !== callback && r.url !== lure && !r.url.startsWith('https://github.com/login/oauth/authorize'));
  const holding = requests.filter((r) => secrets.some((s) => JSON.stringify(r).includes(s))).map((r) => new URL(r.url).pathname);
  expect(holding).toEqual(['/api/token']); // the one good exchange
});

/**
 * Chromium with its memory for Back, or these tests could not fail. Playwright switches it off, and its small headless
 * browser never has one, so this is the whole Chromium.
 */
async function withMemory(playwright: PlaywrightWorkerArgs['playwright'], run: (page: Page, shop: Shop) => Promise<void>) {
  const browser = await playwright.chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--disable-back-forward-cache'] });
  const context = await browser.newContext();
  const shop = await openShop(context, harborShop());
  await context.route('https://elsewhere.example/', (route) => route.fulfill({ contentType: 'text/html', body: `<h1>Elsewhere</h1><a href="${shop.board}">To the board</a>` }));
  try { await run(await context.newPage(), shop); } finally { await browser.close(); }
  await shop.close();
}
/** Marks this page, so that a test can tell whether the browser did bring it back, and what was on it at that moment. */
const mark = (page: Page) => page.evaluate(() => addEventListener('pageshow', (e) => { if (e.persisted) sessionStorage.setItem('brought back', `with "${document.body.innerText.trim()}"`); }));
/** `page.goBack` waits for ever for a page that comes from the memory. */
async function back(page: Page, steps: number) {
  // Only after the answer: a page that leaves at once can take the answer with it, and the test fails for nothing.
  await page.evaluate((n) => { (window as any).newest = true; setTimeout(() => history.go(-n)); }, steps);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('brought back')).catch(() => null), 'the browser did keep the page, and it was empty').toBe('with ""');
}
const elsewhere = async (page: Page) => {
  await page.evaluate(() => { location.assign('https://elsewhere.example/'); });
  await expect(title(page)).toHaveText('Elsewhere');
};

test('attack: the next person in the same tab comes back past GitHub', async ({ playwright }) => {
  await withMemory(playwright, async (page, shop) => {
    let now = NOW;
    shop.github.now = () => now;
    await page.clock.install({ time: NOW });
    await page.goto(shop.board);
    await signIn(page);
    await expect(row(page, 'Checkout')).toBeVisible();
    await loaded(page);
    // The page first: what it still reads must not meet a token that has ended.
    await page.clock.fastForward(8 * HOUR);
    now += 8 * HOUR;
    await expect(main(page)).toContainText('Your sign-in has ended.'); // the board of Mona is still there
    await mark(page);
    shop.github.people.hubert!.hidden.add('harbor-shop/infra');
    await signInButton(page).click();
    await page.getByRole('link', { name: 'hubert' }).click();
    await expect(page.getByRole('banner')).toContainText('Signed in as hubert');
    expect(await everything(page)).not.toMatch(/mona|Harbor Shop|Checkout/i);
    await back(page, 2);
    await expect(main(page)).toContainText('the browser brought back an old page');
    expect(await everything(page)).not.toMatch(/mona|Harbor Shop|Checkout/i);
  });
});

test('attack: the next person in the same tab goes back to a page from before the sign-out, and its old storage', async ({ playwright }) => {
  await withMemory(playwright, async (page, shop) => {
    await page.goto(shop.board);
    await signIn(page);
    await expect(row(page, 'Checkout')).toBeVisible();
    await mark(page);
    await elsewhere(page);
    await page.getByRole('link').click();
    await expect(row(page, 'Checkout')).toBeVisible();
    // GitHub does not confirm the end, so the token still works.
    shop.github.instead = (what) => (what.startsWith('DELETE') ? new Response('', { status: 500 }) : undefined);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(main(page)).toContainText('Signed out here. The token ends by itself at');
    expect(shop.github.tokens.size).toBe(1);
    shop.github.instead = () => undefined;
    const asked = shop.github.seen.length;
    // The browser brings the page back with the storage it had then: the token is in it again.
    await back(page, 2);
    await expect(main(page)).toContainText('the browser brought back an old page');
    expect(await everything(page)).not.toMatch(/mona|must_not_leak|Harbor Shop|Checkout/i);
    await expect.poll(() => shop.github.seen.slice(asked)).toEqual(['DELETE /applications/Iv23harborshop/token']); // nothing was read, and the token is ended after all
    expect(shop.github.tokens.size).toBe(0);
  });
});

test('attack: the next person in the same tab, somebody goes back to before the sign-in and is out for good', async ({ playwright }) => {
  await withMemory(playwright, async (page, shop) => {
    await page.goto(shop.board);
    await mark(page);
    await signIn(page);
    await expect(row(page, 'Checkout')).toBeVisible();
    await back(page, 2); // this page never knew the session
    await expect(main(page)).toContainText('the browser brought back an old page');
    await elsewhere(page);
    await page.getByRole('link').click();
    await expect(signInButton(page)).toBeVisible();
    expect(await everything(page)).not.toMatch(/mona|must_not_leak|Checkout/i);
  });
});

test('attack: the next person in the same tab goes back while a sign-in was finishing', async ({ playwright }) => {
  await withMemory(playwright, async (page, shop) => {
    let go = () => {};
    const wait = new Promise<undefined>((done) => { go = () => done(undefined); });
    shop.github.instead = (what) => (what === 'GET /user' ? wait : undefined);
    await page.goto(shop.board);
    await signInButton(page).click();
    await page.getByRole('link', { name: 'mona' }).click();
    await expect.poll(() => shop.github.seen).toContain('GET /user');
    await mark(page);
    await elsewhere(page);
    go(); // the answer waits for the page, which goes on with it as soon as the browser brings it back
    await page.waitForTimeout(300);
    await back(page, 1);
    await expect(main(page)).toContainText('the browser brought back an old page');
    expect(await everything(page)).not.toMatch(/mona|must_not_leak/i);
    await expect.poll(() => shop.github.tokens.size).toBe(0);
  });
});

test('attack: a hostile page frames or opens us', async ({ page, shop }) => {
  const answer = await page.goto(shop.board);
  const wanted = Object.fromEntries((await readFile(new URL('../../public/_headers', import.meta.url), 'utf8')).split('\n').filter((l) => l.startsWith('  ')).map((l) => [l.slice(0, l.indexOf(':')).trim().toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]));
  expect(Object.keys(wanted)).toHaveLength(6);
  expect(answer!.headers()).toMatchObject(wanted);
  // No script but our own, in the built page and in the browser.
  const built = new URL('../../dist/app/', import.meta.url);
  for (const name of (await readdir(built)).filter((n) => n.endsWith('.html'))) {
    const scripts = (await readFile(new URL(name, built), 'utf8')).match(/<script[^>]*>[^<]*/g) ?? [];
    expect(scripts.length).toBe(name === '404.html' ? 0 : 2);
    for (const script of scripts) expect(script).toMatch(/^<script (type="module" crossorigin )?src="\.\/[^":]+">$/);
  }
  expect(await page.evaluate(() => [...document.scripts].map((s) => new URL(s.src).origin))).toEqual([shop.origin, shop.origin]);

  shop.expected.push(/frame-ancestors|Framing/);
  // A real server on this computer: Chromium does not let a page from the internet reach 127.0.0.1 in the first place.
  const evil = createServer((_, res) => { res.setHeader('Content-Type', 'text/html').end(`<h1>Evil</h1><iframe src="${shop.board}"></iframe><button onclick="window.opened = window.open('${shop.board}')">open</button>`); }).listen(0, '127.0.0.1');
  await once(evil, 'listening');
  await page.goto(`http://localhost:${(evil.address() as AddressInfo).port}/`);
  await expect.poll(() => shop.said.join()).toMatch(/frame-ancestors|Framing/);
  await expect(page.frameLocator('iframe').getByRole('button')).toHaveCount(0);
  await page.getByRole('button', { name: 'open' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).opened.closed), 'the page that opened us has no hold of us').toBe(true);
  evil.closeAllConnections();
  evil.close();
});

test('attack: a script written into text', async ({ page, shop }) => {
  const { config, infra, shop: code, commits } = shop;
  const evil = '<img src=x onerror="window.hacked=1"><script>window.hacked=2</script>';
  const bad = code.commit({ message: `${evil} title`, by: `${evil} by`, login: null, files: { 'services/checkout/a.ts': '9' } });
  config.title = `${evil} board`;
  config.apps.find((a) => a.id === 'checkout')!.name = `${evil} app`;
  config.apps.find((a) => a.id === 'checkout')!.group = 'javascript:window.hacked=3';
  infra.commit({ files: { [FILE]: JSON.stringify(config) } });
  infra.commit({ branch: 'trial', files: {
    'k8s/test/kustomization.yaml': kustomization({ catalog: `sha-${commits.three}`, checkout: `sha-${bad}` }),
    'k8s/blocked.yaml': `blocked:\n- app: checkout\n  version: sha-${bad}\n  reason: '${evil} reason'\n`, [file('prod', 'mailer')]: kustomization({ mailer: `"${evil.replaceAll('"', '\\"')}"` }),
  } });
  await page.goto(shop.board);
  await signIn(page);
  await expect(title(page)).toHaveText(`${evil} board`);
  await expect(page.getByRole('navigation')).toContainText('javascript:window.hacked=3');
  for (const [to, ...texts] of [['#/apps/checkout', 'app', 'title', 'by', 'reason'], ['#/deployments', 'app'], ['#/apps/mailer', '']] as const) {
    await page.evaluate((hash) => { location.hash = hash; }, to);
    for (const text of texts) await expect(main(page)).toContainText(`${evil}${text && ` ${text}`}`);
    expect(await page.evaluate(() => [document.querySelectorAll('main img[src="x"], script:not([src]), a[href^="javascript"]').length, (window as any).hacked])).toEqual([0, undefined]);
  }
});

test('attack: a script written into text, HTML from text throws in our own scripts', async ({ page, shop }) => {
  // One of our own files does what a careless package would do. `page.evaluate` is not bound by the policy, a file is.
  await page.route('**/theme.js', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    window.tried = {};
    const attempt = (name, run) => { try { run(); tried[name] = 'worked'; } catch (e) { tried[name] = e.name; } };
    const box = document.createElement('div');
    attempt('innerHTML', () => { box.innerHTML = '<b>x</b>'; });
    attempt('outerHTML', () => { document.head.append(box); box.outerHTML = '<b>x</b>'; });
    attempt('insertAdjacentHTML', () => { box.insertAdjacentHTML('beforeend', '<b>x</b>'); });
    attempt('document.write', () => { document.write('<b>x</b>'); });
    attempt('eval', () => { (0, eval)('1'); });
    attempt('script.src', () => { document.createElement('script').src = 'https://evil.example/x.js'; });
    attempt('policy', () => { trustedTypes.createPolicy('mine', { createHTML: (x) => x }); });
    box.remove();
    fetch('https://evil.example/?token').then(() => { tried.fetch = 'worked'; }, (e) => { tried.fetch = e.name; });` }));
  shop.expected.push(/TrustedHTML|TrustedScript|Trusted Type|trusted-types|Content Security Policy|connect-src/i);
  await page.goto(shop.board);
  await expect(signInButton(page)).toBeVisible(); // the page itself needs none of this
  await expect.poll(() => page.evaluate(() => (window as any).tried)).toEqual({ innerHTML: 'TypeError', outerHTML: 'TypeError', insertAdjacentHTML: 'TypeError', 'document.write': 'TypeError', eval: 'EvalError', 'script.src': 'TypeError', policy: 'TypeError', fetch: 'TypeError' });
});

test('the preview answers like Cloudflare: not set up, set up, and the wrong origin', async ({ request, shop }) => {
  const bare = await startPreview({ port: 0, fetch: () => { throw new Error('nothing may be sent'); } });
  const app = await request.get(`${bare.origin}/api/app`);
  expect([app.status(), await app.json()]).toEqual([503, { error: 'not-set-up' }]);
  bare.server.close();
  bare.server.closeAllConnections();
  const good = await request.get(`${shop.origin}/api/app`);
  expect([good.status(), await good.json(), good.headers()['cache-control']]).toEqual([200, { clientId: 'Iv23harborshop', slug: 'harbor-shop-releases' }, 'no-store']);
  for (const headers of [{}, { Origin: 'https://evil.example' }, { Origin: 'http://evil.example', Host: 'evil.example' }] as Record<string, string>[]) {
    const answer = await request.post(`${shop.origin}/api/token`, { headers: { 'Content-Type': 'application/json', ...headers }, data: '{}' });
    expect([answer.status(), await answer.json()]).toEqual([403, { error: 'wrong-origin' }]);
  }
  expect((await request.post(`${shop.origin}/api/token`, { headers: { 'Content-Type': 'application/json', Origin: shop.origin }, data: `{"x":"${'x'.repeat(5000)}"}` })).status()).toBe(413);
  expect(shop.github.seen).toEqual([]);
});

test('the preview answers like Cloudflare: the body of a 502 or 504 is lost, any other arrives', async () => {
  const through = async (status: number) => {
    const answer = throughCloudflare(Response.json({ error: 'app' }, { status }));
    return [answer.status, answer.headers.get('content-type'), await answer.text()];
  };
  for (const status of [502, 504]) expect(await through(status)).toEqual([status, 'text/plain', `error code: ${status}`]);
  for (const status of [200, 400, 403, 503]) expect(await through(status)).toEqual([status, 'application/json', '{"error":"app"}']);
});

test('a page that nobody set up says so', async ({ page }) => {
  const bare = await startPreview({ port: 0, fetch: () => { throw new Error('nothing may be sent'); } });
  await page.goto(bare.origin);
  await signInButton(page).click();
  await expect(main(page)).toContainText('Nobody can sign in here yet. Whoever runs the page has to add the settings of its GitHub App.');
  bare.server.closeAllConnections();
  bare.server.close();
});
