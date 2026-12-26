// What a person can cause in the demo: new commits, what breaks by its nature, and the stories that lead through it.
import type { AppId, EnvId, Snapshot, Step, Story, Version } from '../contract.ts';

export interface Commit { sha: string; number: string; title: string; migration?: boolean; configuration?: boolean }
const commit = (number: string, sha: string, title: string, more?: Pick<Commit, 'migration' | 'configuration'>): Commit => ({ number, sha, title, ...more });
/** The next two commits of each app that Dev has. After them come small fixes. */
export const commits: Record<AppId, Commit[]> = {
  storefront: [commit('6.5.0', '5ac07d3', 'Show the delivery days in the basket'), commit('6.5.1', 'c71f2e8', 'Larger buttons on small screens')],
  catalog: [commit('1.15.0', '8e2b46d', 'Sort products by rating'), commit('1.16.0', '07f9ac5', 'Search inside a category')],
  checkout: [commit('2.9.1', '6b83de0', 'Round the total after the discount'), commit('2.10.0', 'f40a9c7', 'Gift cards', { migration: true })],
  payments: [commit('5.2.0', '2d9e7b4', 'Pay in three parts'), commit('5.2.1', 'b85c1f6', 'Say which part is due')],
  search: [commit('1.7.1', '91d4fa2', 'Use less memory to sort'), commit('1.8.0', '3e6b0c8', 'Suggest a word while typing')],
  kafka: [commit('4.3.0', 'a27e5d9', 'Add topic delivery-days'), commit('4.4.0', '58c3b1f', 'Keep refunds for 30 days')],
  postgres: [commit('1.6.0', 'e4f71a6', 'Index for refunds by day', { migration: true }), commit('1.7.0', '0b95d3c', 'Table for gift cards', { migration: true })],
  proxy: [commit('3.2.1', '7fa2c94', 'Send /pay to payments again', { configuration: true }), commit('3.3.0', 'd03e8b5', 'Longer cache for pictures', { configuration: true })],
  playground: [commit('0.4.0', '4d8a6e1', 'Try a basket at the side'), commit('0.5.0', 'c96f0b2', 'Try fewer colours')],
};

const TOPIC = 'e09d13b';
const NEEDS_TOPIC = 'e61a0c4';
const ROUTE = 'b41c7e2';
const TABLE = '7d20b6e';

/** Why a version breaks on an environment as that is right now, in the words of the workflow. null: it does not. */
export function breaks({ releases, apps }: Snapshot, app: AppId, env: EnvId, version: Version): string | null {
  /** Whether a version has this commit in it. */
  const has = (id: AppId, of: Version | null | undefined, sha: string) => { const all = (releases[id] ?? []).map((r) => r.version); return all.includes(of ?? '') && all.indexOf(of!) <= all.indexOf(sha); };
  if (app === 'proxy' && version === ROUTE && env !== 'test') return 'proxy FAILED: /pay leads to payments-v2, which does not exist';
  if (app === 'checkout' && has(app, version, NEEDS_TOPIC) && !has('kafka', apps.kafka?.[env]?.version, TOPIC)) return 'checkout FAILED: the topic order-refunds does not exist';
  return null;
}

/** The ticks come from what is on the board, however the person got there. */
export function stories(s: Snapshot): Story[] {
  /** What this person deployed. It stays true when something else goes there later. */
  const went = (app: AppId, env: EnvId, which: (d: Snapshot['deployments'][number]) => boolean, status = 'done') => s.deployments.find((d) => d.by === 'You' && d.app === app && d.env === env && d.status === status && which(d));
  const isNew = (app: AppId, version: Version) => s.releases[app]!.some((r) => r.version === version && r.by === 'You');
  const makes = (app: AppId, text: string): Step => ({ text, done: s.releases[app]!.some((r) => r.by === 'You'), commit: app });
  const step = (text: string, app: AppId | null, env: EnvId, done: unknown): Step => ({ text, done: Boolean(done), go: { app, env } });
  const label = (app: AppId, version: Version) => s.releases[app]!.find((r) => r.version === version)!.label;

  const paid = went('payments', 'stage', (d) => isNew('payments', d.to));
  const proxy = went('proxy', 'stage', (d) => isNew('proxy', d.to));
  return [
    { id: 'promote', title: 'From a commit to production', about: 'One version goes all the way, and it is built only once.', steps: [
      makes('payments', 'Make a commit in Payments. The pipeline brings it to Dev.'),
      step('Deploy Payments to Test.', null, 'test', went('payments', 'test', (d) => isNew('payments', d.to))),
      step(paid ? `Stage has it. The version from Test is ${label('payments', paid.to)} now, and nothing was built again.` : 'Deploy it to Stage. Its release runs first and gives it a number.', null, 'stage', paid),
      step('Deploy the same version to Production.', null, 'prod', went('payments', 'prod', (d) => isNew('payments', d.to))),
    ] },
    { id: 'configuration', title: 'A configuration change that breaks', about: 'A new route passes on Test and fails on Stage. Production must not get it.', steps: [
      step('Deploy Proxy to Stage. It becomes v3.2.0, and fails.', null, 'stage', went('proxy', 'stage', (d) => d.to === ROUTE, 'failed')),
      step('Go back with “Put back…”, and tick “Block” in the dialog.', 'proxy', 'stage', s.blocked[`proxy@${ROUTE}`] !== undefined),
      step('Stage runs v3.1.0 again.', 'proxy', 'stage', went('proxy', 'stage', (d) => d.mode === 'rollback')),
      makes('proxy', 'Commit the fix in Proxy.'),
      step('Deploy the fix to Test.', null, 'test', went('proxy', 'test', (d) => isNew('proxy', d.to))),
      step(proxy ? `Stage has the fix as ${label('proxy', proxy.to)}. The number v3.2.0 stays used.` : 'Deploy the fix to Stage.', null, 'stage', proxy),
    ] },
    { id: 'order', title: 'First the topic, then the service', about: 'Checkout needs a topic that Kafka does not have on Test yet. Side by side, Checkout fails.', steps: [
      step('Add Kafka and Checkout to the list for Test, choose “In this order”, and approve. Kafka gets the topic.', null, 'test', went('kafka', 'test', (d) => d.to === TOPIC || isNew('kafka', d.to))),
      step('Checkout runs on Test, because the topic was there before it.', null, 'test', went('checkout', 'test', (d) => d.to === NEEDS_TOPIC || isNew('checkout', d.to))),
    ] },
    { id: 'migration', title: 'A migration that stays', about: 'Going back changes the version, and not the database.', steps: [
      step('Deploy Postgres to Production. It brings a table for refunds.', null, 'prod', went('postgres', 'prod', (d) => d.to === TABLE)),
      step('Roll it back. The dialog says what is not undone.', 'postgres', 'prod', went('postgres', 'prod', (d) => d.mode === 'rollback')),
    ] },
    { id: 'stopped', title: 'Stopped before it spreads', about: 'Search is not healthy on Dev, so nobody can deploy it to Test.', steps: [
      makes('search', 'Commit the fix in Search. Dev gets healthy again.'),
      step('Deploy the fix to Test.', null, 'test', went('search', 'test', (d) => isNew('search', d.to))),
    ] },
  ];
}
