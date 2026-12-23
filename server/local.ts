// The local server: the built page and the API on 127.0.0.1, and only for a browser that asks for exactly this address.
import { once } from 'node:events';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ProblemCode } from '../src/contract.ts';
import { createApi, type ApiOptions } from './api.ts';
import { openFolder } from '../scripts/static.ts';

export async function startServer({ folder, port, ...options }: Omit<ApiOptions, 'origin'> & { folder: string; port: number }): Promise<Server> {
  const { headers, find } = await openFolder(folder);
  const refuse = (res: ServerResponse, status: number, code: ProblemCode, text: string, more = {}) =>
    res.writeHead(status, { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...more }).end(JSON.stringify({ error: { code, text } }));

  const server = createServer({ requireHostHeader: false }); // a missing Host is refused below, with an explanation
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`; // only known now when the port was 0
  const origin = `http://${host}`;
  const api = createApi({ ...options, origin });

  server.on('request', async (req, res) => {
    // Another website can point its own name at this address. Its name is then in Host.
    if (req.headers.host !== host) return refuse(res, 403, 'wrong-host', `Open ${origin}/ instead.`);
    try {
      const url = new URL(req.url!, origin);
      if (/^\/api(\/|$)/.test(url.pathname)) {
        const answer = await api(new Request(url, { method: req.method! }));
        return res.writeHead(answer.status, { ...headers, ...Object.fromEntries(answer.headers) }).end(await answer.text());
      }
    } catch { return refuse(res, 400, 'bad-request', 'This request cannot be understood.'); }
    const file = await find(req.url);
    if (!file) return refuse(res, 404, 'not-found', `There is nothing at this address. The board is at ${origin}/.`);
    if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(res, 405, 'not-allowed', 'Files can only be read.', { Allow: 'GET, HEAD' });
    res.writeHead(200, { ...headers, ...file.headers }).end(file.body);
  });
  return server;
}
