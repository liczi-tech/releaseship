// Which board an address means, and its file at GitHub. Anybody can send somebody a link to a board, so neither is trusted.
import { Refused, type BoardConfig, type Problem } from '../contract.ts';
import { readJson, type GitHub } from '../github/client.ts';
import { isBranch, isRepo, validateFoundConfig } from '../model.ts';

export const FILE = '.github/releaseship.json';
const LARGEST = 64 * 1024;

export interface BoardId { repo: string; /** null: the default branch. */ branch: string | null }
export const boardName = ({ repo, branch }: BoardId) => (branch === null ? repo : `${repo}, branch ${branch}`);
const noBoard = (text: string): Problem => ({ code: 'no-board', text });

/**
 * Only the name of a branch, as `git check-ref-format` allows it, without signs that look like a space or
 * that nobody sees: "main" with one of those is another branch. A commit or a pull request is none: GitHub also finds
 * those of forks, which strangers write.
 */
export const isBranchName = (text: unknown): text is string => isBranch(text) && text.length <= 255 && !/[~^?*[\\\p{C}\u2800\p{DI}]|@\{|\/\/|^\/|\/$|(^|\/)\.|\.$|\.lock(\/|$)/u.test(text)
  && !/^(refs\/.*|HEAD|@|[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/.test(text);

/** The board that `/?board=owner/name&branch=name` means, or what a person can do instead. null: it names none, so the page shows which there are. */
export function boardFrom(search: string): BoardId | Problem | null {
  const asked = new URLSearchParams(search);
  const [repo, branch] = [asked.get('board'), asked.get('branch')];
  if (!repo) return null;
  if (!isRepo(repo)) return noBoard('The address names no repository. Write it as owner/name, for example harbor-shop/infra.');
  if (branch !== null && !isBranchName(branch)) return noBoard('The address names no branch. A board can be read from a branch of its repository, but not from a commit or a pull request.');
  return { repo, branch };
}

/** Text from a file as one line of a sensible length, without signs that nobody sees. The same line again stays as it is. */
export function oneLine(text: string): string {
  const one = [...text.replace(/[\s\p{C}]+/gu, ' ').trim()]; // by whole characters, because half of one is a sign that nobody sees
  return one.length > 200 ? `${one.slice(0, 200).join('')}…` : one.join('');
}

/** What the file of a board says: its configuration, or its mistakes. */
export function configOf(blob: { text?: unknown; isTruncated?: unknown }, repo: string): BoardConfig | string[] {
  if (blob.isTruncated || typeof blob.text !== 'string' || new TextEncoder().encode(blob.text).length > LARGEST) return ['It is not a text of at most 64 kB.'];
  let config: unknown;
  try { config = readJson(blob.text); } catch { return ['It is not valid JSON.']; } // the message of the error would quote the file
  const mistakes = validateFoundConfig(config, repo);
  return mistakes.length ? mistakes : config as BoardConfig;
}

/**
 * The configuration of a board. Rejects with `Refused`. `known` has what was read before, by the text of the file: the same
 * text gives the same object, so a start can tell whether the person saw this file.
 */
export async function readConfig(github: GitHub, id: BoardId, known = new Map<string, BoardConfig>()): Promise<BoardConfig> {
  const [owner, name] = id.repo.split('/');
  // Without following a rename: the old name can lead to a repository of somebody else, and a start would go there.
  // Through the branch itself and never as an expression "branch:file": Git reads "x-1-g9f31c2e" in one as a commit, also of a fork.
  const { data, errors } = await github.graphql(`query BoardFile($owner: String!, $name: String!${id.branch === null ? '' : ', $ref: String!'}) { repository(owner: $owner, name: $name, followRenames: false) {
    ref: ${id.branch === null ? 'defaultBranchRef' : 'ref(qualifiedName: $ref)'} { target { ... on Commit { file(path: "${FILE}") { object { ... on Blob { text isTruncated } } } } } } } }`, { owner, name, ...(id.branch === null ? {} : { ref: `refs/heads/${id.branch}` }) });
  let blob = data; // null where GitHub says that there is nothing, undefined where the answer makes no sense
  for (const step of ['repository', 'ref', 'target', 'file', 'object']) blob = blob && blob[step];
  // Only a clear "nothing there" is one. It takes the old data off the page.
  if (blob === undefined || (!blob && errors.some((e) => e.type !== 'NOT_FOUND' && e.type !== 'FORBIDDEN'))) throw new Refused({ code: 'github-down', text: `GitHub did not answer for ${id.repo}. Try again in a minute.` });
  if (!blob) throw new Refused({ ...noBoard(`There is no board in ${boardName(id)}, or GitHub does not show it to you.`), guide: 'board' });
  const before = blob.isTruncated ? undefined : known.get(blob.text);
  if (before) return before;
  const config = configOf(blob, id.repo);
  if (Array.isArray(config)) throw new Refused({ code: 'bad-config', guide: 'mistakes', text: [ // a mistake quotes the file, so each stays one line
    `The file ${FILE} in ${boardName(id)} has to be corrected:`, ...config.slice(0, 20).map(oneLine), ...(config.length > 20 ? [`And ${config.length - 20} more.`] : []),
  ].join('\n') });
  known.set(blob.text, config);
  return config;
}
