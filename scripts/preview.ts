// Serves the built pages with the production headers: npm run build && node scripts/preview.ts
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { serveFolder } from '../server/static.ts';

const port = Number(process.env.PORT ?? 8791);
createServer(await serveFolder(fileURLToPath(new URL('../dist/app/', import.meta.url))))
  .listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/demo.html`));
