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
    { id: 'catalog', name: 'Catalog', repo: 'harbor-shop/shop', target: 'cluster', step: 2, versions: both('catalog') },
    { id: 'checkout', name: 'Checkout', repo: 'harbor-shop/shop', target: 'cluster', step: 2, versions: both('checkout') },
    { id: 'inventory', name: 'Inventory', repo: 'harbor-shop/shop', target: 'cluster', step: 2, versions: both('inventory') },
    { id: 'payments', name: 'Payments', repo: 'harbor-shop/shop', target: 'cluster', step: 2, versions: both('payments') },
    { id: 'search', name: 'Search', repo: 'harbor-shop/shop', target: 'cluster', step: 2, versions: both('search') },
    { id: 'reports', name: 'Reports', repo: 'harbor-shop/shop', target: 'cluster', step: 2, gate: 'none', versions: { prod: infra('prod', 'reports') } },
    { id: 'storefront', name: 'Storefront', repo: 'harbor-shop/shop', target: 'cluster', step: 3, versions: both('storefront') },
    { id: 'website', name: 'Website', repo: 'harbor-shop/website', target: 'website', versions: { test: { repo: 'harbor-shop/website', file: 'k8s/test/kustomization.yaml', image: 'website' }, prod: { repo: 'harbor-shop/website', file: 'k8s/prod/kustomization.yaml', image: 'website' } } },
    { id: 'playground', name: 'Playground', repo: 'harbor-shop/playground', versions: { test: infra('test', 'playground') } },
  ],
};

const at = (version, ago, health = 'healthy') => ({ version, ago, health });

export const state = {
  apps: {
    'event-bus': { test: at('4.1.0', 6 * DAY), prod: at('4.1.0', 5 * DAY) },
    catalog: { test: at('9f31c2e', 2 * HOUR), prod: at('71b0d4a', 3 * DAY) },
    checkout: { test: at('9f31c2e', 2 * HOUR), prod: at('c08e5f7', 8 * DAY) },
    inventory: { test: at('71b0d4a', 3 * DAY), prod: at('71b0d4a', 3 * DAY) },
    payments: { test: at('9f31c2e', 2 * HOUR, 'degraded'), prod: at('71b0d4a', 3 * DAY) },
    search: { test: at('71b0d4a', 3 * DAY), prod: at('71b0d4a', 3 * DAY) },
    reports: { built: at('9f31c2e', 2 * HOUR), prod: at('e4470bd', 12 * DAY) },
    storefront: { test: at('9f31c2e', 2 * HOUR), prod: at('71b0d4a', 3 * DAY) },
    website: { test: at('5d2a914', 1 * DAY), prod: at('v2.7.0', 9 * DAY) },
    playground: { test: at('b6c0a13', 40) },
  },
  changes: {
    catalog: [['9f31c2e', 'Show delivery time on product cards', 'Ida'], ['2a77e10', 'Cache category pages for 5 minutes', 'Oskar']],
    checkout: [['9f31c2e', 'Keep the basket after signing in', 'Ida'], ['d15b3c8', 'Refunds by order line, with a database migration', 'Tom'], ['0b9e6f2', 'Update the base image (security fixes)', 'Renovate']],
    payments: [['9f31c2e', 'Retry card payments after a timeout', 'Tom']],
    reports: [['9f31c2e', 'Weekly sales by region', 'Oskar'], ['88f0a5d', 'Export to CSV', 'Oskar']],
    storefront: [['9f31c2e', 'Delivery time on product cards', 'Ida'], ['f3c61d9', 'Refund button on the order page', 'Tom']],
    website: [['5d2a914', 'New page about returns', 'Lena']],
  },
  config: [
    { key: 'cfg:214', app: 'event-bus', title: 'Add topic order-refunds', ref: 'infra#214' },
    { key: 'cfg:221', app: 'inventory', title: 'Memory limit 2 to 3 GiB', ref: 'infra#221', hold: 'Waits until the stock import finishes' },
  ],
  history: [
    { id: 42, by: 'Lena', ago: 3 * DAY, status: 'done', items: [
      { app: 'catalog', kind: 'version', from: 'c08e5f7', to: '71b0d4a', status: 'done' },
      { app: 'inventory', kind: 'version', from: 'c08e5f7', to: '71b0d4a', status: 'done' },
      { app: 'storefront', kind: 'version', from: 'c08e5f7', to: '71b0d4a', status: 'done' }] },
    { id: 41, by: 'Tom', ago: 5 * DAY, status: 'failed', items: [
      { app: 'event-bus', kind: 'version', from: '4.0.2', to: '4.1.0', status: 'done' },
      { app: 'search', kind: 'version', from: '3be19c4', to: 'c08e5f7', status: 'failed' }] },
    { id: 40, by: 'Ida', ago: 9 * DAY, status: 'done', items: [
      { app: 'website', kind: 'version', from: 'v2.6.4', to: 'v2.7.0', status: 'done' }] },
  ],
};
