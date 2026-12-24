// npm start: the built page with the headers of `_headers`, and the function beside it, as on Cloudflare Pages.
// For tests and development, not a second way to run a board. An App of your own comes from three variables.
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createExchange, type Settings } from '../server/exchange.ts';
import { serveFolder } from './static.ts';

/** Cloudflare puts its own text in place of the body of a 502 or 504, also when the function made it. */
export const throughCloudflare = (answer: Response): Response =>
  (answer.status === 502 || answer.status === 504 ? new Response(`error code: ${answer.status}`, { status: answer.status, headers: { 'Content-Type': 'text/plain' } }) : answer);

export async function startPreview({ port, ...settings }: Settings & { port: number }): Promise<{ server: Server; origin: string }> {
  const files = await serveFolder(fileURLToPath(new URL('../dist/app/', import.meta.url)));
  const exchange = createExchange(settings);
  const server = createServer().listen(port, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; // only known now when the port was 0
  // The address is ours and never the one in Host: another website can point its own name at this port.
  const requestOf = (req: IncomingMessage) => new Request(origin + req.url, {
    method: req.method!, headers: Object.entries(req.headersDistinct).flatMap(([name, all = []]) => all.map((value): [string, string] => [name, value])),
    ...(req.method === 'GET' || req.method === 'HEAD' ? {} : { body: Readable.toWeb(req), duplex: 'half' }),
  } as RequestInit);
  server.on('request', async (req, res) => {
    if (!req.url!.startsWith('/api/')) return files(req, res);
    try {
      const answer = throughCloudflare(await exchange(requestOf(req)));
      res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
    } catch { res.writeHead(400).end(); } // a method or a header that no request may have
  });
  return { server, origin };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PORT = '8791', GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: clientSecret, GITHUB_APP_SLUG: slug } = process.env;
  const { origin } = await startPreview({ port: Number(PORT), clientId, clientSecret, slug, fetch });
  console.log(`The demo: ${origin}/demo.html\nThe live page: ${origin}/${clientId && clientSecret && slug ? '' : ' (nobody can sign in: the settings of an App are missing)'}`);
}
