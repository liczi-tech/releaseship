import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveFolder } from '../scripts/static.ts';

/** A folder with a neighbour that must stay out of reach. `fetch` tidies "..", so the requests are made by hand. */
async function served(t: TestContext) {
  const top = await mkdtemp(join(tmpdir(), 'releaseship-'));
  await mkdir(join(top, 'site'));
  await mkdir(join(top, 'site-secret'));
  await writeFile(join(top, 'site', '_headers'), "/*\n  Content-Security-Policy: default-src 'none'; img-src https://x.example\n  X-Content-Type-Options: nosniff\n");
  await writeFile(join(top, 'site', 'index.html'), 'home');
  await writeFile(join(top, 'site', 'app.js'), 'code');
  await writeFile(join(top, 'site-secret', 'key'), 'secret');
  const server = createServer(await serveFolder(join(top, 'site'))).listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  t.after(async () => { server.close(); await rm(top, { recursive: true }); });
  const { port } = server.address() as AddressInfo;
  return (path: string) => new Promise<{ status: number | undefined; headers: IncomingHttpHeaders; body: string }>((done, fail) => {
    request({ host: '127.0.0.1', port, path, agent: false }, (res) => {
      let body = '';
      res.on('data', (part) => { body += part; }).on('end', () => done({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', fail).end();
  });
}

test('the static server sends every file with the headers of _headers', async (t) => {
  const get = await served(t);
  const home = await get('/');
  assert.deepEqual([home.status, home.body, home.headers['content-type']], [200, 'home', 'text/html; charset=utf-8']);
  for (const path of ['/', '/app.js', '/missing']) {
    const { headers } = await get(path);
    assert.equal(headers['content-security-policy'], "default-src 'none'; img-src https://x.example", path);
    assert.equal(headers['x-content-type-options'], 'nosniff', path);
  }
  assert.equal((await get('/app.js?v=1')).headers['content-type'], 'text/javascript');
});

test('the static server stays in its folder and survives a broken address', async (t) => {
  const get = await served(t);
  for (const path of ['/../site-secret/key', '/%2e%2e/site-secret/key', '/..%2fsite-secret%2fkey', '/%', '/%00', '/missing']) {
    const { status, body } = await get(path);
    assert.deepEqual([status, body], [404, 'Not found'], path);
  }
  assert.equal((await get('/')).status, 200);
});
