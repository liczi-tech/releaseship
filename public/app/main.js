import { advance, appHistory, appStatus, canRollBack, candidates, changesBetween, headline, planRelease, rollbackItems, runItems, runStatus } from './model.js';
import { config, state as demo } from './demo.js';

const STEP_MS = 1500;
const last = config.environments.at(-1);
const appById = (id) => config.apps.find((a) => a.id === id);
const envName = (id) => config.environments.find((e) => e.id === id).name;

const state = structuredClone(demo);
const view = { page: 'board', app: null, openedBy: null, open: new Set(), sheet: false, run: null, runOf: null, result: null, fail: false, say: '' };
const picked = new Set();

// ---- small DOM helpers: text always goes in as text, never as HTML
function fill(el, props, kids) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'checked' || k === 'disabled' || k === 'indeterminate') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
const h = (tag, props, ...kids) => fill(document.createElement(tag), props, kids);
const s = (tag, props, ...kids) => fill(document.createElementNS('http://www.w3.org/2000/svg', tag), props, kids);

const GLYPH = { ok: 'M8 12.4l2.8 2.8L16 9.6', bad: 'M9 9l6 6M15 9l-6 6', run: 'M12 16V8.4M8.8 11.4L12 8.2l3.2 3.2', wait: 'M12 8.4V12l2.4 1.8', back: 'M15.6 15.4a4 4 0 0 0-3.8-5.6H8.6M10.8 7.4L8.4 9.8l2.4 2.4', none: 'M9 12h6' };
/** The status mark: a hexagon, like the scales of the family logo. The sign inside carries the meaning, colour only helps. */
const mark = (kind, tone = kind) => s('svg', { class: `mark ${tone}`, viewBox: '0 0 24 24', 'aria-hidden': 'true' },
  s('path', { class: 'shape', d: 'M7.5 4h9L21 12l-4.5 8h-9L3 12z' }), s('path', { class: 'glyph', d: GLYPH[kind] }));
const chevron = () => s('svg', { class: 'chevron', viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('path', { d: 'M4 6l4 4 4-4' }));

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
function ago(min) {
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${plural(Math.floor(min / 60), 'hour')} ago`;
  return `${plural(Math.floor(min / 1440), 'day')} ago`;
}
const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

// ---- what the pages are made of
const rows = () => config.apps.map((app) => ({ app, status: appStatus(config, app, state) }));
const between = (app, from, to) => changesBetween(state.commits[app.repo] ?? [], app.id, from, to);
/** The version an app would ship next: the last environment before production, or the newest build. */
const nextOf = (app, status) => state.apps[app.id]?.[status.source ?? 'built'];
const pending = (app, status) => (status.canAdd || status.kind === 'blocked' ? between(app, state.apps[app.id][last.id].version, nextOf(app, status).version) : null);
const chosen = () => candidates(config, state).filter((i) => picked.has(i.key));
const busy = () => view.run !== null;
const running = (id) => (view.run ? runItems(view.run).find((i) => i.app === id && i.kind === 'version' && i.status === 'running') : null);

function pick(keys, on) {
  for (const k of keys) if (on) picked.add(k); else picked.delete(k);
  view.result = null;
  render();
}
function toggleOpen(key) {
  if (!view.open.delete(key)) view.open.add(key);
  render();
}

const appLink = (app, key) => h('a', { class: 'app-link', href: `#/apps/${encodeURIComponent(app.id)}`, 'data-key': key }, app.name);
const cell = (icon, top, bottom, tone = '') => h('div', { class: `cell ${tone}` }, icon, h('div', null, h('div', { class: 'top' }, top), bottom ? h('div', { class: 'sub' }, bottom) : null));
const tick = (keys, label, key) => {
  const on = keys.filter((k) => picked.has(k)).length;
  return h('label', { class: 'tick' }, h('input', { type: 'checkbox', 'data-key': key, 'aria-label': label, checked: on > 0 && on === keys.length, indeterminate: on > 0 && on < keys.length, disabled: busy(), onchange: (e) => pick(keys, e.target.checked) }));
};

function envCell(app, env, status) {
  if (!(env.id in app.versions)) return cell(mark('none'), 'Not used', null, 'faint');
  const here = state.apps[app.id][env.id];
  const going = env === last && running(app.id);
  if (going) return cell(mark('run'), h('code', null, going.to), 'Shipping');
  const behind = env === last && (status.canAdd || status.kind === 'blocked');
  return here.health === 'healthy'
    ? cell(mark('ok', behind ? 'old' : 'ok'), h('code', null, here.version), ago(here.ago))
    : cell(mark('bad'), h('code', null, here.version), 'Not healthy', 'alarm');
}

// ---- dashboard
const GROUPS = [
  { id: 'ready', name: `Ready for ${last.name}`, kinds: ['ready', 'direct'] },
  { id: 'attention', name: 'Needs attention', kinds: ['blocked', 'unknown'] },
  { id: 'same', name: 'Up to date', kinds: ['same'] },
  { id: 'other', name: `Not shipped to ${last.name}`, kinds: ['not-shipped'] },
];

function envCard(env) {
  const all = rows().filter(({ app }) => env.id in app.versions);
  const sick = all.filter(({ app }) => state.apps[app.id][env.id]?.health !== 'healthy').map(({ app }) => app.name);
  const ready = env === last ? all.filter(({ status }) => status.canAdd).length : 0;
  const newest = env === last ? state.history[0] : null;
  const change = Math.min(...all.map(({ app }) => state.apps[app.id][env.id].ago));
  return h('li', { class: 'env' }, mark(sick.length ? 'bad' : 'ok'),
    h('div', null, h('h3', null, env.name, ready ? h('span', { class: 'tag' }, `${plural(ready, 'app')} to update`) : null),
      h('p', { class: sick.length ? 'alarm' : 'sub' }, sick.length ? `${list(sick)} ${sick.length === 1 ? 'is' : 'are'} not healthy` : `All ${all.length} apps healthy`),
      h('p', { class: 'sub' }, newest ? `Release ${newest.id} ${newest.status === 'done' ? '' : 'stopped, '}by ${newest.by}, ${ago(newest.ago)}` : `Last change ${ago(change)}`)));
}

const commitList = (commits) => h('ul', { class: 'commits' }, commits.map((c) =>
  h('li', null, h('span', null, c.title), h('span', { class: 'sub' }, `${c.by}, ${ago(c.ago)}`), h('code', null, c.sha))));

function appRow({ app, status }) {
  const change = pending(app, status);
  const commits = change?.commits ?? [];
  const key = `ver:${app.id}`;
  const open = view.open.has(app.id) && commits.length > 0;
  const news = commits.length
    ? h('button', { class: 'news', 'data-key': `open-${app.id}`, 'aria-expanded': String(open), 'aria-controls': `changes-${app.id}`, onclick: () => toggleOpen(app.id) },
      h('span', null, h('span', { class: 'top' }, plural(commits.length, 'change')), h('span', { class: 'sub' }, headline(commits).title)), chevron())
    : status.canAdd || status.kind === 'blocked' ? h('span', { class: 'sub' }, change ? 'New build, no changes' : 'Changes unknown') : null;
  return [
    h('tr', { class: `row${picked.has(key) && status.canAdd ? ' picked' : ''}` },
      h('td', { class: 'pick' }, status.canAdd ? tick([key], `Ship ${app.name}`, `pick-${app.id}`) : null),
      h('th', { scope: 'row' }, appLink(app, `app-${app.id}`), status.kind === 'direct' ? h('span', { class: 'note' }, `Straight to ${last.name}`) : null),
      config.environments.map((env) => h('td', { 'data-label': env.name }, envCell(app, env, status))),
      h('td', { class: 'what' }, news)),
    open ? h('tr', { class: `more${picked.has(key) && status.canAdd ? ' picked' : ''}`, id: `changes-${app.id}` }, h('td', { colspan: String(config.environments.length + 3) }, commitList(commits))) : null,
  ];
}

function board() {
  const all = rows();
  const span = String(config.environments.length + 3);
  const group = ({ id, name, kinds }) => {
    const mine = all.filter((r) => kinds.includes(r.status.kind));
    if (mine.length === 0) return null;
    const keys = mine.filter((r) => r.status.canAdd).map((r) => `ver:${r.app.id}`);
    return h('tbody', { class: `group ${id}` },
      h('tr', { class: 'group-head' }, h('td', { class: 'pick' }, keys.length ? tick(keys, `Ship everything that is ready`, 'pick-all') : null),
        h('th', { scope: 'rowgroup', colspan: String(span - 1) }, name, h('span', { class: 'n' }, String(mine.length)))),
      mine.map(appRow));
  };
  const settings = state.config.length ? h('tbody', { class: 'group' },
    h('tr', { class: 'group-head' }, h('td', { class: 'pick' }), h('th', { scope: 'rowgroup', colspan: String(span - 1) }, 'Configuration', h('span', { class: 'n' }, String(state.config.length)))),
    state.config.map((c) => h('tr', { class: `row${picked.has(c.key) ? ' picked' : ''}` },
      h('td', { class: 'pick' }, tick([c.key], `Ship ${c.title}`, `pick-${c.key}`)),
      h('th', { scope: 'row' }, appLink(appById(c.app), `cfg-${c.key}`)),
      h('td', { colspan: String(span - 2) }, h('div', { class: 'split' }, h('span', null, c.title, h('span', { class: 'sub' }, ` ${c.ref}`)), c.hold ? h('span', { class: 'note' }, c.hold) : null))))) : null;
  return h('div', { class: 'page' },
    h('div', { class: 'title' }, h('h2', { id: 'page-title', tabindex: '-1' }, config.title)),
    h('ul', { class: 'envs' }, config.environments.map(envCard)),
    h('section', { class: 'card', 'aria-label': 'Apps' }, h('table', { class: 'apps' },
      h('thead', null, h('tr', null, h('td', { class: 'pick' }), h('th', { scope: 'col' }, 'App'), config.environments.map((e) => h('th', { scope: 'col' }, e.name)), h('th', { scope: 'col' }, `Waiting for ${last.name}`))),
      group(GROUPS[0]), settings, GROUPS.slice(1).map(group))));
}

// ---- one app: every change, whether it is on test and whether it reached production
function appPage(app) {
  const status = appStatus(config, app, state);
  const change = pending(app, status);
  const next = change ? nextOf(app, status) : null;
  const first = config.environments[0];
  const tested = first !== last && first.id in app.versions;
  const entries = appHistory(state.history, app.id);
  const current = state.apps[app.id]?.[last.id]?.version;
  const liveAt = entries.findIndex(({ item }) => item.kind === 'version' && item.status === 'done' && item.to === current);
  const key = `ver:${app.id}`;
  const cols = tested ? 3 : 2;

  const onTest = (c) => (state.apps[app.id][first.id].version === (c.version ?? c.sha) && state.apps[app.id][first.id].health !== 'healthy'
    ? cell(mark('bad'), 'Not healthy', ago(c.test), 'alarm') : cell(mark('ok', c.sha === next?.version ? 'ok' : 'old'), ago(c.test)));
  const line = (c, prod) => h('tr', { class: 'row' },
    h('th', { scope: 'row' }, h('span', { class: 'top' }, c.title), h('span', { class: 'sub' }, h('code', null, c.version ?? c.sha), ` ${c.by}`)),
    tested ? h('td', { 'data-label': first.name }, onTest(c)) : null,
    h('td', { 'data-label': last.name }, prod()));
  const group = (cls, head, ch, prod) => h('tbody', { class: `group ${cls}` },
    h('tr', { class: 'group-head' }, h('th', { scope: 'rowgroup', colspan: String(cols) }, h('div', { class: 'split' }, head))),
    !ch ? h('tr', { class: 'row' }, h('td', { colspan: String(cols), class: 'sub' }, 'The changes between these versions are not in the history.'))
      : ch.commits.length === 0 ? h('tr', { class: 'row' }, h('td', { colspan: String(cols), class: 'sub' }, 'No changes to this app.'))
        : ch.commits.map((c) => line(c, prod)));

  const going = running(app.id);
  const waiting = next ? group('waiting', [
    h('span', null, `Waiting for ${last.name}`, h('span', { class: 'n' }, String(change.commits.length))),
    status.kind === 'blocked' ? h('span', { class: 'alarm' }, `Can't ship: not healthy on ${envName(status.source)}`) : null,
  ], change, () => (going ? cell(mark('run'), 'Shipping') : cell(mark('wait'), 'Waiting', null, 'faint'))) : null;

  const shipped = entries.map(({ item, release, rollbackOf, by, ago: when }, i) => {
    const failed = item.status === 'failed';
    const who = h('span', { class: 'sub' }, `${by}, ${ago(when)}`);
    const name = h('span', null, rollbackOf ? `Release ${release}, rollback of ${rollbackOf}` : `Release ${release}`,
      failed ? h('span', { class: 'tag bad' }, 'Failed') : i === liveAt ? h('span', { class: 'tag live' }, `On ${last.name} now`) : null);
    if (item.kind === 'config') {
      return h('tbody', { class: 'group' }, h('tr', { class: 'group-head' }, h('th', { scope: 'rowgroup', colspan: String(cols) }, h('div', { class: 'split' }, name, who))),
        h('tr', { class: 'row' }, h('th', { scope: 'row', colspan: String(cols - 1) }, h('span', { class: 'top' }, item.title), h('span', { class: 'sub' }, `Configuration, ${item.ref}`)),
          h('td', { 'data-label': last.name }, failed ? cell(mark('bad'), 'Failed', null, 'alarm') : cell(mark('ok'), ago(when)))));
    }
    const ch = between(app, item.from, item.to);
    return group(failed ? 'failed' : i === liveAt ? 'live' : '', [name, who], ch, () => (failed ? cell(mark('bad'), 'Failed', ago(when), 'alarm')
      : ch.back ? cell(mark('back'), 'Taken back', ago(when)) : cell(mark('ok', i === liveAt ? 'ok' : 'old'), ago(when))));
  });

  const stage = (env) => {
    if (!(env.id in app.versions)) return h('li', { class: 'env' }, mark('none'), h('div', null, h('h3', null, env.name), h('p', { class: 'sub' }, 'Not used by this app')));
    const here = state.apps[app.id][env.id];
    const ok = here.health === 'healthy';
    return h('li', { class: 'env' }, mark(ok ? 'ok' : 'bad'), h('div', null, h('h3', null, env.name),
      h('p', { class: 'big' }, h('code', null, here.version)), h('p', { class: ok ? 'sub' : 'alarm' }, `${ok ? 'Healthy' : 'Not healthy'}, ${ago(here.ago)}`)));
  };
  const add = status.canAdd ? h('button', { class: picked.has(key) ? 'btn ghost' : 'btn primary', 'data-key': 'add', disabled: busy(), onclick: () => pick([key], !picked.has(key)) },
    picked.has(key) ? 'Remove from release' : 'Add to release') : null;

  return h('div', { class: 'page' },
    h('div', { class: 'title' },
      h('div', null, h('a', { class: 'back', href: view.page === 'releases' ? '#/releases' : '#/', 'data-key': 'back' }, view.page === 'releases' ? 'Releases' : 'Dashboard'),
        h('h2', { id: 'page-title', tabindex: '-1' }, app.name),
        h('p', { class: 'sub' }, app.paths ? `${app.repo}: ${app.paths.join(', ')}` : app.repo)), add),
    h('ul', { class: 'envs' }, config.environments.map(stage)),
    h('section', { class: 'card', 'aria-label': 'Changes' }, waiting || entries.length
      ? h('table', { class: 'changes' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Change'), tested ? h('th', { scope: 'col' }, first.name) : null, h('th', { scope: 'col' }, last.name))), waiting, shipped)
      : h('p', { class: 'pad sub' }, `Nothing has been shipped to ${last.name} from here.`)));
}

// ---- the release: what goes, in which order
const STATUS = { waiting: ['wait', 'Waiting'], running: ['run', 'Shipping'], done: ['ok', 'Shipped'], failed: ['bad', 'Failed'], 'not-started': ['none', 'Not started'] };
const what = (item) => {
  if (item.kind === 'config') return `${item.title} (${item.ref})`;
  const change = between(appById(item.app), item.from, item.to);
  const n = change ? plural(change.commits.length, 'change') : 'Changes unknown';
  return change?.back ? `Takes back ${n}` : n;
};
const itemLine = (item, name = appById(item.app).name, shown = item.status) => h('li', { class: `item is-${item.status}` },
  h('div', null, h('div', { class: 'top' }, name), h('div', { class: 'sub' }, what(item), item.kind === 'version' ? [', ', h('code', null, item.from), ' to ', h('code', null, item.to)] : null)),
  shown ? h('span', { class: 'state' }, mark(STATUS[item.status][0]), STATUS[item.status][1]) : null);

function plan(lanes, live) {
  return lanes.map((lane) => (lane.type === 'tag'
    ? h('div', { class: 'step alone' }, h('h4', null, 'On its own'), h('ul', null, lane.steps[0].items.map((i) => itemLine(i, undefined, live))))
    : h('ol', { class: 'steps' }, lane.steps.map((st, n) => h('li', { class: 'step' }, h('span', { class: 'num', 'aria-hidden': 'true' }, String(n + 1)),
      h('h4', null, n === 0 ? 'First' : 'Then'), h('ul', null, st.items.map((i) => itemLine(i, undefined, live))))))));
}

function panel() {
  const shell = (title, sub, body, foot, cls = '') => h('aside', { class: `card release ${cls}${view.sheet || view.run || view.result ? ' open' : ''}`, 'aria-labelledby': 'release-title' },
    h('div', { class: 'card-head' }, h('div', null, h('h3', { id: 'release-title' }, title), sub ? h('p', { class: 'sub' }, sub) : null),
      view.run || view.result || !body ? null : h('button', { class: 'btn ghost peek', 'data-key': 'peek', 'aria-expanded': String(view.sheet), onclick: () => { view.sheet = !view.sheet; render(); } }, view.sheet ? 'Hide order' : 'Show order')),
    body ? h('div', { class: 'body' }, body) : null, foot ? h('div', { class: 'foot' }, foot) : null);

  if (view.run) {
    const items = runItems(view.run);
    return shell(view.runOf ? `Rolling back release ${view.runOf}` : `Shipping release ${nextId()}`, `${items.filter((i) => i.status === 'done').length} of ${items.length} done`, plan(view.run, true));
  }
  if (view.result) {
    const { entry, lanes } = view.result;
    const ok = entry.status === 'done';
    const names = (st) => list([...new Set(entry.items.filter((i) => i.status === st).map((i) => appById(i.app).name))]);
    const back = rollbackItems(entry.items);
    const stays = list(entry.items.filter((i) => i.kind === 'config' && i.status === 'done').map((i) => i.ref));
    return shell(ok ? `Release ${entry.id} is on ${last.name}` : `Release ${entry.id} stopped`, null,
      [ok ? null : h('div', { class: 'alert' }, h('p', null, `${names('failed')} failed and stays on the old version.`),
        names('done') ? h('p', null, `Already on the new version: ${names('done')}.`) : null,
        names('not-started') ? h('p', null, `Not started: ${names('not-started')}.`) : null), plan(lanes, true)],
      [!ok && back.length ? h('button', { class: 'btn danger', 'data-key': 'undo', onclick: () => startRollback(entry) }, `Roll back ${plural(back.length, 'app')}`) : null,
        h('button', { class: ok ? 'btn primary' : 'btn ghost', 'data-key': 'close', onclick: () => { view.result = null; render(); } }, ok ? 'Done' : 'Keep it and fix forward'),
        !ok && back.length ? h('p', { class: 'sub' }, `${stays ? `Configuration stays: revert ${stays} in Git. ` : ''}Database migrations are not undone.`) : null]);
  }
  const items = chosen();
  if (items.length === 0) return shell('Next release', `Tick what should go to ${last.name}. The order appears here.`, null, null, 'empty');
  return shell('Next release', `${items.length} selected`, plan(planRelease(config, items), false),
    [h('button', { class: 'btn primary', 'data-key': 'ship', onclick: ship }, `Ship to ${last.name}`), h('p', { class: 'sub' }, 'If a step fails, the next ones do not start.')]);
}

// ---- running a release (simulated)
const nextId = () => Math.max(...state.history.map((e) => e.id)) + 1;

function run(items, rollbackOf = null) {
  view.result = null;
  view.runOf = rollbackOf;
  view.run = advance(planRelease(config, items));
  view.say = rollbackOf ? `Rolling back release ${rollbackOf}` : `Shipping release ${nextId()}`;
  render();
  const failing = new Set(view.fail && !rollbackOf ? ['checkout'] : []);
  const timer = setInterval(() => {
    view.run = advance(view.run, failing);
    settle(runItems(view.run));
    if (runStatus(view.run) !== 'running') { clearInterval(timer); finish(rollbackOf); }
    render();
  }, STEP_MS);
}
const ship = () => run(chosen());
function startRollback(entry) {
  if (view.page !== 'board' || view.app) location.hash = '#/';
  run(rollbackItems(entry.items), entry.id);
}

/** Production shows a new version as soon as its own item is done, not when the whole release is. */
function settle(items) {
  for (const i of items) {
    if (i.kind === 'version' && i.status === 'done' && state.apps[i.app][last.id].version !== i.to) state.apps[i.app][last.id] = { version: i.to, ago: 0, health: 'healthy' };
  }
}

function finish(rollbackOf) {
  const items = runItems(view.run);
  const entry = { id: nextId(), by: 'You', ago: 0, status: runStatus(view.run), rollbackOf, items };
  state.history.unshift(entry);
  const shipped = new Set(items.filter((i) => i.status === 'done').map((i) => i.key));
  state.config = state.config.filter((c) => !shipped.has(c.key));
  for (const k of shipped) picked.delete(k);
  Object.assign(view, { result: { entry, lanes: view.run }, run: null, runOf: null, sheet: false });
  view.say = entry.status === 'done' ? `Release ${entry.id} is on ${last.name}` : `Release ${entry.id} stopped`;
}

// ---- releases
function releases() {
  return h('div', { class: 'page' },
    h('div', { class: 'title' }, h('div', null, h('h2', { id: 'page-title', tabindex: '-1' }, 'Releases'),
      h('p', { class: 'sub' }, 'A rollback puts the previous versions back. Configuration and database migrations stay.'))),
    h('ol', { class: 'card log' }, state.history.map((e) => {
      const key = `rel-${e.id}`;
      const open = view.open.has(key);
      return h('li', { class: open ? 'open' : '' },
        h('button', { class: 'log-head', 'data-key': key, 'aria-expanded': String(open), 'aria-controls': `${key}-items`, onclick: () => toggleOpen(key) },
          cell(mark(e.status === 'done' ? (e.rollbackOf ? 'back' : 'ok') : 'bad'), e.rollbackOf ? `Release ${e.id}, rollback of ${e.rollbackOf}` : `Release ${e.id}`, `${e.by}, ${ago(e.ago)}`),
          h('span', { class: 'names' }, e.status === 'done' ? null : h('span', { class: 'tag bad' }, 'Stopped'), list([...new Set(e.items.map((i) => appById(i.app).name))])), chevron()),
        open ? h('div', { class: 'log-body', id: `${key}-items` }, h('ul', null, e.items.map((i) => itemLine(i, appLink(appById(i.app), `log-${e.id}-${i.key ?? i.app}`)))),
          canRollBack(e, state, last.id) ? h('button', { class: 'btn ghost', 'data-key': `back-${e.id}`, disabled: busy(), onclick: () => startRollback(e) }, `Roll back release ${e.id}`) : null) : null);
    })));
}

// ---- page
function navigation() {
  const link = (href, name, here, key, ...extra) => h('a', { href, 'data-key': key, 'aria-current': here ? 'page' : null }, ...extra, name);
  const dot = ({ status }) => ({ ready: 'new', direct: 'new', blocked: 'bad', unknown: 'bad' })[status.kind] ?? 'ok';
  const say = { new: 'has changes waiting', bad: 'needs attention', ok: '' };
  return [h('div', { class: 'views' }, link('#/', 'Dashboard', view.page === 'board' && !view.app, 'nav-board'), link('#/releases', 'Releases', view.page === 'releases' && !view.app, 'nav-releases')),
    h('div', { class: 'nav-apps' }, h('h2', null, 'Apps'), rows().map((r) => link(`#/apps/${encodeURIComponent(r.app.id)}`, [r.app.name, say[dot(r)] ? h('span', { class: 'sr' }, `, ${say[dot(r)]}`) : null], view.app === r.app, `nav-${r.app.id}`, h('span', { class: `dot ${dot(r)}` }))))];
}

function render() {
  const key = document.activeElement?.getAttribute?.('data-key');
  document.getElementById('nav').replaceChildren(...navigation());
  const main = document.getElementById('main');
  const withPanel = view.app || view.page === 'board';
  main.replaceChildren(...(withPanel ? [view.app ? appPage(view.app) : board(), panel()] : [releases()]));
  main.className = withPanel ? 'two' : '';
  document.getElementById('live').textContent = view.say;
  if (key) document.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
}

/** #/releases and #/apps/checkout are addresses, so Back works and a link to an app can be shared. */
function route() {
  const id = /^#\/apps\/(.+)$/.exec(location.hash)?.[1];
  const [fromApp, fromPage] = [view.app, view.page];
  const key = document.activeElement?.getAttribute('data-key');
  view.app = id ? appById(decodeURIComponent(id)) ?? null : null;
  if (!view.app) view.page = location.hash === '#/releases' ? 'releases' : 'board';
  else if (!fromApp) view.openedBy = key;
  else if (key?.startsWith('nav-')) { view.openedBy = null; }
  document.title = `${view.app?.name ?? (view.page === 'releases' ? 'Releases' : config.title)}, ReleaseShip demo`;
  render();
  if (view.app === fromApp && view.page === fromPage) return;
  scrollTo(0, 0);
  const opener = fromApp && !view.app && view.openedBy ? document.querySelector(`[data-key="${CSS.escape(view.openedBy)}"]`) : null;
  (opener ?? document.getElementById('page-title')).focus();
}

view.open.add(`rel-${state.history[0].id}`);
document.getElementById('fail').addEventListener('change', (e) => { view.fail = e.target.checked; });
document.querySelector('.skip').addEventListener('click', (e) => { e.preventDefault(); document.getElementById('main').focus(); });
addEventListener('hashchange', route);
route();
