import { advance, appStatus, planRelease, rollbackItems, runItems, runStatus } from './model.js';
import { config, state as demo } from './demo.js';

const STEP_MS = 1500;
const last = config.environments.at(-1);
const appById = (id) => config.apps.find((a) => a.id === id);
const envName = (id) => config.environments.find((e) => e.id === id).name;

const state = structuredClone(demo);
const view = { tab: 'board', filter: 'all', open: null, run: null, runOf: null, result: null, fail: false, say: '' };
let draft = state.config.map((c) => ({ ...c, kind: 'config', on: !c.hold }));

// ---- small DOM helper: text always goes in as text, never as HTML
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'checked' || k === 'disabled') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
function ago(min) {
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${plural(Math.floor(min / 60), 'hour')} ago`;
  return `${plural(Math.floor(min / 1440), 'day')} ago`;
}

// ---- board
const LABEL = {
  ready: (s, n) => plural(n, 'change'),
  direct: (s, n) => plural(n, 'change'),
  same: () => 'Up to date',
  blocked: (s) => `Not healthy on ${envName(s.source)}`,
  'not-shipped': () => 'Not shipped from here',
  unknown: () => 'No version found',
};
const FILTERS = {
  all: ['All', () => true],
  ready: ['Ready', (s) => s.canAdd],
  blocked: ['Blocked', (s) => s.kind === 'blocked'],
  same: ['Up to date', (s) => s.kind === 'same'],
};
const ORDER = ['ready', 'direct', 'blocked', 'unknown', 'same', 'not-shipped'];

const rows = () => config.apps
  .map((app) => ({ app, status: appStatus(config, app, state) }))
  .sort((a, b) => ORDER.indexOf(a.status.kind) - ORDER.indexOf(b.status.kind));

const inDraft = (id) => draft.some((i) => i.kind === 'version' && i.app === id);
const busy = () => view.run !== null;

function add(app, status) {
  draft.push({ key: `ver:${app.id}`, app: app.id, kind: 'version', from: status.from, to: status.to, on: true });
}
function toggleApp(app, status) {
  if (inDraft(app.id)) draft = draft.filter((i) => !(i.kind === 'version' && i.app === app.id));
  else add(app, status);
  render();
}
function addAllReady() {
  for (const { app, status } of rows()) if (status.canAdd && !inDraft(app.id)) add(app, status);
  render();
}

function versionCell(app, env) {
  const here = state.apps[app.id]?.[env.id];
  if (!(env.id in app.versions)) return h('td', { 'data-label': env.name, class: 'none' }, 'None');
  return h('td', { 'data-label': env.name },
    h('span', { class: `version ${here.health}` }, h('span', { class: 'hex', 'aria-hidden': 'true' }), h('code', null, here.version)),
    h('span', { class: 'when' }, here.health === 'healthy' ? ago(here.ago) : 'Degraded'));
}

function boardRow({ app, status }) {
  const changes = state.changes[app.id] ?? [];
  const open = view.open === app.id;
  const label = LABEL[status.kind](status, changes.length);
  const detail = `changes-${app.id}`;
  const list = status.canAdd || status.kind === 'blocked';
  const row = h('tr', { class: `row ${status.kind}${inDraft(app.id) ? ' picked' : ''}` },
    h('th', { scope: 'row' }, app.name, status.kind === 'direct' ? h('span', { class: 'note' }, `No test environment, goes straight to ${last.name}`) : null),
    config.environments.map((env) => versionCell(app, env)),
    h('td', { 'data-label': 'To ship', class: 'diff' },
      list && status.kind === 'blocked' ? h('span', { class: 'blocked-text' }, label) : null,
      list ? h('button', { class: 'link', 'data-key': `open-${app.id}`, 'aria-expanded': String(open), 'aria-controls': detail, onclick: () => { view.open = open ? null : app.id; render(); } },
        status.kind === 'blocked' ? `See ${plural(changes.length, 'change')}` : label) : h('span', { class: 'quiet' }, label)),
    h('td', { class: 'act' }, status.canAdd ? h('button', {
      class: inDraft(app.id) ? 'btn ghost' : 'btn soft', 'data-key': `add-${app.id}`, disabled: busy(), 'aria-label': `${inDraft(app.id) ? 'Remove' : 'Add'} ${app.name}`, onclick: () => toggleApp(app, status),
    }, inDraft(app.id) ? 'Remove' : 'Add') : null));
  if (!open || !list) return [row];
  return [row, h('tr', { class: 'detail', id: detail }, h('td', { colspan: String(config.environments.length + 3) },
    h('ul', null, changes.map(([sha, title, by]) => h('li', null, h('code', null, sha), h('span', null, title), h('span', { class: 'quiet' }, by)))))) ];
}

function board() {
  const list = rows();
  const ready = list.filter((r) => r.status.canAdd && !inDraft(r.app.id)).length;
  return h('section', { class: 'card', 'aria-labelledby': 'board-title' },
    h('div', { class: 'card-head' },
      h('h2', { id: 'board-title' }, 'Apps'),
      h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter apps' }, Object.entries(FILTERS).map(([id, [name, match]]) =>
        h('button', { class: 'chip', 'data-key': `filter-${id}`, 'aria-pressed': String(view.filter === id), onclick: () => { view.filter = id; render(); } },
          name, h('span', { class: 'n' }, String(list.filter((r) => match(r.status)).length))))),
      h('button', { class: 'btn soft', 'data-key': 'add-all', disabled: busy() || ready === 0, onclick: addAllReady }, ready ? `Add all ready (${ready})` : 'All ready added')),
    h('table', null,
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'App'), config.environments.map((e) => h('th', { scope: 'col' }, e.name)), h('th', { scope: 'col' }, 'To ship'), h('th', { scope: 'col' }, h('span', { class: 'sr' }, 'Action')))),
      h('tbody', null, list.filter((r) => FILTERS[view.filter][1](r.status)).flatMap(boardRow))));
}

// ---- release panel
const STATUS = { waiting: 'Waiting', running: 'Shipping', done: 'Shipped', failed: 'Failed', 'not-started': 'Not started' };

function itemText(item) {
  return item.kind === 'config'
    ? [h('strong', null, appById(item.app).name), h('span', { class: 'what' }, `${item.title} (${item.ref})`)]
    : [h('strong', null, appById(item.app).name), h('span', { class: 'what' }, h('code', null, item.from), ' to ', h('code', null, item.to))];
}

function draftItem(item) {
  return h('li', { class: item.on ? '' : 'off' }, h('label', null,
    h('input', { type: 'checkbox', 'data-key': `on-${item.key}`, checked: item.on, onchange: (e) => { item.on = e.target.checked; render(); } }),
    h('span', { class: 'item' }, itemText(item), item.hold ? h('span', { class: 'hold' }, item.hold) : null)));
}
const runItem = (item) => h('li', { class: `is-${item.status}` }, h('span', { class: 'item' }, itemText(item)), h('span', { class: 'state' }, STATUS[item.status]));

function lanesView(lanes, renderItem) {
  return lanes.map((lane) => lane.type === 'tag'
    ? h('div', { class: 'lane' }, h('h3', null, 'On its own, by tag'), h('ul', { class: 'items' }, lane.steps[0].items.map(renderItem)))
    : h('ol', { class: 'lane steps' }, lane.steps.map((s) => h('li', { class: 'step' }, h('h3', null, `Step ${s.step}`), h('ul', { class: 'items' }, s.items.map(renderItem))))));
}

function panel() {
  const title = (text) => h('div', { class: 'card-head' }, h('h2', { id: 'release-title' }, text));
  const shell = (...kids) => h('aside', { class: 'card release', 'aria-labelledby': 'release-title' }, ...kids);

  if (view.run) return shell(title(view.runOf ? `Rolling back release ${view.runOf}` : `Shipping release ${nextId()}`), lanesView(view.run, runItem));

  if (view.result) {
    const { entry } = view.result;
    const items = entry.items;
    const ok = entry.status === 'done';
    const names = (s) => [...new Set(items.filter((i) => i.status === s).map((i) => appById(i.app).name))].join(', ');
    const back = rollbackItems(items);
    const stays = items.filter((i) => i.kind === 'config' && i.status === 'done').map((i) => i.ref).join(', ');
    return shell(title(ok ? `Release ${entry.id} is on ${last.name}` : `Release ${entry.id} stopped`),
      ok ? null : h('div', { class: 'alert' },
        h('p', null, `${names('failed')} failed and stays on the old version.`),
        names('done') ? h('p', null, `Already on the new version: ${names('done')}.`) : null,
        names('not-started') ? h('p', null, `Not started: ${names('not-started')}.`) : null),
      lanesView(view.result.lanes, runItem),
      h('div', { class: 'foot' },
        !ok && back.length ? h('button', { class: 'btn danger', 'data-key': 'undo', onclick: () => startRollback(entry) }, `Roll back ${plural(back.length, 'app')}`) : null,
        h('button', { class: ok ? 'btn primary' : 'btn ghost', 'data-key': 'close', onclick: () => { view.result = null; render(); } }, ok ? 'Start the next release' : 'Keep it and fix forward'),
        !ok && back.length ? h('p', { class: 'quiet' }, `${stays ? `Configuration stays: revert ${stays} in Git. ` : ''}Database migrations are not undone.`) : null));
  }

  const on = draft.filter((i) => i.on);
  // Everything is shown in plan order, held items too, so switching one on never moves the list.
  const lanes = planRelease(config, draft.map((i) => ({ ...i, on: true })));
  const byKey = (i) => draftItem(draft.find((d) => d.key === i.key));
  return shell(title('Next release'),
    draft.length ? lanesView(lanes, byKey) : h('p', { class: 'empty' }, 'Nothing here yet. Add an app from the board.'),
    h('div', { class: 'foot' },
      h('button', { class: 'btn primary big', 'data-key': 'ship', disabled: on.length === 0, onclick: ship }, on.length ? `Ship ${plural(on.length, 'change')} to ${last.name}` : 'Nothing to ship'),
      h('p', { class: 'quiet' }, 'A failed step stops the steps after it.')));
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
const ship = () => run(draft);
function startRollback(entry) {
  view.tab = 'board';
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
  if (!rollbackOf) {
    const shipped = new Set(items.filter((i) => i.status === 'done').map((i) => i.key));
    draft = draft.filter((i) => !shipped.has(i.key));
  }
  view.result = { entry, lanes: view.run };
  view.run = null;
  view.runOf = null;
  view.say = entry.status === 'done' ? `Release ${entry.id} is on ${last.name}` : `Release ${entry.id} stopped`;
}

// ---- history
/** Only the newest version of an app can be rolled back from here: an older entry would undo later releases too. */
const canRollBack = (entry) => {
  const back = rollbackItems(entry.items);
  return back.length > 0 && !entry.rollbackOf && back.every((i) => state.apps[i.app][last.id].version === i.from);
};

function history() {
  return h('section', { class: 'card', 'aria-labelledby': 'history-title' },
    h('div', { class: 'card-head' }, h('h2', { id: 'history-title' }, 'Releases')),
    h('ol', { class: 'history' }, state.history.map((e) => h('li', null,
      h('div', { class: 'h-head' },
        h('strong', null, e.rollbackOf ? `Release ${e.id}, rollback of ${e.rollbackOf}` : `Release ${e.id}`),
        h('span', { class: `state is-${e.status}` }, e.status === 'done' ? 'Shipped' : 'Stopped'),
        h('span', { class: 'quiet' }, `${e.by}, ${ago(e.ago)}`)),
      h('ul', { class: 'items' }, e.items.map(runItem)),
      canRollBack(e) ? h('button', { class: 'btn ghost', 'data-key': `back-${e.id}`, disabled: busy(), onclick: () => startRollback(e) }, `Roll back release ${e.id}`) : null))),
    h('p', { class: 'quiet pad' }, 'A rollback puts the previous versions back. Configuration changes and database migrations stay.'));
}

// ---- page
const TABS = { board: 'Board', history: 'History' };

function render() {
  const key = document.activeElement?.getAttribute?.('data-key');
  document.getElementById('project').textContent = config.title;
  document.getElementById('tabs').replaceChildren(...Object.entries(TABS).map(([id, name]) =>
    h('button', { 'data-key': `tab-${id}`, 'aria-current': view.tab === id ? 'page' : null, onclick: () => { view.tab = id; render(); } }, name)));
  document.getElementById('main').replaceChildren(...(view.tab === 'board' ? [board(), panel()] : [history()]));
  document.getElementById('main').className = view.tab;
  document.getElementById('live').textContent = view.say;
  if (key) document.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
}

document.getElementById('fail').addEventListener('change', (e) => { view.fail = e.target.checked; });
render();
