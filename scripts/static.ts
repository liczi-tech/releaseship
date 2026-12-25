// Serves a folder with the headers of its `_headers` file, so a mistake in the Content-Security-Policy shows up locally.
import { readFile } from 'node:fs/promises';
import type { RequestListener } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

export async function serveFolder(folder: string): Promise<RequestListener> {
  const root = resolve(folder) + sep;
  const headers: Record<string, string> = Object.fromEntries((await readFile(join(root, '_headers'), 'utf8')).split('\n')
    .filter((l) => l.startsWith('  ')).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));

  /** Null: there is no such file, or it is outside the folder. */
  const find = async (url = '/') => {
    try {
      const path = decodeURIComponent(new URL(url, 'http://x').pathname);
      const file = join(root, path.endsWith('/') ? `${path}index.html` : extname(path) ? path : `${path}.html`); // "/demo" is demo.html, as on Cloudflare Pages
      return file.startsWith(root) ? { body: await readFile(file), type: TYPES[extname(file)] ?? 'application/octet-stream' } : null;
    } catch { return null; }
  };
  return async (req, res) => {
    const file = await find(req.url);
    if (file) res.writeHead(200, { ...headers, 'Content-Type': file.type }).end(file.body);
    else res.writeHead(404, headers).end('Not found');
  };
}
