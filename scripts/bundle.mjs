// Writes dist/releaseship-demo.html: the demo as one file that opens without a server.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const read = (p, enc = 'utf8') => readFile(new URL(`../public/${p}`, import.meta.url), enc);
const data = async (p, type) => `data:${type};base64,${(await read(p, null)).toString('base64')}`;

const css = (await read('app/style.css')).replace('../fonts/dm-sans-latin.woff2', await data('fonts/dm-sans-latin.woff2', 'font/woff2'));
// demo.js and main.js both name something "state", so each file keeps its own scope.
const [model, demo, main] = await Promise.all(['model.js', 'demo.js', 'main.js'].map(async (f) => (await read(`app/${f}`)).replace(/^import .*$/gm, '')));
const names = (src) => [...src.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]);
const scope = (src) => `(() => {\n${src.replace(/^export /gm, '')}\nreturn { ${names(src).join(', ')} };\n})()`;
const script = `const model = ${scope(model)};\nconst demoData = ${scope(demo)};\n(({ ${names(model).join(', ')} }, { config, state: demo }) => {\n${main}\n})(model, demoData);`;

const html = (await read('index.html'))
  .replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${css}</style>`)
  .replace('<script src="app/theme.js"></script>', `<script>${await read('app/theme.js')}</script>`)
  .replace(/\s*<script type="module"[^>]*><\/script>/, '')
  .replace('href="favicon.svg"', `href="${await data('favicon.svg', 'image/svg+xml')}"`)
  .replace('src="liczi.svg"', `src="${await data('liczi.svg', 'image/svg+xml')}"`)
  .replace('</body>', () => `<script type="module">${script.replaceAll('</', '<\\/')}</script></body>`);

await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/releaseship-demo.html', import.meta.url), html);
console.log(`dist/releaseship-demo.html ${(html.length / 1024).toFixed(0)} kB`);
