// npm start -- --config <file> [--port 8791]
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import type { BoardConfig } from '../src/contract.ts';
import { validateConfig } from '../src/model.ts';
import { createGitHub } from '../src/github/client.ts';
import { startServer } from './local.ts';

function stop(text: string): never {
  console.error(text);
  process.exit(1);
}

function options() {
  try { return parseArgs({ options: { config: { type: 'string' }, port: { type: 'string', default: '8791' } } }).values; } catch { return null; }
}
const given = options();
if (!given?.config) stop('Name the configuration: npm start -- --config <file>');
const port = Number(given.port);
if (!/^\d+$/.test(given.port) || port > 65535) stop('The port must be a number from 0 to 65535.');

const text = await readFile(given.config, 'utf8').catch(() => stop(`There is no file ${given.config} that can be read.`));
let config: BoardConfig;
try { config = JSON.parse(text); } catch { stop(`${given.config} is not valid JSON.`); }
const errors = validateConfig(config);
if (errors.length) stop(errors.join('\n'));

// The error of `gh` is not shown: only its code is looked at, so nothing it prints can end up here.
const token = await promisify(execFile)('gh', ['auth', 'token', '--hostname', 'github.com']).then(({ stdout }) => stdout.trim(), (e) =>
  stop(e.code === 'ENOENT' ? 'The GitHub CLI is missing. Install it from https://cli.github.com. Run: gh auth login' : 'You are not signed in to GitHub. Run: gh auth login'));
if (!token) stop('You are not signed in to GitHub. Run: gh auth login');

const server = await startServer({ config, github: createGitHub({ token, fetch, signIn: 'Run: gh auth login. Then start the server again.' }), folder: fileURLToPath(new URL('../dist/app/', import.meta.url)), port, dryRun: false, now: Date.now }).catch((e) =>
  stop(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Choose another one with --port.`
    : e.code === 'ENOENT' ? 'The page is not built. Run: npm run build' : `The server could not start on port ${port}. Choose another one with --port.`));
const address = server.address();
console.log(`ReleaseShip reads GitHub and changes nothing. Open http://127.0.0.1:${typeof address === 'object' ? address?.port : port}/`);
