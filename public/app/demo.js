// Invented data. "Harbor Shop" does not exist; the names, versions and people are made up.

const HOUR = 60;
const DAY = 24 * HOUR;
const infra = (env, app) => ({ repo: 'harbor-shop/infra', file: `k8s/${env}/${app}/kustomization.yaml`, image: `ghcr.io/harbor-shop/${app}` });
const both = (app) => ({ test: infra('test', app), prod: infra('prod', app) });

export const config = {
  version: 1,
  title: 'Harbor Shop',
  environments: [{ id: 'test', name: 'Test' }, { id: 'prod', name: 'Production' }],
  targets: {
    cluster: { type: 'release-file', repo: 'harbor-shop/infra', workflow: 'release.yml', file: 'k8s/prod/release.json' },
    website: { type: 'tag', repo: 'harbor-shop/website', prefix: 'v' },
  },
  apps: [
    { id: 'event-bus', name: 'Event bus', repo: 'harbor-shop/infra', target: 'cluster', step: 1, versions: both('event-bus') },
    { id: 'catalog', name: 'Catalog', repo: 'harbor-shop/shop', paths: ['services/catalog', 'libs'], target: 'cluster', step: 2, versions: both('catalog') },
    { id: 'checkout', name: 'Checkout', repo: 'harbor-shop/shop', paths: ['services/checkout', 'libs'], target: 'cluster', step: 2, versions: both('checkout') },
    { id: 'inventory', name: 'Inventory', repo: 'harbor-shop/shop', paths: ['services/inventory', 'libs'], target: 'cluster', step: 2, versions: both('inventory') },
    { id: 'payments', name: 'Payments', repo: 'harbor-shop/shop', paths: ['services/payments', 'libs'], target: 'cluster', step: 2, versions: both('payments') },
    { id: 'search', name: 'Search', repo: 'harbor-shop/shop', paths: ['services/search', 'libs'], target: 'cluster', step: 2, versions: both('search') },
    { id: 'reports', name: 'Reports', repo: 'harbor-shop/shop', paths: ['services/reports', 'libs'], target: 'cluster', step: 2, gate: 'none', versions: { prod: infra('prod', 'reports') } },
    { id: 'storefront', name: 'Storefront', repo: 'harbor-shop/shop', paths: ['web/storefront'], target: 'cluster', step: 3, versions: both('storefront') },
    { id: 'website', name: 'Website', repo: 'harbor-shop/website', target: 'website', versions: { test: { repo: 'harbor-shop/website', file: 'k8s/test/kustomization.yaml', image: 'website' }, prod: { repo: 'harbor-shop/website', file: 'k8s/prod/kustomization.yaml', image: 'website' } } },
    { id: 'playground', name: 'Playground', repo: 'harbor-shop/playground', versions: { test: infra('test', 'playground') } },
  ],
};

const at = (version, ago, health = 'healthy') => ({ version, ago, health });
/** `test` is when the change reached the test environment: every merge goes there by itself. */
const commit = (sha, ago, by, title, apps, version) => ({ sha, ago, by, title, apps, version, test: ago >= DAY ? ago : ago - (ago > HOUR ? HOUR : 5) });
const ship = (app, from, to, status = 'done') => ({ app, kind: 'version', from, to, status });

export const state = {
  apps: {
    'event-bus': { test: at('4.1.0', 6 * DAY), prod: at('4.1.0', 5 * DAY) },
    catalog: { test: at('9f31c2e', 2 * HOUR), prod: at('71b0d4a', 3 * DAY) },
    checkout: { test: at('9f31c2e', 2 * HOUR), prod: at('c08e5f7', 10 * DAY) },
    inventory: { test: at('71b0d4a', 3 * DAY), prod: at('71b0d4a', 3 * DAY) },
    payments: { test: at('9f31c2e', 2 * HOUR, 'degraded'), prod: at('71b0d4a', 3 * DAY) },
    search: { test: at('71b0d4a', 3 * DAY), prod: at('71b0d4a', 3 * DAY) },
    reports: { built: at('9f31c2e', 2 * HOUR), prod: at('e4470bd', 12 * DAY) },
    storefront: { test: at('9f31c2e', 2 * HOUR), prod: at('71b0d4a', 3 * DAY) },
    website: { test: at('5d2a914', 1 * DAY), prod: at('v2.7.0', 9 * DAY) },
    playground: { test: at('b6c0a13', 40) },
  },
  // Per repository, newest first. In a monorepo one commit can touch several apps.
  commits: {
    'harbor-shop/shop': [
      commit('9f31c2e', 3 * HOUR, 'Renovate', 'Update the base image (security fixes)', ['catalog', 'checkout', 'payments', 'reports', 'storefront']),
      commit('f3c61d9', 1 * DAY, 'Tom', 'Refund button on the order page', ['checkout', 'storefront']),
      commit('0b9e6f2', 1 * DAY, 'Tom', 'Retry card payments after a timeout', ['payments']),
      commit('d15b3c8', 2 * DAY, 'Tom', 'Refunds by order line, with a database migration', ['checkout']),
      commit('2a77e10', 2 * DAY, 'Oskar', 'Cache category pages for 5 minutes', ['catalog']),
      commit('88f0a5d', 2 * DAY, 'Oskar', 'Export reports to CSV', ['reports']),
      commit('71b0d4a', 3 * DAY, 'Ida', 'Show delivery time on product cards', ['catalog', 'inventory', 'payments', 'search', 'storefront']),
      commit('a41d7f3', 4 * DAY, 'Ida', 'Keep the basket after signing in', ['checkout', 'storefront']),
      commit('5be20c9', 6 * DAY, 'Oskar', 'Find products by part number', ['search']),
      commit('c08e5f7', 10 * DAY, 'Lena', 'Stock level per warehouse', ['catalog', 'checkout', 'inventory', 'payments', 'search', 'storefront']),
      commit('17ac9d2', 11 * DAY, 'Tom', 'Pay by bank transfer', ['checkout', 'payments']),
      commit('e4470bd', 12 * DAY, 'Oskar', 'Weekly sales by region', ['reports']),
      commit('3be19c4', 14 * DAY, 'Ida', 'Filter products by colour', ['catalog', 'search', 'storefront']),
      commit('6d0f7aa', 20 * DAY, 'Lena', 'Prices with and without tax', ['catalog', 'checkout', 'inventory', 'payments', 'reports', 'search', 'storefront']),
    ],
    'harbor-shop/infra': [
      commit('b7e41d0', 6 * DAY, 'Tom', 'Keep events for 14 days', ['event-bus'], '4.1.0'),
      commit('20c8f95', 25 * DAY, 'Tom', 'Three brokers instead of one', ['event-bus'], '4.0.2'),
    ],
    'harbor-shop/website': [
      commit('5d2a914', 1 * DAY, 'Lena', 'New page about returns', ['website']),
      commit('91c7be3', 9 * DAY, 'Ida', 'New photographs on the home page', ['website'], 'v2.7.0'),
      commit('c3370fe', 10 * DAY, 'Lena', 'Opening hours for the holidays', ['website']),
      commit('4fe2a08', 24 * DAY, 'Lena', 'Contact form', ['website'], 'v2.6.4'),
    ],
    'harbor-shop/playground': [commit('b6c0a13', 45, 'Oskar', 'Try a new checkout layout', ['playground'])],
  },
  config: [
    { key: 'cfg:214', app: 'event-bus', title: 'Add topic order-refunds', ref: 'infra#214' },
    { key: 'cfg:221', app: 'inventory', title: 'Memory limit 2 to 3 GiB', ref: 'infra#221', hold: 'Waits until the stock import finishes' },
  ],
  history: [
    { id: 42, by: 'Lena', ago: 3 * DAY, status: 'done', items: [
      ship('catalog', 'c08e5f7', '71b0d4a'), ship('inventory', 'c08e5f7', '71b0d4a'), ship('payments', 'c08e5f7', '71b0d4a'),
      ship('search', '3be19c4', '71b0d4a'), ship('storefront', 'c08e5f7', '71b0d4a')] },
    { id: 41, by: 'Tom', ago: 5 * DAY, status: 'failed', items: [
      ship('event-bus', '4.0.2', '4.1.0'), ship('search', '3be19c4', 'c08e5f7', 'failed')] },
    { id: 40, by: 'Ida', ago: 9 * DAY, status: 'done', items: [ship('website', 'v2.6.4', 'v2.7.0')] },
    { id: 39, by: 'Tom', ago: 10 * DAY, status: 'done', items: [
      ship('catalog', '3be19c4', 'c08e5f7'), ship('checkout', '6d0f7aa', 'c08e5f7'), ship('inventory', '6d0f7aa', 'c08e5f7'),
      ship('payments', '6d0f7aa', 'c08e5f7'), ship('storefront', '3be19c4', 'c08e5f7')] },
    { id: 38, by: 'Oskar', ago: 12 * DAY, status: 'done', items: [ship('reports', '6d0f7aa', 'e4470bd')] },
    { id: 37, by: 'Lena', ago: 14 * DAY, status: 'done', items: [
      ship('catalog', '6d0f7aa', '3be19c4'), ship('search', '6d0f7aa', '3be19c4'), ship('storefront', '6d0f7aa', '3be19c4')] },
  ],
};
