// Invented data. "Harbor Shop" does not exist; the names, versions and people are made up.
import file from '../../examples/harbor-shop/.github/releaseship.json' with { type: 'json' };
import type { AppId, BoardConfig, Deployment, EnvId, Place, Version } from '../contract.ts';

/** The demo counts time in minutes before now, so its story never gets old. */
type Aged<T> = Omit<T, 'at'> & { ago: number };
/** `number`: what its release calls it, and missing for an app without numbers. It has it only when it is `released`. */
export interface DemoRelease { version: Version; sha: string; ago: number; by: string; title: string; migration?: boolean; configuration?: boolean; number?: string; released?: boolean }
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
const example = file as BoardConfig;
/** The file of the example, and one thing that a real board cannot do yet: a target by tag, in the repository of the website. */
export const config: BoardConfig = {
  ...example,
  targets: { ...example.targets, website: { type: 'tag', repo: 'harbor-shop/website', prefix: 'v' } },
  apps: example.apps.map((a) => (a.id === 'website' ? { ...a, target: 'website' } : a)),
};

const at = (version: string, ago: number, health: Place['health'] = 'healthy'): DemoPlace => ({ version, ago, health });
/** `ago` is when the release reached the first environment (or was built, for an app that has only production). */
const release = (version: string, sha: string, ago: number, by: string, title: string, more?: Pick<DemoRelease, 'migration' | 'configuration'>): DemoRelease => ({ version, sha, ago, by, title, ...more });
const base = (version: string) => release(version, '9f31c2e', 2 * HOUR, 'Renovate', 'Update the base image (security fixes)');
const deployed = (id: number, app: string, from: string, to: string, ago: number, by: string, status: Deployment['status'] = 'done'): DemoDeployment => ({ id, app, env: 'prod', from, to, ago, by, status, mode: 'deploy' });
const migration = { migration: true };
const configuration = { configuration: true };

// Newest first, and named by the number that each has or would get. At the end the commit becomes the key.
const releases: DemoState['releases'] = {
  catalog: [base('1.14.1'),
    release('1.14.0', '2a77e10', 2 * DAY, 'Oskar', 'Cache category pages for 5 minutes'),
    release('1.13.0', '71b0d4a', 4 * DAY, 'Ida', 'Show delivery time on product cards'),
    release('1.12.0', 'c08e5f7', 10 * DAY, 'Lena', 'Stock level per warehouse', migration),
    release('1.11.0', '3be19c4', 14 * DAY, 'Ida', 'Filter products by colour'),
    release('1.10.0', '6d0f7aa', 20 * DAY, 'Lena', 'Prices with and without tax')],
  checkout: [release('2.9.0', 'e61a0c4', 90, 'Tom', 'Announce each refund on order-refunds'),
    base('2.8.1'),
    release('2.8.0', 'f3c61d9', 1 * DAY, 'Tom', 'Refund button on the order page'),
    release('2.7.0', 'd15b3c8', 2 * DAY, 'Tom', 'Refunds by order line', migration),
    release('2.6.1', 'a41d7f3', 4 * DAY, 'Ida', 'Keep the basket after signing in'),
    release('2.6.0', 'c08e5f7', 10 * DAY, 'Lena', 'Stock level per warehouse'),
    release('2.5.0', '17ac9d2', 11 * DAY, 'Tom', 'Pay by bank transfer', migration),
    release('2.4.0', '6d0f7aa', 20 * DAY, 'Lena', 'Prices with and without tax')],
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
    release('0.6.0', '6d0f7aa', 20 * DAY, 'Lena', 'Prices with and without tax'),
    release('0.5.0', '9ad3c06', 30 * DAY, 'Oskar', 'Sales by hour')],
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
  kafka: [release('4.2.0', 'e09d13b', 1 * DAY, 'Tom', 'Add topic order-refunds'),
    release('4.1.0', 'b7e41d0', 6 * DAY, 'Tom', 'Keep events for 14 days'),
    release('4.0.2', '20c8f95', 25 * DAY, 'Tom', 'Three brokers instead of one'),
    release('4.0.1', '8a6f3d0', 30 * DAY, 'Lena', 'Add topic order-paid')],
  postgres: [release('1.5.0', '7d20b6e', 1 * DAY, 'Tom', 'Table for refunds', migration),
    release('1.4.0', 'b02f9a1', 8 * DAY, 'Lena', 'Index for orders by customer', migration),
    release('1.3.0', '55c1e7d', 15 * DAY, 'Lena', 'Column for the tax rate', migration),
    release('1.2.0', 'd6e8f04', 25 * DAY, 'Tom', 'Close idle connections')],
  proxy: [release('3.2.0', 'b41c7e2', 3 * HOUR, 'Oskar', 'Send /pay to payments-v2', configuration),
    release('3.1.0', 'e93a5b8', 5 * DAY, 'Ida', 'Longer timeout for uploads', configuration),
    release('3.0.0', '4be7d19', 25 * DAY, 'Tom', 'Compress every answer'),
    release('2.9.0', 'f17d4c2', 30 * DAY, 'Ida', 'Redirect the old address of the shop', configuration)],
  playground: [release('0.3.0', 'b6c0a13', 40, 'Oskar', 'Try a new checkout layout'),
    release('0.2.1', 'a90e5f7', 2 * DAY, 'Oskar', 'Larger pictures'),
    release('0.2.0', '3c8d2b1', 7 * DAY, 'Ida', 'Try a menu without icons'),
    release('0.1.0', '1f64e9c', 12 * DAY, 'Oskar', 'A place to try things')],
};
// What runs where.
const apps: DemoState['apps'] = {
  catalog: { dev: at('1.14.1', 2 * HOUR), test: at('1.14.1', 2 * HOUR), stage: at('1.14.1', 2 * HOUR), prod: { ...at('1.14.1', 100), sync: 'out' } },
  checkout: { dev: at('2.9.0', 90), test: at('2.8.1', 2 * HOUR), stage: at('2.8.1', 2 * HOUR), prod: at('2.6.0', 9 * DAY) },
  payments: { dev: at('5.1.1', 2 * HOUR), test: at('5.1.1', 2 * HOUR), stage: at('5.1.1', 2 * HOUR), prod: at('5.0.1', 2 * DAY) },
  search: { dev: at('1.7.0', 50, 'degraded'), test: at('1.6.0', 4 * DAY), stage: at('1.6.0', 4 * DAY), prod: at('1.6.0', 3 * DAY) },
  reports: { prod: at('0.7.0', 11 * DAY) },
  storefront: { dev: at('6.4.0', 90), test: at('6.4.0', 90), stage: at('6.3.1', 2 * HOUR), prod: at('6.2.0', 3 * DAY) },
  outlet: { dev: at('6.4.0', 90), test: at('6.4.0', 90), stage: at('6.3.1', 2 * HOUR), prod: at('6.1.0', 4 * DAY) },
  website: { stage: at('2.8.0', 1 * DAY), prod: at('2.7.0', 8 * DAY) },
  kafka: { dev: at('4.2.0', 1 * DAY), test: at('4.1.0', 6 * DAY), stage: at('4.1.0', 6 * DAY), prod: at('4.1.0', 5 * DAY) },
  postgres: { dev: at('1.5.0', 1 * DAY), test: at('1.5.0', 1 * DAY), stage: at('1.5.0', 1 * DAY), prod: at('1.4.0', 7 * DAY) },
  proxy: { dev: at('3.2.0', 3 * HOUR), test: at('3.2.0', 3 * HOUR), stage: at('3.1.0', 5 * DAY), prod: at('3.1.0', 4 * DAY) },
  playground: { dev: at('0.3.0', 40) },
};
/** On Test and Stage every release was approved soon after it was built, up to the one that is there now. The pipeline deploys an app to its first environment. */
const approved = ['test', 'stage'].flatMap((env, e) => config.apps.filter((a) => a.versions[env] && Object.keys(a.versions)[0] !== env).flatMap(({ id }, a) => {
  const mine = releases[id]!.slice(releases[id]!.findIndex((r) => r.version === apps[id]![env]!.version));
  return mine.map(({ version, ago, by }, i): DemoDeployment => ({ ...deployed(2000 * (e + 1) + 10 * a + i, id, '', version, ago, by === 'Renovate' ? 'Ida' : by), env, from: mine[i + 1]?.version ?? null }));
}));

/** Newest first. One line per app: nobody ships "everything". */
const deployments = [
  ...approved,
  deployed(20, 'catalog', '1.13.0', '1.14.1', 100, 'Lena'),
  deployed(21, 'payments', '5.0.0', '5.0.1', 2 * DAY, 'Lena'),
  deployed(22, 'outlet', '6.0.0', '6.1.0', 4 * DAY, 'Ida'),
  deployed(19, 'storefront', '6.0.0', '6.2.0', 3 * DAY, 'Lena'),
  deployed(18, 'search', '1.4.0', '1.6.0', 3 * DAY, 'Oskar'),
  deployed(17, 'catalog', '1.12.0', '1.13.0', 3 * DAY, 'Lena'),
  deployed(16, 'search', '1.4.0', '1.5.0', 5 * DAY, 'Tom', 'failed'),
  deployed(15, 'kafka', '4.0.2', '4.1.0', 5 * DAY, 'Tom'),
  deployed(23, 'proxy', '3.0.0', '3.1.0', 4 * DAY, 'Ida'),
  deployed(24, 'postgres', '1.3.0', '1.4.0', 7 * DAY, 'Lena'),
  deployed(25, 'postgres', '1.2.0', '1.3.0', 13 * DAY, 'Lena'),
  deployed(26, 'kafka', '4.0.1', '4.0.2', 24 * DAY, 'Tom'),
  deployed(27, 'proxy', '2.9.0', '3.0.0', 24 * DAY, 'Tom'),
  deployed(14, 'website', '2.6.4', '2.7.0', 8 * DAY, 'Ida'),
  deployed(12, 'checkout', '2.4.0', '2.6.0', 9 * DAY, 'Tom'),
  deployed(11, 'catalog', '1.11.0', '1.12.0', 9 * DAY, 'Tom'),
  deployed(10, 'payments', '4.9.0', '5.0.0', 10 * DAY, 'Tom'),
  deployed(9, 'reports', '0.6.0', '0.7.0', 11 * DAY, 'Oskar'),
  deployed(8, 'search', '1.3.0', '1.4.0', 13 * DAY, 'Ida'),
  deployed(7, 'catalog', '1.10.0', '1.11.0', 13 * DAY, 'Lena'),
].sort((a, b) => a.ago - b.ago);

// ---- with numbers: the key of a version is its commit, and only what went to Stage or Production has a number
const numbered = (app: AppId) => config.apps.find((a) => a.id === app)!.target !== 'website';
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
