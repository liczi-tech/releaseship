// Which board an address means, and its file at GitHub. Anybody can send somebody a link to a board, so neither is trusted.
import { Refused, type BoardConfig, type Problem } from '../contract.ts';
import type { GitHub } from '../github/client.ts';
import { isBranch, isRepo, validateFoundConfig } from '../model.ts';

const FILE = '.github/releaseship.json';
const LARGEST = 64 * 1024;

export interface BoardId { repo: string; /** null: the default branch. */ branch: string | null }
export const boardName = ({ repo, branch }: BoardId) => (branch === null ? repo : `${repo}, branch ${branch}`);
const noBoard = (text: string): Problem => ({ code: 'no-board', text });

/**
 * Only the name of a branch, as `git check-ref-format` allows it. GitHub reads more into such a text: "HEAD~1", "@{1}", a
 * commit or a pull request. Those also find what strangers wrote in a fork.
 */
const isBranchName = (text: string) => isBranch(text) && text.length <= 255 && !/[~^?*[\\\p{C}]|@\{|\/\/|^\/|\/$|(^|\/)\.|\.$|\.lock(\/|$)/u.test(text)
  && !/^(refs\/.*|HEAD|@|[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/.test(text);

/** The board that `/?board=owner/name&branch=name` means, or what a person can do instead. */
export function boardFrom(search: string): BoardId | Problem {
  const asked = new URLSearchParams(search);
  const [repo, branch] = [asked.get('board'), asked.get('branch')];
  if (!repo) return noBoard('Which board do you want to open? Name the repository that has its file.');
  if (!isRepo(repo)) return noBoard('The address names no repository. Write it as owner/name, for example harbor-shop/infra.');
  if (branch !== null && !isBranchName(branch)) return noBoard('The address names no branch. A board can be read from a branch of its repository, but not from a commit or a pull request.');
  return { repo, branch };
}

/** The configuration of a board. Rejects with `Refused`. */
export async function readConfig(github: GitHub, id: BoardId): Promise<BoardConfig> {
  const [owner, name] = id.repo.split('/');
  const file = `${id.branch === null ? 'HEAD' : `refs/heads/${id.branch}`}:${FILE}`;
  const { data, errors } = await github.graphql('query BoardFile($owner: String!, $name: String!, $file: String!) { repository(owner: $owner, name: $name) { object(expression: $file) { ... on Blob { text isTruncated } } } }', { owner, name, file });
  const blob = data.repository === null ? null : data.repository?.object;
  // Only a clear "nothing there" is one. It takes the old data off the page.
  if (blob === undefined || (!blob && errors.some((e) => e.type !== 'NOT_FOUND' && e.type !== 'FORBIDDEN'))) throw new Refused({ code: 'github-down', text: `GitHub did not answer for ${id.repo}. Try again in a minute.` });
  if (!blob) throw new Refused(noBoard(`There is no board in ${boardName(id)}, or GitHub does not show it to you.`));
  const wrong = (errors: string[]) => new Refused({ code: 'bad-config', text: [`The file ${FILE} in ${boardName(id)} has to be corrected:`, ...errors].join('\n') });
  if (blob.isTruncated || typeof blob.text !== 'string' || new TextEncoder().encode(blob.text).length > LARGEST) throw wrong(['It is not a text of at most 64 kB.']);
  let config: unknown;
  try { config = JSON.parse(blob.text); } catch { throw wrong(['It is not valid JSON.']); } // the message of the error would quote the file
  const mistakes = validateFoundConfig(config, id.repo);
  if (mistakes.length) throw wrong(mistakes);
  return config as BoardConfig;
}
