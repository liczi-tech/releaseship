// Starts the workflow that deploys, and the release workflow of an app. This is the only place that does, and it never tries twice (decision 21).
// What it throws does not say what else was started. Whoever asked adds that.
import { Refused, type Guide, type Started } from '../contract.ts';
import type { Approved, Pin } from '../model.ts';
import type { GitHub } from './client.ts';

/** Before the read and right before the start. `onLine` says only for sure that there is no network. */
export function needNetwork() {
  if (globalThis.navigator?.onLine === false) throw new Refused({ code: 'offline', text: 'This computer is offline.' });
}

interface How { inOrder: boolean; block: string | null; dryRun: boolean }
/** `items` with the full versions of the last read in `to`, and in `from` what the person saw. */
export async function startWorkflow(github: GitHub, { repo, workflow, branch = 'main', environments }: Pin, { env, items }: Pick<Approved, 'env' | 'items'>, { inOrder, block, dryRun }: How): Promise<Started> {
  const list = (version: 'from' | 'to') => items.map((i) => `${i.app}@${i[version]}`).join(', ');
  // `app` is a required choice in the workflow, which ignores it when `several` is set.
  // GitHub refuses an input that a workflow does not have, so only one that releases to several environments is told which.
  return dispatch(github, { repo, workflow, branch }, { app: items[0]!.app, several: list('to'), in_order: String(inOrder), seen: list('from'), block: block ?? '', dry_run: String(dryRun), ...(environments ? { environment: env } : {}) }, 'GitHub did not answer. The release may have started. Look in GitHub before you try again.');
}
/** The release workflow is in the repository of the app, and runs as it is on the default branch there. */
export async function startRelease(github: GitHub, { repo, workflow }: { repo: string; workflow: string }, { app, version }: { app: string; version: string }): Promise<Started> {
  needNetwork();
  const { full_name: name, default_branch: branch } = await github.rest('GET', ['repos', ...repo.split('/')]);
  if (String(name).toLowerCase() !== repo.toLowerCase()) throw moved(repo);
  return dispatch(github, { repo, workflow, branch: String(branch) }, { app, sha: version }, 'GitHub did not answer. The release may have started, and nothing was deployed. Look in GitHub before you try again.');
}

const no = (text: string, guide?: Guide) => new Refused({ code: 'github-refused', text, ...(guide ? { guide } : {}) });
const moved = (repo: string) => no(`The repository ${repo} was renamed or moved, so the start did not go there. Correct the name in the file of the board.`, 'mistakes');
async function dispatch(github: GitHub, { repo, workflow, branch }: { repo: string; workflow: string; branch: string }, inputs: Record<string, string>, silence: string): Promise<Started> {
  needNetwork();
  const answer = await github.start(['repos', ...repo.split('/'), 'actions', 'workflows', workflow, 'dispatches'], { ref: branch, inputs });
  if (!answer) throw new Refused({ code: 'maybe-started', text: silence });
  const { status, content } = answer;
  if (status >= 200 && status < 300) {
    const id: unknown = content?.workflow_run_id;
    // Our own address and not the one in the answer: it becomes a link.
    return Number.isSafeInteger(id) ? { runId: String(id), url: `https://github.com/${repo}/actions/runs/${id}` } : { runId: null, url: `https://github.com/${repo}/actions/workflows/${encodeURIComponent(workflow)}` };
  }
  if (status < 400) throw moved(repo); // a browser gives a redirect the status 0
  if (status === 401 || status === 403) throw no(`GitHub refused the start. Either you have no write access to ${repo}, or the App lacks "Actions: write" or is not installed there.`, 'start');
  if (status === 404) throw no(`GitHub finds no workflow ${workflow} in ${repo}. Either it is not on the default branch, or you or the App have no access there.`, 'workflow');
  if (status === 422) throw no(`GitHub did not take the start. Usually the workflow ${workflow} in ${repo} has no such input, or there is no branch ${branch}.`, 'inputs');
  throw no(`GitHub did not take the start of ${workflow}.`);
}
