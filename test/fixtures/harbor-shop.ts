// Harbor Shop does not exist. Its repositories are played by test/fake-github.ts, so a test can change them.
import type { App, BoardConfig, Target, VersionFile } from '../../src/contract.ts';
import { FakeGitHub } from '../fake-github.ts';

export const INFRA = 'harbor-shop/infra';
export const SHOP = 'harbor-shop/shop';
export const image = (app: string) => `ghcr.io/harbor-shop/${app}`;
export const file = (env: string, app: string) => `k8s/${env}/${app}/kustomization.yaml`;
/** The file as Kustomize writes it, with the tag of each app. */
export const kustomization = (tags: Record<string, string>, more = '') =>
  `apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\n${more}images:\n${Object.entries(tags).map(([app, tag]) => `- name: ${image(app)}\n  newTag: ${tag}\n`).join('')}`;

export const versions = (app: string, more?: Partial<VersionFile>): App['versions'] =>
  Object.fromEntries(['test', 'prod'].map((env) => [env, { repo: INFRA, file: file(env, app), image: image(app), ...more }]));
export const service = (id: string, more?: Partial<App>): App =>
  ({ id, name: id[0]!.toUpperCase() + id.slice(1), repo: SHOP, paths: [`services/${id}`, 'libs'], migrations: [`services/${id}/db`], target: 'cluster', versions: versions(id), ...more });
export const board = (apps: App[], cluster?: Partial<Extract<Target, { type: 'pin' }>>): BoardConfig => ({
  version: 1, title: 'Harbor Shop', environments: [{ id: 'test', name: 'Test' }, { id: 'prod', name: 'Production' }],
  targets: { cluster: { type: 'pin', repo: INFRA, workflow: 'promote.yml', blocked: 'k8s/blocked.yaml', ...cluster } }, apps,
});

/** One app, Checkout, with nothing released yet. */
export function checkoutOnly(more?: Partial<App>) {
  const github = new FakeGitHub();
  const [infra, shop] = [github.repo(INFRA), github.repo(SHOP)];
  infra.commit({ files: { 'k8s/blocked.yaml': 'blocked: []\n' }, at: '2026-12-01T00:00:00Z' });
  shop.commit({ message: 'Start', files: { 'services/checkout/db/1.sql': '', 'libs/a.ts': '' }, at: '2026-11-01T00:00:00Z' });
  return {
    github, infra, shop, config: board([service('checkout', more)]),
    /** A commit in the code that touches Checkout. */
    build: (message = 'Work', path = 'services/checkout/a.ts') => shop.commit({ message, files: { [path]: String(shop.commits.size) } }),
    /** Writes a version into Git. 40 hex characters get the prefix of an image tag. */
    set: (env: string, version: string, commit = {}) => infra.commit({ files: { [file(env, 'checkout')]: kustomization({ checkout: /^[0-9a-f]{40}$/.test(version) ? `sha-${version}` : version }) }, ...commit }),
    result: (oid: string, env: string, state: string, at?: string) => infra.status(oid, `argocd/${env}/checkout`, state, at),
  };
}

/**
 * The whole shop on the branch `trial` of its infrastructure repository. `main` has other versions, results and blocks,
 * and none of them may show up on the board.
 */
export function harborShop() {
  const github = new FakeGitHub();
  const [infra, shop] = [github.repo(INFRA), github.repo(SHOP)];
  const shared = 'k8s/test/kustomization.yaml'; // catalog and checkout share a file on test
  const one = shop.commit({ message: 'Start the shop', by: 'Lena', files: { 'libs/a.ts': '1', 'services/catalog/a.ts': '1', 'services/checkout/db/1.sql': '1' } });
  const two = shop.commit({ message: 'Refunds by order line\n\nWith a new table.', by: 'Tom', files: { 'services/checkout/db/2.sql': '2' } });
  const three = shop.commit({ message: 'Show delivery time', by: 'Ida', files: { 'services/catalog/a.ts': '3' } });
  const gone = '1111111111111111111111111111111111111111';
  const [sha1, sha2, sha3] = [one, two, three].map((oid) => `sha-${oid}`) as [string, string, string];

  const start = infra.commit({ files: {
    [shared]: kustomization({ catalog: sha1, checkout: sha1 }), [file('prod', 'catalog')]: kustomization({ catalog: sha1 }), [file('prod', 'checkout')]: kustomization({ checkout: sha1 }),
    [file('test', 'mailer')]: kustomization({ mailer: '0.4.0' }), [file('prod', 'mailer')]: kustomization({ mailer: '1.10' }),
    [file('prod', 'reports')]: kustomization({ reports: `sha-${gone}` }),
    'k8s/blocked.yaml': `blocked:\n- app: checkout\n  version: sha-${two.slice(0, 7)}\n  reason: 'Refunds are paid\n    twice'\n  by: tom\n`,
  } });
  for (const app of ['catalog', 'checkout']) for (const env of ['test', 'prod']) infra.status(start, `argocd/${env}/${app}`, 'SUCCESS');
  infra.branches.trial = start;

  // What happens on main stays on main.
  const other = infra.commit({ message: 'Only on main', files: {
    [shared]: kustomization({ catalog: '9.9.9', checkout: '9.9.9' }), [file('prod', 'catalog')]: kustomization({ catalog: '9.9.9' }),
    'k8s/blocked.yaml': `blocked:\n- {app: checkout, version: ${one.slice(0, 7)}, reason: Only on main, by: ida}\n`,
  } });
  for (const env of ['test', 'prod']) infra.status(other, `argocd/${env}/catalog`, 'FAILURE');

  const checkoutUp = infra.commit({ branch: 'trial', files: { [shared]: kustomization({ catalog: sha1, checkout: sha2 }) } });
  infra.status(checkoutUp, 'argocd/test/checkout', 'SUCCESS');
  const catalogUp = infra.commit({ branch: 'trial', files: { [shared]: kustomization({ catalog: sha3, checkout: sha2 }) } });
  infra.status(catalogUp, 'argocd/test/catalog', 'PENDING');
  const touched = infra.commit({ branch: 'trial', message: 'Add a label', files: { [shared]: kustomization({ catalog: sha3, checkout: sha2 }, 'namePrefix: a-\n') } });
  infra.status(touched, 'argocd/test/catalog', 'SUCCESS');
  const shipped = infra.commit({ branch: 'trial', message: 'Release checkout\n\nReleased-by: nobody\nReleased-by: oskar', by: 'releaseship[bot]', files: { [file('prod', 'checkout')]: kustomization({ checkout: sha2 }) } });
  infra.status(shipped, 'argocd/prod/checkout', 'FAILURE');

  const on = (branch: string, app: string, test: string): App['versions'] => ({ ...versions(app, { branch }), test: { repo: INFRA, file: test, image: image(app), branch } });
  const apps = [
    service('catalog', { versions: on('trial', 'catalog', shared), migrations: undefined }),
    service('checkout', { versions: on('trial', 'checkout', shared) }),
    service('mailer', { versions: versions('mailer', { branch: 'trial' }), paths: undefined, migrations: undefined }), // its tags are only labels
    service('reports', { gate: 'none', versions: { prod: versions('reports', { branch: 'trial' }).prod! } }), // its commit does not exist
    service('search', { versions: versions('search', { branch: 'trial' }) }), // no such files
    service('payments', { target: null, versions: versions('payments', { branch: 'gone' }) }), // no such branch
    service('website', { target: null, versions: versions('website', { repo: 'harbor-shop/secret' }) }), // no access
  ];
  const config = board(apps, { branch: 'trial' });
  github.serve(config);
  return { github, infra, shop, config, commits: { one, two, three, gone, start, checkoutUp, catalogUp, shipped } };
}

/** Three apps that all wait: test runs `next` and is healthy, production runs `now`, and ran `before` earlier. */
export function readyShop() {
  const github = new FakeGitHub();
  const [infra, shop] = [github.repo(INFRA), github.repo(SHOP)];
  const ids = ['catalog', 'checkout', 'mailer'];
  const [before, now, next] = ['Before', 'Now', 'Next'].map((message) => shop.commit({ message, files: Object.fromEntries(ids.map((id) => [`services/${id}/a.ts`, message])) })) as [string, string, string];
  infra.commit({ files: { 'k8s/blocked.yaml': 'blocked: []\n' } });
  /** Writes a version of some apps into one environment, with its result. */
  const set = (env: string, version: string, some = ids, state = 'SUCCESS') => {
    const oid = infra.commit({ files: Object.fromEntries(some.map((id) => [file(env, id), kustomization({ [id]: /^[0-9a-f]{40}$/.test(version) ? `sha-${version}` : version })])) });
    for (const id of some) infra.status(oid, `argocd/${env}/${id}`, state);
    return oid;
  };
  for (const version of [before, now]) for (const env of ['test', 'prod']) set(env, version);
  set('test', next);
  const config = board(ids.map((id) => service(id)));
  github.serve(config);
  return { github, infra, shop, config, set, commits: { before, now, next } };
}

/** Dev, Test, Stage and Production, and a workflow that releases to the last three. The newest version is healthy on Dev, and each environment after it is one version behind. */
export function longShop() {
  const github = new FakeGitHub();
  const [infra, shop] = [github.repo(INFRA), github.repo(SHOP)];
  const ids = ['catalog', 'checkout'];
  const ENVS = ['dev', 'test', 'stage', 'prod'];
  const all = ['Zero', 'One', 'Two', 'Three', 'Four'].map((message) => shop.commit({ message, files: { ...(message === 'Zero' ? { 'libs/a.ts': '', 'services/catalog/db/1.sql': '', 'services/checkout/db/1.sql': '' } : {}), ...Object.fromEntries(ids.map((id) => [`services/${id}/a.ts`, message])) } })) as [string, string, string, string, string];
  infra.commit({ files: { 'k8s/blocked.yaml': 'blocked: []\n' } });
  /** Writes a version of some apps into some environments, with its result. */
  const set = (envs: string[], version: string, some = ids, state = 'SUCCESS') => {
    const oid = infra.commit({ files: Object.fromEntries(envs.flatMap((env) => some.map((id) => [file(env, id), kustomization({ [id]: `sha-${version}` })]))) });
    for (const env of envs) for (const id of some) infra.status(oid, `argocd/${env}/${id}`, state);
    return oid;
  };
  for (const [i, version] of all.entries()) for (const env of ENVS.slice(0, 5 - i)) set([env], version);
  const everywhere = (id: string): App['versions'] => Object.fromEntries(ENVS.map((env) => [env, { repo: INFRA, file: file(env, id), image: image(id) }]));
  const config: BoardConfig = { ...board(ids.map((id) => service(id, { versions: everywhere(id) })), { environments: ['test', 'stage', 'prod'] }), environments: [['dev', 'Dev'], ['test', 'Test'], ['stage', 'Stage'], ['prod', 'Production']].map(([id, name]) => ({ id: id!, name: name! })) };
  github.serve(config);
  return { github, infra, shop, config, set, versions: all };
}
