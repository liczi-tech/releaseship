// Serves a folder with the headers of its `_headers` file, so a mistake in the Content-Security-Policy shows up locally.
import { readFile } from 'node:fs/promises';
import type { RequestListener } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

/** The headers of a folder, and a way to find the file for an address. Null: there is none, or it is outside the folder. */
export async function openFolder(folder: string) {
  const root = resolve(folder) + sep;
  const headers: Record<string, string> = Object.fromEntries((await readFile(join(root, '_headers'), 'utf8')).split('\n')
    .filter((l) => l.startsWith('  ')).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));

  const find = async (url = '/') => {
    try {
      const path = decodeURIComponent(new URL(url, 'http://x').pathname);
      const file = join(root, path.endsWith('/') ? `${path}index.html` : path);
      if (!file.startsWith(root)) return null;
      return { body: await readFile(file), headers: { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' } };
    } catch { return null; }
  };
  return { headers, find };
}

export async function serveFolder(folder: string): Promise<RequestListener> {
  const { headers, find } = await openFolder(folder);
  return async (req, res) => {
    const file = await find(req.url);
    if (file) res.writeHead(200, { ...headers, ...file.headers }).end(file.body);
    else res.writeHead(404, headers).end('Not found');
  };
}
