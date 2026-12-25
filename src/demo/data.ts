// Invented data. "Harbor Shop" does not exist; the names, versions and people are made up.
import type { App, AppId, BoardConfig, Deployment, EnvId, Place, Version, VersionFile } from '../contract.ts';

/** The demo counts time in minutes before now, so its story never gets old. */
type Aged<T> = Omit<T, 'at'> & { ago: number };
/** `number`: what its release calls it, and missing for an app without numbers. It has it only when it is `released`. */
export interface DemoRelease { version: Version; sha: string; ago: number; by: string; title: string; migration?: boolean; number?: string; released?: boolean }
export type DemoPlace = Aged<Place>;
export type DemoDeployment = Aged<Omit<Deployment, 'id' | 'url'>> & { id: number };
export interface DemoState {
  releases: Record<AppId, DemoRelease[]>;
  apps: Record<AppId, Record<EnvId, DemoPlace>>;
  deployments: DemoDeployment[];
  blocked: Record<string, string>;
}

const HOUR = 60;
const DAY = 24 * HOUR;
const infra = (env: string, app: string): VersionFile => ({ repo: 'harbor-shop/infra', file: `k8s/${env}/${app}/kustomization.yaml`, image: `ghcr.io/harbor-shop/${app}` });
const all = (app: string) => Object.fromEntries(['dev', 'test', 'stage', 'prod'].map((env) => [env, infra(env, app)]));
const service = (id: string, name: string, more?: Partial<App>): App => ({ id, name, group: 'Services', repo: 'harbor-shop/shop', paths: [`services/${id}`, 'libs'], tagPrefix: `${id}-v`, target: 'cluster', versions: all(id), ...more });

export const config: BoardConfig = {
  version: 1,
  title: 'Harbor Shop',
  environments: [{ id: 'dev', name: 'Dev' }, { id: 'test', name: 'Test' }, { id: 'stage', name: 'Stage' }, { id: 'prod', name: 'Production' }],
  targets: {
    cluster: { type: 'pin', repo: 'harbor-shop/infra', workflow: 'promote.yml', environments: ['test', 'stage', 'prod'] },
    website: { type: 'tag', repo: 'harbor-shop/website', prefix: 'v' },
  },
  release: { workflow: 'release.yml', before: 'stage' },
  apps: [
    service('catalog', 'Catalog'),
    service('checkout', 'Checkout'),
    service('inventory', 'Inventory'),
    service('payments', 'Payments'),
    service('search', 'Search'),
    service('reports', 'Reports', { gate: 'none', versions: { prod: infra('prod', 'reports') } }),
    { id: 'storefront', name: 'Storefront', group: 'Websites', repo: 'harbor-shop/shop', paths: ['web/storefront'], tagPrefix: 'storefront-v', target: 'cluster', versions: all('storefront') },
    // The same code in a second place, which is released apart.
    { id: 'outlet', name: 'Outlet', group: 'Websites', repo: 'harbor-shop/shop', paths: ['web/storefront'], tagPrefix: 'storefront-v', target: 'cluster', versions: Object.fromEntries(Object.entries(all('outlet')).map(([env, file]) => [env, { ...file, image: 'ghcr.io/harbor-shop/storefront' }])) },
    { id: 'website', name: 'Website', group: 'Websites', repo: 'harbor-shop/website', target: 'website', versions: { stage: { repo: 'harbor-shop/website', file: 'k8s/stage/kustomization.yaml', image: 'website' }, prod: { repo: 'harbor-shop/website', file: 'k8s/prod/kustomization.yaml', image: 'website' } } },
    // Without a release: its commit goes to Production.
    { id: 'event-bus', name: 'Event bus', group: 'Platform', repo: 'harbor-shop/infra', target: 'cluster', release: null, versions: all('event-bus') },
    { id: 'playground', name: 'Playground', group: 'Platform', repo: 'harbor-shop/playground', versions: { dev: infra('dev', 'playground') } },
  ],
};

const at = (version: string, ago: number, health: Place['health'] = 'healthy'): DemoPlace => ({ version, ago, health });
/** `ago` is when the release reached the first environment (or was built, for an app that has only production). */
const release = (version: string, sha: string, ago: number, by: string, title: string, more?: { migration: boolean }): DemoRelease => ({ version, sha, ago, by, title, ...more });
const base = (version: string) => release(version, '9f31c2e', 2 * HOUR, 'Renovate', 'Update the base image (security fixes)');
const deployed = (id: number, app: string, from: string, to: string, ago: number, by: string, status: Deployment['status'] = 'done'): DemoDeployment => ({ id, app, env: 'prod', from, to, ago, by, status, mode: 'deploy' });
const migration = { migration: true };

// Newest first, and named by the number that each has or would get. At the end the commit becomes the key.
const releases: DemoState['releases'] = {
  catalog: [release('1.15.0', '4c1e8b7', 50, 'Oskar', 'Sort products by rating'),
    base('1.14.1'),
    release('1.14.0', '2a77e10', 2 * DAY, 'Oskar', 'Cache category pages for 5 minutes'),
    release('1.13.0', '71b0d4a', 4 * DAY, 'Ida', 'Show delivery time on product cards'),
    release('1.12.0', 'c08e5f7', 10 * DAY, 'Lena', 'Stock level per warehouse', migration),
    release('1.11.0', '3be19c4', 14 * DAY, 'Ida', 'Filter products by colour'),
    release('1.10.0', '6d0f7aa', 20 * DAY, 'Lena', 'Prices with and without tax')],
  checkout: [release('2.9.0', 'e61a0c4', 90, 'Tom', 'Split an order into two deliveries', migration),
    base('2.8.1'),
    release('2.8.0', 'f3c61d9', 1 * DAY, 'Tom', 'Refund button on the order page'),
    release('2.7.0', 'd15b3c8', 2 * DAY, 'Tom', 'Refunds by order line', migration),
    release('2.6.1', 'a41d7f3', 4 * DAY, 'Ida', 'Keep the basket after signing in'),
    release('2.6.0', 'c08e5f7', 10 * DAY, 'Lena', 'Stock level per warehouse'),
    release('2.5.0', '17ac9d2', 11 * DAY, 'Tom', 'Pay by bank transfer', migration),
    release('2.4.0', '6d0f7aa', 20 * DAY, 'Lena', 'Prices with and without tax')],
  inventory: [release('3.4.0', '4c1e8b7', 50, 'Oskar', 'Count returned items'),
    release('3.3.0', '71b0d4a', 4 * DAY, 'Ida', 'Delivery time by warehouse'),
    release('3.2.0', 'c08e5f7', 10 * DAY, 'Lena', 'Stock level per warehouse', migration),
    release('3.1.0', '6d0f7aa', 20 * DAY, 'Lena', 'Prices with and without tax')],
  payments: [base('5.1.1'),
    release('5.1.0', '0b9e6f2', 1 * DAY, 'Tom', 'Retry card payments after a timeout'),
    release('5.0.1', '71b0d4a', 4 * DAY, 'Ida', 'Clearer message when a card is refused'),
    release('5.0.0', '17ac9d2', 11 * DAY, 'Tom', 'Pay by bank transfer', migration),
    release('4.9.0', '6d0f7aa', 20 * DAY, 'Lena', 'Prices with and without tax')],
  search: [release('1.7.0', '4c1e8b7', 50, 'Oskar', 'Sort results by rating'),
    release('1.6.0', '71b0d4a', 4 * DAY, 'Ida', 'Show delivery time in results'),
    release('1.5.0', '5be20c9', 6 * DAY, 'Oskar', 'Find products by part number'),
    release('1.4.0', '3be19c4', 14 * DAY, 'Ida', 'Filter products by colour'),
    release('1.3.0', '6d0f7aa', 20 * DAY, 'Lena', 'Prices with and without tax')],
  reports: [base('0.8.1'),
    release('0.8.0', '88f0a5d', 2 * DAY, 'Oskar', 'Export reports to CSV'),
    release('0.7.0', 'e4470bd', 12 * DAY, 'Oskar', 'Weekly sales by region'),
    release('0.6.0', '6d0f7aa', 20 * DAY, 'Lena', 'Prices with and without tax')],
  storefront: [release('6.4.0', 'e61a0c4', 90, 'Tom', 'Choose a delivery for each item'),
    base('6.3.1'),
    release('6.3.0', 'f3c61d9', 1 * DAY, 'Tom', 'Refund button on the order page'),
    release('6.2.0', '71b0d4a', 4 * DAY, 'Ida', 'Show delivery time on product cards'),
    release('6.1.0', 'a41d7f3', 5 * DAY, 'Ida', 'Keep the basket after signing in'),
    release('6.0.0', '3be19c4', 14 * DAY, 'Ida', 'Filter products by colour')],
  get outlet() { return this.storefront!; },
  website: [release('2.8.0', '5d2a914', 1 * DAY, 'Lena', 'New page about returns'),
    release('2.7.0', '91c7be3', 9 * DAY, 'Ida', 'New photographs on the home page'),
    release('2.6.5', 'c3370fe', 10 * DAY, 'Lena', 'Opening hours for the holidays'),
    release('2.6.4', '4fe2a08', 24 * DAY, 'Lena', 'Contact form')],
  'event-bus': [release('4.2.0', 'e09d13b', 1 * DAY, 'Tom', 'Add topic order-refunds'),
    release('4.1.0', 'b7e41d0', 6 * DAY, 'Tom', 'Keep events for 14 days'),
    release('4.0.2', '20c8f95', 25 * DAY, 'Tom', 'Three brokers instead of one')],
  playground: [release('0.3.0', 'b6c0a13', 40, 'Oskar', 'Try a new checkout layout')],
};
// What runs where.
const apps: DemoState['apps'] = {
  catalog: { dev: at('1.15.0', 50), test: at('1.14.1', 2 * HOUR), stage: at('1.14.1', 2 * HOUR), prod: at('1.13.0', 3 * DAY) },
  checkout: { dev: at('2.9.0', 90), test: at('2.9.0', 90), stage: at('2.8.1', 2 * HOUR), prod: at('2.6.0', 9 * DAY) },
  inventory: { dev: at('3.4.0', 50), test: at('3.3.0', 4 * DAY), stage: at('3.3.0', 4 * DAY), prod: { ...at('3.3.0', 2 * DAY), sync: 'out' } },
  payments: { dev: at('5.1.1', 2 * HOUR), test: at('5.1.1', 2 * HOUR), stage: at('5.1.1', 2 * HOUR, 'degraded'), prod: at('5.0.1', 2 * DAY) },
  search: { dev: at('1.7.0', 50, 'degraded'), test: at('1.6.0', 4 * DAY), stage: at('1.6.0', 4 * DAY), prod: at('1.6.0', 3 * DAY) },
  reports: { prod: at('0.7.0', 11 * DAY) },
  storefront: { dev: at('6.4.0', 90), test: at('6.4.0', 90), stage: at('6.3.1', 2 * HOUR), prod: at('6.2.0', 3 * DAY) },
  outlet: { dev: at('6.4.0', 90), test: at('6.4.0', 90), stage: at('6.3.1', 2 * HOUR), prod: at('6.1.0', 4 * DAY) },
  website: { stage: at('2.8.0', 1 * DAY), prod: at('2.7.0', 8 * DAY) },
  'event-bus': { dev: at('4.2.0', 1 * DAY), test: at('4.2.0', 1 * DAY), stage: at('4.2.0', 1 * DAY), prod: at('4.1.0', 5 * DAY) },
  playground: { dev: at('0.3.0', 40) },
};
/** On Test and Stage every release was approved soon after it was built, up to the one that is there now. The pipeline deploys an app to its first environment. */
const approved = ['test', 'stage'].flatMap((env, e) => config.apps.filter((a) => a.versions[env] && Object.keys(a.versions)[0] !== env).flatMap(({ id }, a) => {
  const mine = releases[id]!.slice(releases[id]!.findIndex((r) => r.version === apps[id]![env]!.version));
  return mine.map(({ version, ago, by }, i): DemoDeployment => ({ ...deployed(100 * (e + 1) + 10 * a + i, id, '', version, ago, by === 'Renovate' ? 'Ida' : by), env, from: mine[i + 1]?.version ?? null }));
}));

/** Newest first. One line per app: nobody ships "everything". */
const deployments = [
  ...approved,
  deployed(21, 'payments', '5.0.0', '5.0.1', 2 * DAY, 'Lena'),
  deployed(20, 'inventory', '3.2.0', '3.3.0', 2 * DAY, 'Ida'),
  deployed(22, 'outlet', '6.0.0', '6.1.0', 4 * DAY, 'Ida'),
  deployed(19, 'storefront', '6.0.0', '6.2.0', 3 * DAY, 'Lena'),
  deployed(18, 'search', '1.4.0', '1.6.0', 3 * DAY, 'Oskar'),
  deployed(17, 'catalog', '1.12.0', '1.13.0', 3 * DAY, 'Lena'),
  deployed(16, 'search', '1.4.0', '1.5.0', 5 * DAY, 'Tom', 'failed'),
  deployed(15, 'event-bus', '4.0.2', '4.1.0', 5 * DAY, 'Tom'),
  deployed(14, 'website', '2.6.4', '2.7.0', 8 * DAY, 'Ida'),
  deployed(13, 'inventory', '3.1.0', '3.2.0', 8 * DAY, 'Tom'),
  deployed(12, 'checkout', '2.4.0', '2.6.0', 9 * DAY, 'Tom'),
  deployed(11, 'catalog', '1.11.0', '1.12.0', 9 * DAY, 'Tom'),
  deployed(10, 'payments', '4.9.0', '5.0.0', 10 * DAY, 'Tom'),
  deployed(9, 'reports', '0.6.0', '0.7.0', 11 * DAY, 'Oskar'),
  deployed(8, 'search', '1.3.0', '1.4.0', 13 * DAY, 'Ida'),
  deployed(7, 'catalog', '1.10.0', '1.11.0', 13 * DAY, 'Lena'),
].sort((a, b) => a.ago - b.ago);

// ---- with numbers: the key of a version is its commit, and only what went to Stage or Production has a number
const numbered = (app: AppId) => config.apps.find((a) => a.id === app)!.target === 'cluster';
const keyOf = <V extends Version | null | undefined>(app: AppId, name: V) => (name && numbered(app) ? releases[app]!.find((r) => r.version === name)!.sha : name) as V;
const released = (app: AppId, name: Version) => deployments.some((d) => d.app === app && (d.env === 'stage' || d.env === 'prod') && (d.to === name || d.from === name));
const each = <A, B>(of: Record<AppId, A>, change: (value: A, app: AppId) => B) => Object.fromEntries(Object.entries(of).map(([app, value]) => [app, change(value, app)]));

export const state: DemoState = {
  releases: each(releases, (list, app) => list.map((r) => (numbered(app) ? { ...r, version: r.sha, ...(config.release && config.apps.find((a) => a.id === app)!.release !== null ? { number: r.version, released: released(app, r.version) } : {}) } : r))),
  apps: each(apps, (places, app) => each(places, (place) => ({ ...place, version: keyOf(app, place.version) }))),
  deployments: deployments.map((d) => ({ ...d, from: keyOf(d.app, d.from), to: keyOf(d.app, d.to) })),
  // Releases that must not go out, by "app@version".
  blocked: {},
};
