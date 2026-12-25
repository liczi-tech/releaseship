// The runs of the release workflow, which gives a version its number: those this tab started, and those of everybody else.
// They are read before the tags. So when a run has ended and there is no tag, it made none.
import { Refused, type App, type AppId, type BoardConfig, type Gap, type Releasing, type Snapshot, type Version } from '../contract.ts';
import { hasRelease, sameCode } from '../model.ts';
import type { GitHub } from './client.ts';
import { orRefused } from './read.ts';
import { listIn } from './runs.ts';

/** GitHub can need a moment until it shows a run that was started, or the tag that one made. */
const APPEARS = 60_000;

interface Work { id: number; repo: string; items: { app: AppId; to: string | null }[]; attempt: number; state: 'running' | 'done' | 'failed'; ended: number; /** Since when GitHub says that there is no such run. */ missing?: number }
/** A start whose run is not known. */
interface Lost { repo: string; app: AppId; version: Version; at: number; /** The runs from before it. */ before: Set<number> }

export function createReleases({ github, now }: { github: GitHub; now: () => number }) {
  const known = new Map<number, Work>();
  let lost: Lost[] = [];
  /** Repositories whose runs could not be read the last time. */
  const silent = new Set<string>();
  const path = (repo: string, ...rest: string[]) => ['repos', ...repo.split('/'), 'actions', ...rest];
  const reposOf = (config: BoardConfig) => [...new Set(config.apps.filter((a) => hasRelease(config, a)).map((a) => a.repo))];
  /** A run can name a commit that is cut, with or without `sha-`. */
  const isOf = (config: BoardConfig, app: App, version: Version) => (item: { app: AppId; to: string | null }) => {
    const commit = item.to?.replace(/^sha-/, '') ?? '';
    const other = config.apps.find((a) => a.id === item.app);
    return /^[0-9a-f]{7,40}$/.test(commit) && version.startsWith(commit) && other !== undefined && sameCode(config, other, app);
  };

  function take(repo: string, told: any) {
    if (!Number.isSafeInteger(told?.id)) return;
    const old = known.get(told.id);
    const attempt = Number(told.run_attempt ?? 1);
    // Answers can overtake each other. What has ended begins again only with another try.
    if (old && (attempt < old.attempt || (attempt === old.attempt && old.state !== 'running'))) return;
    const state = told.status !== 'completed' ? 'running' : told.conclusion === 'success' ? 'done' : 'failed';
    known.set(told.id, { id: told.id, repo, items: old?.items ?? listIn(String(told.display_title ?? '')).apps, attempt, state, ended: Date.parse(told.updated_at) });
  }
  /** One by its number, because no list has it any more, or not yet. */
  async function again(work: Work) {
    const told = await orRefused(github.rest('GET', path(work.repo, 'runs', String(work.id))));
    if (!(told instanceof Refused)) return take(work.repo, told);
    if (told.problem.code !== 'github-refused') return;
    work.missing ??= now();
    if (now() > work.missing + APPEARS) known.delete(work.id);
  }
  /** The last runs in one repository. */
  async function list(config: BoardConfig, repo: string): Promise<Refused | null> {
    const began = now();
    const found = await orRefused(github.rest('GET', path(repo, 'workflows', config.release!.workflow, 'runs'), { event: 'workflow_dispatch', per_page: '30' }));
    if (found instanceof Refused) { silent.add(repo); return found; }
    silent.delete(repo);
    for (const run of found.workflow_runs) take(repo, run);
    const listed = new Set(found.workflow_runs.map((r: any) => r.id));
    await Promise.all([...known.values()].filter((w) => w.repo === repo && w.state === 'running' && !listed.has(w.id)).map(again));
    lost = lost.filter((l) => {
      const app = config.apps.find((a) => a.id === l.app);
      if (l.repo !== repo) return true;
      return app && began < l.at + APPEARS && ![...known.values()].some((w) => w.repo === repo && !l.before.has(w.id) && w.items.some(isOf(config, app, l.version)));
    });
    return null;
  }

  return {
    /** The last runs of every repository with a release workflow. */
    async read(config: BoardConfig): Promise<Gap[]> {
      const gaps = await Promise.all(reposOf(config).map(async (repo): Promise<Gap[]> => {
        const no = await list(config, repo);
        return no ? [{ app: null, env: null, what: 'releasing', text: `Runs of ${config.release!.workflow} in ${repo} are not visible: ${no.problem.text}`, ...(no.problem.code === 'github-refused' ? { guide: 'workflow' as const } : {}) }] : [];
      }));
      return gaps.flat();
    },
    /** Asks only for what is on its way. Whether one of them ended or was found, so that a whole read has something new. */
    async watch(config: BoardConfig): Promise<boolean> {
      const [running, open] = [[...known.values()].filter((w) => w.state === 'running'), lost.length];
      await Promise.all([...running.map(again), ...[...new Set(lost.map((l) => l.repo))].map((repo) => list(config, repo))]);
      return lost.length < open || running.some((w) => known.get(w.id)?.state !== 'running');
    },
    /** Whether nobody knows what runs there. */
    unread: (repo: string) => silent.has(repo),
    /** The versions without a number that a run works on, or whose last run made none. */
    shown({ config, releases }: Pick<Snapshot, 'config' | 'releases'>): Releasing[] {
      return config.apps.filter((a) => hasRelease(config, a)).flatMap((app) => (releases[app.id] ?? []).flatMap(({ version, numbers }): Releasing[] => {
        if (numbers?.length) return [];
        const mine = [...known.values()].filter((w) => w.items.some(isOf(config, app, version))).sort((a, b) => b.id - a.id);
        const running = mine.find((w) => w.state === 'running' || (w.state === 'done' && now() < w.ended + APPEARS));
        const url = ({ repo, id }: Work) => `https://github.com/${repo}/actions/runs/${id}`; // our own address and not the one in the answer
        if (running) return [{ app: app.id, version, state: 'running', url: url(running) }];
        const start = lost.find((l) => isOf(config, app, version)({ app: l.app, to: l.version }));
        if (start) return [{ app: app.id, version, state: 'running', url: `https://github.com/${start.repo}/actions/workflows/${encodeURIComponent(config.release!.workflow)}` }];
        return mine[0] && numbers ? [{ app: app.id, version, state: 'failed', url: url(mine[0]) }] : [];
      }));
    },
    /** Remembers a start. Without a number its run has to be found. */
    started(repo: string, app: AppId, version: Version, run: string | null) {
      const id = Number(run);
      if (run === null) lost.push({ repo, app, version, at: now(), before: new Set(known.keys()) });
      else if (!known.has(id)) known.set(id, { id, repo, items: [{ app, to: version }], attempt: 1, state: 'running', ended: NaN });
    },
  };
}
export type Releases = ReturnType<typeof createReleases>;
