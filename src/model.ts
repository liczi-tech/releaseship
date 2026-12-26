// Pure rules of the board: no DOM, no network, no clock. Covered by test/model.test.ts, rules.test.ts and config.test.ts.
// Every app has a release cycle of its own: its versions, its deployments and its rollbacks touch no other app.
import type { Abilities, App, AppId, BoardConfig, Deployment, EnvId, Gap, Mode, Place, Problem, ProblemCode, Release, ReleaseRequest, Run, Snapshot, Target, Unread, Version } from './contract.ts';

/** What the rules need to know. A `Snapshot` has it, and so has the data of the demo. */
export interface Facts {
  releases: Record<AppId, Pick<Release, 'version' | 'tested' | 'unread' | 'numbers'>[]>;
  apps: Record<AppId, Record<EnvId, Pick<Place, 'version' | 'wanted' | 'health' | 'sync' | 'confirmedAt' | 'unread'>>>;
  deployments: Pick<Deployment, 'app' | 'env' | 'from' | 'to' | 'status'>[];
  blocked: Record<string, string>;
  /** Missing: every kind of target can be started. */
  can?: Pick<Abilities, 'targets'>;
  gaps?: Pick<Gap, 'app' | 'what'>[];
  unread?: Snapshot['unread'];
  unordered?: Snapshot['unordered'];
}
export type Why = 'unknown' | 'never-ran' | 'blocked' | 'current' | 'not-tested' | 'unhealthy' | 'unconfirmed' | 'by-hand' | 'pipeline' | 'unread';
export interface Verdict { action: Mode | null; why?: Why; /** Nothing proves that this version ran well. */ unsure?: true }
type Kind = 'not-shipped' | 'failed' | 'drift' | 'same' | 'newest-unknown' | 'ready' | Why;
export interface Status {
  kind: Kind; to?: Version; waiting?: number; direct?: boolean;
  /** Something about it is not read. */
  unread?: Unread;
  /** With the kind `unread`: what it looks like by now. It says where the app stands in a list, and nothing else. */
  guess?: Kind;
}

export const TARGET_TYPES: Target['type'][] = ['pin', 'tag'];
export const GATES: NonNullable<App['gate']>[] = ['healthy', 'none'];

export const isObject = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isList = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(isText);
/** An id ends up in "app@version, app@version", which the workflow takes apart again. */
const APP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const COMMIT = /^[0-9a-f]{40}$/;
// These become parts of addresses at GitHub. `fetch` resolves "..", so a name with it could call another repository.
const REPO = /^[A-Za-z0-9][\w.-]*\/(?!\.{1,2}$)[\w.-]+$/;
const WORKFLOW = /^[A-Za-z0-9._-]+\.ya?ml$/;
const FIELDS = ['$schema', 'version', 'title', 'environments', 'targets', 'apps', 'dryRun', 'release'];
/** So that it makes a valid tag, and with a number behind it only one. */
const TAG_PREFIX = /^(?!.*(\.\.|\/\/|\/\.|\.lock\/))[A-Za-z0-9_][A-Za-z0-9._/-]{0,59}(?<!\d)$/;
const BRANCH = /^(?!.*\.\.)[^:\s\x00-\x1f\x7f]+$/;

export const isRepo = (v: unknown): v is string => typeof v === 'string' && REPO.test(v);
export const isBranch = (v: unknown): v is string => typeof v === 'string' && BRANCH.test(v);

/** Whether a path is this folder, or in it. */
const within = (path: string, folder: string) => `${path.replace(/\/+$/, '')}/`.startsWith(`${folder.replace(/\/+$/, '')}/`);
/** Every problem in a configuration, as readable sentences. An empty list means it is valid. */
export function validateConfig(config: unknown): string[] {
  if (!isObject(config)) return ['The configuration must be a JSON object.'];
  const errors: string[] = [];
  if (config.version !== 1) errors.push('version must be 1.');
  if (!isText(config.title)) errors.push('title is missing.');
  // "dryrun" must not turn a trial into a release.
  for (const field of Object.keys(config)) if (!FIELDS.includes(field)) errors.push(`"${field}" is not a field of this file.`);
  if (config.dryRun !== undefined && typeof config.dryRun !== 'boolean') errors.push('dryRun must be true or false.');

  const envs: any[] = Array.isArray(config.environments) ? config.environments : [];
  if (envs.length < 2) errors.push('environments needs at least two entries, in promotion order.');
  const envIds = envs.map((e) => e?.id);
  envIds.forEach((id, i) => {
    if (!isText(id)) errors.push(`environments[${i}] has no id.`);
    else if (envIds.indexOf(id) !== i) errors.push(`environment "${id}" is listed twice.`);
  });

  const last: string = envIds.at(-1);
  const targets = isObject(config.targets) ? config.targets : {};
  if (!isObject(config.targets)) errors.push('targets is missing. It may be {} when no app needs one.');
  for (const [id, t] of Object.entries(targets)) {
    if (!TARGET_TYPES.includes(t?.type)) errors.push(`target "${id}": type must be ${TARGET_TYPES.join(' or ')}.`);
    if (!isRepo(t?.repo)) errors.push(`target "${id}": repo must look like owner/name.`);
    if (t?.type === 'pin' && !isText(t.workflow)) errors.push(`target "${id}": workflow is missing.`);
    else if (t?.type === 'pin' && !WORKFLOW.test(t.workflow)) errors.push(`target "${id}": workflow must be only the name of a file, such as release.yml.`);
    if (t?.branch !== undefined && !isBranch(t.branch)) errors.push(`target "${id}": branch must be a name.`);
    if (t?.blocked !== undefined && !isText(t.blocked)) errors.push(`target "${id}": blocked must be the path of a file.`);
    if (t?.type === 'tag' && !isText(t.prefix)) errors.push(`target "${id}": prefix is missing.`);
    if (t?.environments === undefined) continue;
    const named: unknown[] = Array.isArray(t.environments) ? t.environments : [];
    if (t.type !== 'pin') errors.push(`target "${id}": only a target of the type pin can name environments.`);
    else if (named.length < 2 || !named.includes(last) || !named.every((env, i) => envIds.indexOf(env) > 0 && named.indexOf(env) === i)) {
      errors.push(`target "${id}": environments must name at least two of this board, each once: the last one, and not the first, which the pipeline deploys.`);
    } else if (!named.every((env) => isText(env) && APP_ID.test(env))) errors.push(`target "${id}": the workflow reads the ids in environments, so they may only have letters, digits, ".", "_" and "-", and start with a letter or a digit.`);
  }

  const apps: any[] = Array.isArray(config.apps) ? config.apps : [];
  if (apps.length === 0) errors.push('apps is empty.');
  apps.forEach((app, i) => {
    const name = isText(app?.id) ? `app "${app.id}"` : `apps[${i}]`;
    if (!isText(app?.id)) errors.push(`${name} has no id.`);
    else if (apps.findIndex((a) => a?.id === app.id) !== i) errors.push(`${name} is listed twice.`);
    if (!isRepo(app?.repo)) errors.push(`${name}: repo must look like owner/name.`);
    const versions = isObject(app?.versions) ? app.versions : {};
    if (Object.keys(versions).length === 0) errors.push(`${name}: versions is empty.`);
    for (const [env, from] of Object.entries<any>(versions)) {
      if (!envIds.includes(env)) errors.push(`${name}: unknown environment "${env}".`);
      if (!isRepo(from?.repo) || !isText(from.file) || !isText(from.image)) errors.push(`${name}: the version file for "${env}" needs repo (owner/name), file and image.`);
      if (from?.branch !== undefined && !isBranch(from.branch)) errors.push(`${name}: branch for "${env}" must be a name.`);
    }
    if (app?.gate !== undefined && !GATES.includes(app.gate)) errors.push(`${name}: gate must be ${GATES.join(' or ')}.`);
    if (app?.paths !== undefined && !isList(app.paths)) errors.push(`${name}: paths must be a list of folders or files.`);
    if (app?.migrations !== undefined && !isList(app.migrations)) errors.push(`${name}: migrations must be a list of folders.`);
    if (app?.configuration !== undefined && !isList(app.configuration)) errors.push(`${name}: configuration must be a list of folders.`);
    else if (app?.configuration !== undefined && !isList(app.paths)) errors.push(`${name}: configuration needs paths, or nobody can tell what is not configuration.`);
    else for (const folder of app?.configuration ?? []) if (app.paths.some((path: string) => within(folder, path) || within(path, folder))) errors.push(`${name}: configuration and paths must be apart, but ${folder} is inside one of them, or has one inside.`);
    if (app?.tagPrefix !== undefined && !(typeof app.tagPrefix === 'string' && TAG_PREFIX.test(app.tagPrefix))) errors.push(`${name}: tagPrefix must be 1 to 60 letters, digits, ".", "_", "-" and "/" that begin the name of a Git tag, and not end with a digit.`);
    if (app?.release !== undefined && app.release !== null) errors.push(`${name}: release can only be null, for an app without a release workflow.`);
    if (app?.group !== undefined && !isText(app.group)) errors.push(`${name}: group must be a name.`);
    if (app?.target != null && typeof app.target !== 'string') errors.push(`${name}: target must be a key of targets, or null.`);
    const target = typeof app?.target === 'string' && Object.hasOwn(targets, app.target) ? targets[app.target] : undefined;
    if (target?.type === 'pin' && isText(app.id) && !APP_ID.test(app.id)) {
      errors.push(`${name}: the workflow reads the id, so it may only have letters, digits, ".", "_" and "-", and starts with a letter or a digit.`);
    }
    if (target?.type === 'pin' && app.id === 'plan') errors.push(`${name}: the workflow has a job of that name, which checks the list. Give the app another id.`);
    const written: unknown[] = target?.type !== 'pin' ? [] : Array.isArray(target.environments) ? target.environments : [last];
    for (const env of written) {
      if (!isText(env) || !Object.hasOwn(versions, env)) continue;
      const { repo, branch = 'main' } = versions[env] ?? {};
      if (isText(repo) && repo.toLowerCase() === String(target.repo).toLowerCase() && branch !== (target.branch ?? 'main')) {
        errors.push(`${name}: target "${app.target}" writes to branch "${target.branch ?? 'main'}" of ${target.repo}, but the file for "${env}" is read from "${branch}".`);
      }
    }
    if (!Object.hasOwn(versions, last)) return; // never shipped, so it needs no target
    if (app.target === undefined) errors.push(`${name} goes to "${last}" but has no target: name a key of targets, or say "target": null if it goes there another way.`);
    else if (typeof app.target === 'string' && !target) errors.push(`${name}: target "${app.target}" is not defined.`);
    if (Object.keys(versions).length === 1 && app.gate !== 'none') {
      errors.push(`${name} goes straight to "${last}". Say so on purpose with "gate": "none".`);
    }
  });
  const { release } = config;
  if (release !== undefined && !isObject(release)) errors.push('release must have a workflow and the environment that it stands before.');
  else if (release && errors.length === 0) {
    if (typeof release.workflow !== 'string' || !WORKFLOW.test(release.workflow)) errors.push('release: workflow must be the name of a file that ends with .yml or .yaml.');
    if (!releaseEnvs(config as unknown as BoardConfig).some((e) => e.id === release.before)) errors.push('release: before must be an environment that the board releases to.');
  }
  if (errors.length === 0) errors.push(...sharedTags(config as unknown as BoardConfig));
  return errors;
}
/** A number belongs to a code. So apps with the same tags have to be the same code, in several places. */
function sharedTags(config: BoardConfig): string[] {
  const paths = (app: App) => JSON.stringify([...app.paths ?? []].sort());
  return config.apps.flatMap((app, i) => {
    const first = config.apps.slice(0, i).find((a) => sameCode(config, a, app));
    if (!first) return [];
    const image = Object.keys(app.versions).find((env) => first.versions[env] && first.versions[env].image !== app.versions[env]!.image);
    const other = paths(first) !== paths(app) ? 'paths' : image ? `image for "${image}"` : null;
    return other ? [`app "${app.id}" and app "${first.id}" have the same tags in ${app.repo}, but not the same ${other}. Give one of them another tagPrefix.`] : [];
  });
}

/** Each path of an app is asked for from each of its versions, so many of them would use up what GitHub allows a person in an hour. */
const MOST = { apps: 50, environments: 5, pathsOfApp: 20, paths: 200 };
/**
 * The same for a file that was found in a repository. Anybody can send somebody a link to a board, so its file is not
 * trusted: it starts only workflows of its own repository, and reads only repositories of the same owner.
 */
export function validateFoundConfig(config: unknown, repo: string): string[] {
  if (!isObject(config)) return validateConfig(config);
  const entries = (v: unknown): any[] => (Array.isArray(v) ? v : isObject(v) ? Object.values(v) : []);
  const [environments, targets, apps] = [entries(config.environments), Object.entries<any>(isObject(config.targets) ? config.targets : {}), entries(config.apps)];
  if (apps.length > MOST.apps) return [`apps has ${apps.length} entries. At most ${MOST.apps} are allowed.`];
  if (environments.length > MOST.environments) return [`environments has ${environments.length} entries. At most ${MOST.environments} are allowed.`];
  const errors = validateConfig(config);
  const lower = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : ''); // GitHub does not tell Harbor-Shop from harbor-shop
  const owner = (v: unknown) => lower(v).split('/')[0];
  for (const [id, target] of targets) if (lower(target?.repo) !== lower(repo)) errors.push(`target "${id}": repo must be ${repo}, the repository of this file.`);
  const foreign = apps.flatMap((app) => [app?.repo, ...entries(app?.versions).map((v) => v?.repo)]).filter((other) => typeof other === 'string' && owner(other) !== owner(repo)); // anything else is already an error
  for (const other of new Set(foreign)) errors.push(`The repository ${other} does not belong to ${repo.split('/')[0]}, the owner of this file.`);
  for (const [i, env] of environments.entries()) if (!isText(env?.name)) errors.push(`environments[${i}] has no name.`);
  let paths = 0;
  for (const [i, app] of apps.entries()) {
    if (!isText(app?.name)) errors.push(`apps[${i}] has no name.`);
    if (app?.target == null && isText(app?.id) && !APP_ID.test(app.id)) errors.push(`apps[${i}]: the id may only have letters, digits, ".", "_" and "-", and starts with a letter or a digit.`); // it is in the address of its page
    const mine = entries(app?.paths).length + entries(app?.migrations).length + entries(app?.configuration).length;
    if (mine > MOST.pathsOfApp) errors.push(`apps[${i}] has ${mine} paths, migrations and configuration folders. At most ${MOST.pathsOfApp} are allowed.`);
    paths += mine;
  }
  if (paths > MOST.paths) errors.push(`The apps have ${paths} paths, migrations and configuration folders together. At most ${MOST.paths} are allowed.`);
  return errors;
}

type Versioned = Pick<Release, 'version'>;
const place = (releases: Versioned[] | undefined, version: Version | null) => (releases ?? []).findIndex((r) => r.version === version);
/** What Git asks for. It differs from what runs after a deployment that failed. */
const wanted = (here: Pick<Place, 'version' | 'wanted'>) => here.wanted ?? here.version;
/** Where a release goes when nobody says another place. */
export const lastEnv = (config: BoardConfig): EnvId => config.environments.at(-1)!.id;
/** The environment an app has to pass before this one, or null. */
export function gateEnv(config: BoardConfig, app: App, env = lastEnv(config)): EnvId | null {
  const mine = config.environments.map((e) => e.id).filter((id) => id in app.versions);
  return mine[mine.indexOf(env) - 1] ?? null;
}
/** Whether what is started for this target can release to an environment. Every one releases to the last. */
export const goesTo = (config: BoardConfig, target: Target | undefined, env: EnvId): boolean =>
  target !== undefined && (env === lastEnv(config) || (target.type === 'pin' && target.environments?.includes(env) === true));
/** Where a person can release this app to. */
export const goalsOf = (config: BoardConfig, app: App): EnvId[] => config.environments.map((e) => e.id).filter((env) => env in app.versions && (env === lastEnv(config) || (gateEnv(config, app, env) !== null && goesTo(config, config.targets[app.target ?? ''], env))));
/** The environments that a person can choose to release to. With one there is nothing to choose. */
export const releaseEnvs = (config: BoardConfig): BoardConfig['environments'] => config.environments.filter(({ id }) => id === lastEnv(config) || Object.values(config.targets).some((t) => goesTo(config, t, id)));
/** Whether an app gets its versions there from the pipeline: on its first environment. An app that has only the last one is released there. */
const byPipeline = (config: BoardConfig, app: App, env: EnvId) => env !== lastEnv(config) && env in app.versions && gateEnv(config, app, env) === null;

/** Decided by the order of releases, not by the look of the number. Null when a version is not in the list. */
export function deployMode(releases: Versioned[] | undefined, current: Version | null, target: Version | null): Mode | null {
  const [a, b] = [place(releases, current), place(releases, target)];
  if (a === -1 || b === -1) return null;
  if (a === b) return 'redeploy';
  return b < a ? 'deploy' : 'rollback';
}

/** The releases a deployment adds, or takes back. Skipped ones are included: their changes travel along. */
export function releasesBetween<R extends Versioned>(releases: R[], from: Version | null, to: Version | null): R[] | null {
  const [a, b] = [place(releases, from), place(releases, to)];
  return a === -1 || b === -1 ? null : releases.slice(Math.min(a, b), Math.max(a, b));
}

/** Whether a version ran on an environment. Its own deployments there decide. That the environment left it counts only if it was there before the first of them. */
function ranThere(state: Facts, appId: AppId, version: Version, env: EnvId): 'yes' | 'no' | 'unsure' {
  const mine = state.deployments.filter((d) => d.app === appId && d.env === env);
  const results = mine.filter((d) => d.to === version).map((d) => d.status);
  if (results.length === 0) return mine.some((d) => d.from === version) ? 'yes' : 'no';
  if (results.includes('done')) return 'yes';
  // The list is newest first, so the last index is the oldest.
  const wasThere = mine.findLastIndex((d) => d.from === version) > mine.findLastIndex((d) => d.to === version);
  return results.every((r) => r === 'failed') && !wasThere ? 'no' : 'unsure';
}

/** Whether the board can start a release of this app there at all. */
function startable(config: BoardConfig, app: App, state: Facts, env: EnvId): boolean {
  const target = app.target ? config.targets[app.target] : undefined;
  return target !== undefined && goesTo(config, target, env) && (state.can?.targets.includes(target.type) ?? true);
}

/** What is missing of an environment, or of the releases between it and a version. */
export function unreadTo(config: BoardConfig, app: App, state: Facts, version: Version, env = lastEnv(config)): Unread | undefined {
  const here = state.apps[app.id]?.[env];
  const between = here && releasesBetween(state.releases[app.id] ?? [], wanted(here), version);
  const some = (unread: Unread) => between?.some((r) => r.unread === unread);
  return state.unread?.[app.id] ?? (some('loading') ? 'loading' : some('failed') || here?.unread || (between?.length && state.unordered?.[app.id]) ? 'failed' : undefined);
}

/** What can be done with one release on an environment, and if nothing, why. Nothing goes out while somebody could not see all that it brings. */
export function releaseAction(config: BoardConfig, app: App, state: Facts, version: Version, env = lastEnv(config)): Verdict {
  const found = verdict(config, app, state, version, env);
  return found.action === 'deploy' && unreadTo(config, app, state, version, env) ? { action: null, why: 'unread' } : found;
}
/** The same by the facts alone, for the read after the click. What the release brings was on the screen (`checkSeen`). */
function verdict(config: BoardConfig, app: App, state: Facts, version: Version, env: EnvId): Verdict {
  if (byPipeline(config, app, env)) return { action: null, why: 'pipeline' };
  const here = state.apps[app.id]?.[env];
  if (!here) return { action: null, why: 'unknown' };
  if (state.unread?.[app.id]) return { action: null, why: 'unread' };
  const mode = deployMode(state.releases[app.id], wanted(here), version);
  if (mode === null) return { action: null, why: 'unknown' };
  const able = startable(config, app, state, env);
  if (!able && mode !== 'redeploy') return { action: null, why: 'by-hand' };
  if (here.wanted && version === here.version) return { action: mode }; // back to what still runs is always allowed
  const lost = state.unordered?.[app.id];
  if (lost && (mode === 'deploy' || lost.includes(version) || lost.includes(wanted(here)!))) return { action: null, why: 'unread' };
  if (mode !== 'redeploy' && state.blocked[`${app.id}@${version}`]) return { action: null, why: 'blocked' };
  if (mode === 'rollback') {
    const ran = ranThere(state, app.id, version, env);
    if (ran === 'no') return { action: null, why: 'never-ran' };
    return ran === 'unsure' ? { action: mode, unsure: true } : { action: mode };
  }
  if (state.blocked[`${app.id}@${version}`]) return { action: null, why: 'blocked' };
  if (needsRelease(config, app, env) && releaseOf(state, app, version)?.numbers === null) return { action: null, why: 'unread' };
  if (mode === 'redeploy') return { action: able && (here.wanted || here.sync === 'out') ? mode : null, why: 'current' };
  const gate = gateEnv(config, app, env);
  const there = gate && state.apps[app.id]?.[gate];
  if (gate && app.gate !== 'none') {
    const ahead = there ? deployMode(state.releases[app.id], wanted(there), version) : null;
    if (!there || ahead === null) return { action: null, why: 'unknown' };
    if (ahead === 'deploy') return { action: null, why: 'not-tested' };
    // The newest result of all the times it was there decides, as in the workflow. What is known about now can only refuse.
    const tested = state.releases[app.id]?.find((r) => r.version === version)?.tested?.[gate];
    const now = ahead === 'redeploy' ? there : null;
    if (tested === 'failed' || now?.wanted || now?.health === 'degraded') return { action: null, why: 'unhealthy' };
    const confirmed = !now || now.health === 'healthy' || (now.health === 'unknown' && now.confirmedAt !== undefined);
    if (tested === 'unknown' || !confirmed) return { action: null, why: now?.unread ? 'unread' : 'unconfirmed' };
  }
  return { action: 'deploy' };
}

/** What a refused start says: the code, and the sentence after the app and its version. Both environments with their names. */
const WHY_NOT = (here: string, gate: string): Record<Why, { code: ProblemCode; text: string }> => ({
  unknown: { code: 'unknown-version', text: 'is not a version the board knows. Pick another one.' },
  'never-ran': { code: 'never-ran', text: `never ran on ${here}, so there is nothing to go back to. Pick a version that did.` },
  blocked: { code: 'blocked', text: 'is blocked. Unblock it first, or pick another version.' },
  current: { code: 'current', text: 'is what Git already asks for. There is nothing to do.' },
  'not-tested': { code: 'not-tested', text: `was not on ${gate} yet. Wait until it is healthy there.` },
  unhealthy: { code: 'unhealthy', text: `is not healthy on ${gate}. Fix it there, or pick another version.` },
  unconfirmed: { code: 'unconfirmed', text: `has no result on ${gate} yet. Wait for it.` },
  'by-hand': { code: 'not-releasable', text: `goes to ${here} another way.` },
  pipeline: { code: 'not-releasable', text: `is deployed to ${here} by the pipeline.` },
  unread: { code: 'unread', text: 'cannot be checked, because the board has not read everything about it. Try again in a minute.' },
});
export const envName = (config: BoardConfig, env: EnvId): string => config.environments.find((e) => e.id === env)?.name ?? env;
export const whyNot = (config: BoardConfig, app: App, why: Why, env = lastEnv(config)) => WHY_NOT(envName(config, env), envName(config, gateEnv(config, app, env) ?? env))[why];

/** A commit, whole or cut, as the tag of an image has it. */
export const SHORT = /^(?:sha-)?[0-9a-f]{7,40}$/;
const IMAGE_TAG = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
/** One line without control characters, and not only spaces. */
const REASON = /^(?=.*\S)[^\p{Cc}\p{Cs}\u2028\u2029]{1,200}$/u;
const bare = (version: Version) => version.replace(/^sha-/, '');
/** The known version that a commit means, also one that is cut to 7 characters or more. Null: none, or more than one. */
export function fullVersion(releases: Versioned[] | undefined, text: string): Version | null {
  const found = SHORT.test(text) ? (releases ?? []).filter(({ version }) => (COMMIT.test(version) || /^sha-/.test(version) && SHORT.test(version)) && bare(version).startsWith(bare(text))) : [];
  return found.length === 1 ? found[0]!.version : null;
}

export type Pin = Extract<Target, { type: 'pin' }>;
/** What may go out, with full versions. `from` is still what the person saw. */
export interface Approved { target: string; env: EnvId; items: { app: AppId; from: Version; to: Version; mode: Mode }[] }
/** Whether two targets are the same workflow on the same branch. */
export const samePlace = (a: Target | undefined, b: Target | undefined) => a?.type === 'pin' && b?.type === 'pin'
  && a.repo.toLowerCase() === b.repo.toLowerCase() && a.workflow === b.workflow && (a.branch ?? 'main') === (b.branch ?? 'main');
export const isPin = (target: Target | undefined): target is Pin => target?.type === 'pin';
/** Whether the runs of this target's workflow could not be read. A gap that names another workflow says nothing about this one. */
const runsUnread = ({ config: { targets }, gaps }: Pick<Snapshot, 'config' | 'gaps'>, target: string | null | undefined) => gaps.some((g) => g.what === 'runs' && (!g.target || !target || samePlace(targets[g.target], targets[target])));
/** Whether an app was given this version since an earlier read. When that is not what Git asks for now, somebody took it back. */
export function releasedSince(before: Pick<Snapshot, 'deployments' | 'unread'>, now: Pick<Snapshot, 'deployments'>, app: AppId, version: Version, env: EnvId): boolean {
  if (before.unread?.[app]) return false; // it had only the newest ones
  const old = before.deployments.filter((d) => d.app === app && d.env === env);
  return old.length > 0 && now.deployments.some((d) => d.app === app && d.env === env && d.to === version && !old.some((o) => o.id === d.id)); // none before: they could not be read
}

/** Checks 2 to 4 of a start, before anything is asked. They protect against mistakes; what must hold is checked by the workflow (decision 7). */
export function checkRequest(config: BoardConfig, { items, block, env }: ReleaseRequest): Problem | null {
  if (items.length < 1 || items.length > 50) return { code: 'bad-request', text: 'A list has 1 to 50 apps.' };
  if (block !== null && items.length > 1) return { code: 'bad-request', text: 'Only the rollback of one app can block a version.' };
  if (block !== null && !REASON.test(block)) return { code: 'bad-request', text: 'The reason for a block is one line of 1 to 200 characters.' };
  const apps = items.map((i) => config.apps.find((a) => a.id === i.app));
  const unknown = apps.indexOf(undefined);
  if (unknown >= 0) return { code: 'unknown-app', text: `This board has no app "${items[unknown]!.app}".`, app: items[unknown]!.app };
  const known = apps as App[];
  const twice = known.find((a, i) => known.indexOf(a) !== i);
  if (twice) return { code: 'twice', text: `The list has ${twice.name} twice. Keep one of them.`, app: twice.id };
  const wrong = items.findIndex(({ from, to }) => !SHORT.test(to) || !IMAGE_TAG.test(from));
  if (wrong >= 0) return { code: 'bad-version', text: `The version of ${known[wrong]!.name} is not one the workflow can read. It has to be a commit.`, app: known[wrong]!.id };
  const targets = known.map((a) => (a.target ? config.targets[a.target] : undefined));
  const byHand = targets.findIndex((t) => !isPin(t) || !goesTo(config, t, env));
  if (byHand >= 0) return { code: 'not-releasable', text: `${known[byHand]!.name} ${whyNot(config, known[byHand]!, 'by-hand', env).text}`, app: known[byHand]!.id };
  const other = known.findIndex((a) => a.target !== known[0]!.target);
  if (other >= 0) return { code: 'several-targets', text: `${known[other]!.name} and ${known[0]!.name} go out with different workflows. Start them apart.`, app: known[other]!.id };
  return null;
}

/** Whether the person could see everything that a start changes. The page offers nothing else; this holds also when it is wrong. */
export function checkSeen({ items, env }: ReleaseRequest, seen: Pick<Snapshot, 'config'> & Facts): Problem | null {
  for (const { app: id, to } of items) {
    const app = seen.config.apps.find((a) => a.id === id)!; // check 3
    const version = fullVersion(seen.releases[id], to) ?? to;
    const unread = unreadTo(seen.config, app, seen, version, env);
    // After a failure a rollback may go: the dialog said that nobody knows what it takes back.
    if (releaseAction(seen.config, app, seen, version, env).why !== 'unread' && (!unread || (unread === 'failed' && verdict(seen.config, app, seen, version, env).action === 'rollback'))) continue;
    return { code: 'unread', text: `The board had not read everything about ${app.name} when you looked. Nothing was started. Wait until it is there, then try again.`, app: id };
  }
  return null;
}

/**
 * Checks 5 to 10, on a read that began after the click. `seen` is what was on the person's screen. A source gives the same
 * object for the same text of the board's file, so any other one is another file.
 */
export function checkFresh({ items, block, env }: ReleaseRequest, seen: Pick<Snapshot, 'config' | 'deployments' | 'unread'> & Facts, fresh: Snapshot): Approved | Problem {
  const { config } = fresh;
  if (!fresh.can.targets.includes('pin')) return { code: 'not-allowed', text: 'The App may not start workflows there. It needs "Actions: write", which an owner can grant in the settings of the App.', app: items[0]!.app, guide: 'permission' };
  if (config !== seen.config) return { code: 'moved', text: 'The file of the board changed since you looked, for example what is released and how. Look at the board again before you release.', app: items[0]!.app };
  const all = items.map((item) => ({ ...item, app: config.apps.find((a) => a.id === item.app)!, here: fresh.apps[item.app]?.[env] }));
  const no = (app: App, code: ProblemCode, text: string): Problem => ({ code, text, app: app.id });
  for (const { app, from, here } of all) {
    if (!here) return no(app, 'moved', fresh.gaps.find((g) => g.app === app.id && g.env === env && g.what === 'version')?.text ?? `The version of ${app.name} cannot be read.`);
    const asked = wanted(here);
    if (asked !== from) return no(app, 'moved', `Git now asks for ${app.name} ${asked === null ? 'nothing' : versionLabel(fresh, app.id, asked)}. Look at the board again before you release.`);
    if (fresh.gaps.some((g) => g.app === app.id && g.env === env && g.unread)) return no(app, 'github-down', `GitHub did not give the results of ${app.name}. Nothing was started. Try again in a minute.`);
  }
  const found: Approved['items'] = [];
  for (const { app, from, to } of all) {
    const version = fullVersion(fresh.releases[app.id], to);
    if (version === null) return no(app, 'unknown-version', `${app.name} ${versionLabel(fresh, app.id, to)} ${whyNot(config, app, 'unknown', env).text}`);
    found.push({ app: app.id, from, to: version, mode: 'deploy' });
  }
  for (const [i, { app }] of all.entries()) {
    const before = releaseAction(config, app, seen, found[i]!.to, env);
    const now = verdict(config, app, fresh, found[i]!.to, env);
    // A result that this read did not get does not undo what the one before it found.
    const { action, why = 'unknown' } = now.unsure && before.why === 'never-ran' ? before : now;
    if (!action) { const { code, text } = whyNot(config, app, why, env); return no(app, code, `${app.name} ${versionLabel(fresh, app.id, found[i]!.to)} ${text}`); }
    if (before.action && before.action !== action) return no(app, 'moved', `What this would do to ${app.name} changed since you looked. Look at the board again before you release.`);
    if (action === 'deploy' && releasedSince(seen, fresh, app.id, found[i]!.to, env)) return no(app, 'moved', `${app.name} ${versionLabel(fresh, app.id, found[i]!.to)} was released and taken back since you looked. Look at the board again before you release.`);
    found[i]!.mode = action;
  }
  if (block !== null && found[0]!.mode !== 'rollback') return no(all[0]!.app, 'bad-request', `Only a rollback can block the version that ${envName(config, env)} leaves.`);
  const target = all[0]!.app.target!;
  for (const [i, { app }] of all.entries()) {
    if (found[i]!.mode === 'rollback') continue; // in an incident nothing may stand in its way (decision 22)
    if (runsUnread(fresh, target)) return no(app, 'busy', `The runs of the workflow cannot be read, so nobody knows whether ${app.name} is deploying. Until then only a rollback can start.`);
    const active = fresh.runs.filter((r) => r.status === 'running' && (r.env === env || r.env === null)); // nobody knows where that one writes
    if (active.some((r) => r.items.some((item) => item.app === app.id && item.state !== 'done' && item.state !== 'failed'))) return no(app, 'busy', `${app.name} is still deploying. Wait until it is done.`);
    if (active.some((r) => r.items.length === 0 && samePlace(config.targets[r.target ?? ''], config.targets[target]))) return no(app, 'busy', 'Somebody started a release a moment ago. Wait until its list is known.');
  }
  return { target, env, items: found };
}

/** What the dashboard says about one app: the newest release it could get, and what stands in the way. */
export function appStatus(config: BoardConfig, app: App, { unread, ...state }: Facts, to = lastEnv(config)): Status {
  const st = statusOf(config, app, state, to);
  const [here, there] = [to, gateEnv(config, app, to)].map((env) => (env ? state.apps[app.id]?.[env] : undefined));
  if (unread?.[app.id]) {
    // The versions of now are enough for these, whatever is read later. One that may have failed is not up to date.
    if (['not-shipped', 'failed', 'pipeline'].includes(st.kind) || !here || (!here.unread && gateEnv(config, app, to) && (!there || wanted(there) === here.version))) return st;
    return { kind: 'unread', guess: st.kind === 'unread' ? 'ready' : st.kind, unread: unread[app.id]! };
  }
  const { waiting, ...rest } = st;
  if (st.kind === 'unread') return { ...(state.unordered?.[app.id] ? rest : st), guess: 'ready', unread: 'failed' };
  // It may have failed there, or the one on the gate may be newer.
  if (['same', 'newest-unknown'].includes(st.kind) && (here?.unread || (state.unordered?.[app.id] && (!there || wanted(there) !== here!.version)))) return { kind: 'unread', guess: st.kind, unread: here?.unread ?? 'failed' };
  const missing = st.waiting ? unreadTo(config, app, state, st.to!, to) : undefined;
  return !missing ? st : { ...st, ...(st.kind === 'ready' ? { kind: 'unread', guess: 'ready' } : {}), unread: missing };
}
function statusOf(config: BoardConfig, app: App, state: Facts, env: EnvId): Status {
  if (!(env in app.versions)) return { kind: 'not-shipped' };
  if (byPipeline(config, app, env)) return { kind: 'pipeline' };
  const here = state.apps[app.id]?.[env];
  const gate = gateEnv(config, app, env);
  const there = gate ? state.apps[app.id]?.[gate] : null;
  const next = there ? wanted(there) : gate ? null : state.releases[app.id]?.[0]?.version;
  if (here?.wanted) return { kind: 'failed', to: here.wanted };
  if (!here || !next) return { kind: 'unknown' };
  const mode = deployMode(state.releases[app.id], here.version, next);
  if (mode === null) return { kind: 'unknown' };
  if (mode !== 'deploy') {
    if (here.sync === 'out') return { kind: 'drift' };
    return { kind: !gate && state.gaps?.some((g) => g.app === app.id && g.what === 'newest') ? 'newest-unknown' : 'same' };
  }
  const { action, why } = verdict(config, app, state, next, env);
  return { kind: action ? 'ready' : why ?? 'unknown', to: next, waiting: releasesBetween(state.releases[app.id] ?? [], here.version, next)?.length, direct: gate === null };
}

/** The versions an app can go back to, newest first. After a failure the first one is what still runs. */
export function earlierVersions(config: BoardConfig, app: App, state: Facts, env = lastEnv(config)): Version[] {
  return (state.releases[app.id] ?? []).map((r) => r.version).filter((v) => releaseAction(config, app, state, v, env).action === 'rollback');
}

/** The version to offer first for a rollback: the newest that surely ran. An unsure one only when there is nothing better. */
export function wayBack(config: BoardConfig, app: App, state: Facts, env = lastEnv(config)): Version | undefined {
  const earlier = earlierVersions(config, app, state, env);
  return earlier.find((v) => !releaseAction(config, app, state, v, env).unsure) ?? earlier[0];
}
/** Of how many of its newest releases a person needs to know what they bring: of those that wait, and with those that a rollback takes back. */
export function neededRows(config: BoardConfig, app: App, state: Facts, env = lastEnv(config)): { waiting: number; back: number } {
  const here = state.apps[app.id]?.[env];
  const at = (version: Version | null | undefined) => (version ? Math.max(0, place(state.releases[app.id], version)) : 0);
  const waiting = Math.max(at(here?.version), at(here?.wanted));
  return { waiting, back: Math.max(waiting, at(wayBack(config, app, state, env))) };
}
/** Whether a later snapshot says the same about an app, and at most more of what was still loading. */
export function sameFacts(a: Snapshot, b: Snapshot, app: AppId): boolean {
  const facts = (s: Snapshot) => JSON.stringify([s.dryRun, s.can, s.unread?.[app], s.unordered?.[app], s.apps[app], s.releases[app]?.map((r) => [r.version, r.tested]), s.deployments.filter((d) => d.app === app).map((d) => [d.id, d.status]), Object.entries(s.blocked).filter(([key]) => key.startsWith(`${app}@`))]);
  /** What was there already stays as it is, so nothing that a person reads changes. */
  const kept = (a.releases[app] ?? []).every((r, i) => r.unread === 'loading' || JSON.stringify(r) === JSON.stringify(b.releases[app]?.[i]));
  return a.config === b.config && facts(a) === facts(b) && kept;
}

/** The release that says most about a waiting version: one with a migration, else the newest that is more than a patch. */
export const headline = <R extends Pick<Release, 'version' | 'numbers'> & { migration?: boolean | null }>(releases: R[]): R | null => releases.find((r) => r.migration) ?? releases.find((r) => (r.numbers?.[0] ?? r.version).endsWith('.0')) ?? releases[0] ?? null;

/** One line of the list to approve. */
export interface PlanItem<R extends Versioned = Versioned> { app: App; from: Version; to: Version; releases: R[] }

/** What the list of chosen versions would do now. A choice that is no longer allowed drops out instead of being deployed. */
export function planList<R extends Versioned>(config: BoardConfig, state: Facts & { releases: Record<AppId, R[]> }, list: Map<AppId, Version>, env = lastEnv(config)): PlanItem<R>[] {
  return [...list].flatMap(([id, to]) => {
    const app = config.apps.find((a) => a.id === id);
    if (!app || releaseAction(config, app, state, to, env).action !== 'deploy') return [];
    const from = wanted(state.apps[id]![env]!)!; // known, or nothing could be deployed
    return [{ app, from, to, releases: releasesBetween(state.releases[id]!, from, to)! }];
  });
}

// ---- the release workflow of an app, which gives a version its number (docs/tasks/22-released-versions.md)
const releaseOf = (state: Pick<Facts, 'releases'>, app: App, version: Version) => state.releases[app.id]?.find((r) => r.version === version);
export const hasRelease = (config: BoardConfig, app: App) => Boolean(config.release && app.release !== null && app.target && isPin(config.targets[app.target]));
/** Whether an environment takes only versions with a number. */
export function needsRelease(config: BoardConfig, app: App, env: EnvId): boolean {
  const at = (id: EnvId) => config.environments.findIndex((e) => e.id === id);
  return hasRelease(config, app) && at(env) >= at(config.release!.before);
}
/** Whether this version gets its number on the way there. Numbers that could not be read are not "none". */
export const releaseFirst = (config: BoardConfig, app: App, state: Pick<Facts, 'releases'>, version: Version, env: EnvId): boolean => needsRelease(config, app, env) && releaseOf(state, app, version)?.numbers?.length === 0;
/** What stands before the first environment that needs a number: the version that would go there next, and whether its release can be started. null: no release for this app. */
export function toRelease(config: BoardConfig, app: App, state: Facts, judge: typeof verdict = releaseAction): { env: EnvId; version: Version | null; may: boolean } | null {
  const env = config.environments.find((e) => e.id in app.versions && needsRelease(config, app, e.id))?.id;
  if (!env) return null;
  const gate = gateEnv(config, app, env);
  const version = (gate ? state.apps[app.id]?.[gate]?.version : state.releases[app.id]?.[0]?.version) ?? null;
  if (version === null || !releaseFirst(config, app, state, version, env)) return { env, version, may: false };
  const { action, why } = judge(config, app, state, version, env);
  return { env, version, may: action === 'deploy' || why === 'current' };
}
/** Checks a release without a deployment: on what was on the screen, and then with `fresh` on a read that began after the click. */
export function checkRelease(id: AppId, version: Version, seen: Snapshot, fresh?: Snapshot): Problem | null {
  const state = fresh ?? seen;
  const { config } = state;
  if (config !== seen.config) return { code: 'moved', text: 'The file of the board changed since you looked. Look at the board again before you release.', app: id };
  const app = config.apps.find((a) => a.id === id);
  if (!app) return { code: 'unknown-app', text: `This board has no app "${id}".`, app: id };
  const name = `${app.name} ${versionLabel(state, id, version)}`;
  if (state.dryRun) return { code: 'not-releasable', text: 'This board is a trial, and a release makes a real tag.', app: id };
  if (!state.can.targets.includes('pin')) return { code: 'not-allowed', text: 'The App may not start workflows there. It needs "Actions: write", which an owner can grant in the settings of the App.', app: id, guide: 'permission' };
  if (state.releasing?.some((r) => r.app === id && r.version === version && r.state === 'running')) return { code: 'busy', text: `The release of ${name} is already running.`, app: id };
  if (releaseOf(state, app, version)?.numbers === null) return { code: 'unread', text: `The numbers of ${app.name} could not be read, so nobody knows whether ${name} has one.`, app: id };
  const next = toRelease(config, app, state, fresh ? verdict : releaseAction);
  return next?.may && next.version === version ? null : { code: 'moved', text: `${name} does not wait for a number any more. Look at the board again.`, app: id };
}
/** Whether two apps are the same code in two places. They have the same tags, so a version has one number in both. */
export const sameCode = (config: BoardConfig, a: App, b: App) => hasRelease(config, a) && hasRelease(config, b) && a.repo.toLowerCase() === b.repo.toLowerCase() && (a.tagPrefix ?? 'v') === (b.tagPrefix ?? 'v');

export type GithubStep =
  | { repo: string; workflow: string; branch: string; several: string; inOrder: boolean; /** Only for a workflow that has to be told. */ environment?: EnvId }
  | { repo: string; /** The release workflow, which gives the version its number. */ release: string; app: AppId; sha: string }
  | { repo: string; tag: string }
  | { repo: string; prefix: string; /** No tag is known for it, so a person has to choose the number. */ commit: string };

/** The same approval done by hand in GitHub: one workflow run per `pin` target, one tag per `tag` app. The board adds nothing to it. */
export function githubSteps(config: BoardConfig, items: (Pick<PlanItem, 'app' | 'to'> & { /** It has no number yet. */ release?: boolean })[], inOrder: boolean, env = lastEnv(config)): GithubStep[] {
  const runs = new Map<string, { repo: string; workflow: string; branch: string; environment?: EnvId; list: string[] }>();
  const releases = items.filter((i, n) => i.release && !items.slice(0, n).some((x) => x.release && x.to === i.to && sameCode(config, x.app, i.app)));
  const tags: GithubStep[] = [];
  for (const { app, to } of items) {
    const target = app.target ? config.targets[app.target] : undefined;
    if (!goesTo(config, target, env)) continue; // its workflow or tag would release somewhere else
    if (target?.type === 'tag') tags.push(COMMIT.test(to) ? { repo: target.repo, prefix: target.prefix, commit: to } : { repo: target.repo, tag: `${target.prefix}${to}` });
    if (target?.type !== 'pin') continue;
    const { repo, workflow, branch = 'main' } = target;
    const run = runs.get(app.target!) ?? { repo, workflow, branch, ...(target.environments ? { environment: env } : {}), list: [] };
    runs.set(app.target!, run);
    run.list.push(`${app.id}@${to}`);
  }
  return [...releases.map(({ app, to }) => ({ repo: app.repo, release: config.release!.workflow, app: app.id, sha: to })), ...[...runs.values()].map(({ list, ...where }) => ({ ...where, several: list.join(', '), inOrder: inOrder && list.length > 1 })), ...tags];
}

/** The items of a list by target, in list order. Only apps of one target can wait for each other. */
export const splitByTarget = <I extends { app: AppId }>(config: BoardConfig, items: I[]): I[][] =>
  [...Map.groupBy(items, (i) => config.apps.find((a) => a.id === i.app)?.target).values()];

/** What a run did not start, to put it back into the list. */
export const returnedItems = (run: Pick<Run, 'items'>): [AppId, Version][] =>
  run.items.flatMap(({ app, to, state }) => (state === 'not-started' && to !== null ? [[app, to]] : []));

/** So long a new run may stay invisible in GitHub. */
export const SHOWS_UP_MS = 120_000;
/** One app of a start whose answer was lost. */
export interface LostStart {
  app: AppId; env: EnvId; to: Version;
  /** All apps of the same call. Their run can name one before the other. */
  call: AppId[];
  /** How many starts of this app are without an answer, when the person allowed another one. */
  starts: number;
  /** The ids of the runs and deployments from before the first of them. */
  known: Set<string>;
  at: number;
  /** GitHub took it and named this run, but never showed it. */
  run?: string;
}
/** Whether a run came after the start and has its app. Where a run names its versions, the source knows whether this page started it. When GitHub named the run, it is that one and no other. */
export const isRunFor = ({ app, env, to, known, run: id }: Pick<LostStart, 'app' | 'env' | 'to' | 'known' | 'run'>, run: Run) => !known.has(run.id) && !run.missing && (id === undefined ? run.env === env : id === run.id) && run.items.some((i) => i.app === app && (i.to === null || (i.to === to && run.startedBy === 'board')));
/** What a read says about a start without an answer. `held`: it settles nothing, so the app must not be sent again by itself. */
export function fateOf({ config, readAt, runs, deployments, gaps }: Pick<Snapshot, 'config' | 'readAt' | 'runs' | 'deployments' | 'gaps'>, start: LostStart): 'held' | 'ran' | 'none' {
  // A run that ended may be gone from the list, but its deployment is in Git. One start can show up as both.
  const seen = Math.max(runs.filter((r) => isRunFor(start, r)).length, deployments.filter((d) => d.app === start.app && d.env === start.env && d.to === start.to && !start.known.has(d.id)).length);
  if (seen >= start.starts) return 'ran';
  if (!(Date.parse(readAt) >= start.at + SHOWS_UP_MS) || runsUnread({ config, gaps }, config.apps.find((a) => a.id === start.app)?.target)) return 'held';
  // Of a run without an environment nobody can tell that it was another start, also when it is over.
  const mayStillBeIt = (r: Run) => !start.known.has(r.id) && (r.env === null || (r.env === start.env && (r.status === 'running' || r.status === 'unknown'))) && (r.items.length === 0 || r.items.some((i) => start.call.includes(i.app)));
  return runs.some(mayStillBeIt) ? 'held' : seen ? 'ran' : 'none';
}

const short = (version: Version) => (COMMIT.test(version) ? version.slice(0, 7) : version);
/** What people read for a version: its label, else the short form of a commit, else the version itself. */
export const versionLabel = (snapshot: { releases: Record<AppId, Pick<Release, 'version' | 'label'>[]> }, app: AppId, version: Version): string =>
  snapshot.releases[app]?.find((r) => r.version === version)?.label ?? short(version);

/** Moves one app in the list to just before another one, or to the end when `before` is null. */
export function moveBefore(list: Map<AppId, Version>, id: AppId, before: AppId | null): Map<AppId, Version> {
  if (!list.has(id) || id === before) return list;
  const rows = [...list].filter(([x]) => x !== id);
  const at = rows.findIndex(([x]) => x === before);
  rows.splice(at < 0 ? rows.length : at, 0, [id, list.get(id)!]);
  return new Map(rows);
}
