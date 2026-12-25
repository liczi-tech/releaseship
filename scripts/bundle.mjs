// Writes dist/releaseship-demo.html: the demo as one file that opens without a server.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const read = (name) => readFile(new URL(`../public/${name}`, import.meta.url));
const image = async (name) => `data:image/svg+xml;base64,${(await read(name)).toString('base64')}`;

// A build of its own: with two entries Vite moves the code they share into further files.
const { output } = await build({
  root: fileURLToPath(new URL('../', import.meta.url)),
  configFile: false,
  logLevel: 'warn',
  build: { write: false, cssCodeSplit: false, assetsInlineLimit: Infinity, modulePreload: false, rolldownOptions: { input: 'demo.html', output: { codeSplitting: false } } },
});
const one = (ending) => {
  const found = output.filter((f) => f.fileName.endsWith(ending));
  if (found.length !== 1) throw new Error(`Expected one ${ending} file in the build, found ${found.length}.`);
  return found[0].source ?? found[0].code;
};
const inScript = (text) => text.replaceAll('</script', '<\\/script');

let html = one('.html');
/** Every replacement has to find its place, or the file would silently miss a part. */
const swap = (from, to) => {
  if (!from.test(html)) throw new Error(`Not found in the built page: ${from}`);
  html = html.replace(from, () => to);
};
swap(/<link rel="stylesheet"[^>]*>/, `<style>${one('.css')}</style>`);
swap(/<script src="[^"]*theme\.js"><\/script>/, `<script>${inScript(String(await read('theme.js')))}</script>`);
swap(/\s*<script type="module"[^>]*><\/script>/, '');
swap(/(?<=href=")[^"]*favicon\.svg/, await image('favicon.svg'));
swap(/ data-home="[^"]*"/, ''); // there is no page to go back to
swap(/(?=<\/body>)/, `<script type="module">${inScript(one('.js'))}</script>`);

await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/releaseship-demo.html', import.meta.url), html);
console.log(`dist/releaseship-demo.html ${(html.length / 1024).toFixed(0)} kB`);
