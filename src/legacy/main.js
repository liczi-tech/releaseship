import { appStatus, deployMode, earlierVersions, finishDeployment, githubSteps, headline, moveBefore, planList, releaseAction, releasesBetween } from '../model.ts';
import { config, state as demo } from '../demo/data.ts';

const PHASES = ['Writing the version', 'Argo CD is syncing', 'Checking health'];
const PHASE_MS = 1300;
const last = config.environments.at(-1);
const first = config.environments[0];
const appById = (id) => config.apps.find((a) => a.id === id);

const state = structuredClone(demo);
/** `list` is what waits for approval (app to version); `batch` is what was approved and how it went. */
const view = { page: 'dashboard', app: null, openedBy: null, find: '', about: '', open: new Set(), list: new Map(), inOrder: false, byHand: false, batch: [], returned: 0, sheet: false, running: new Map(), arrived: null, failNext: false, say: '' };

// ---- small DOM helpers: text always goes in as text, never as HTML
function fill(el, props, kids) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'delay') el.style.animationDelay = v; // a style attribute would be refused by the page's own CSP
    else if (['checked', 'disabled', 'value', 'selected', 'indeterminate'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
const h = (tag, props, ...kids) => fill(document.createElement(tag), props, kids);
const s = (tag, props, ...kids) => fill(document.createElementNS('http://www.w3.org/2000/svg', tag), props, kids);

const GLYPH = { ok: 'M8 12.4l2.8 2.8L16 9.6', bad: 'M9 9l6 6M15 9l-6 6', run: 'M12 16V8.4M8.8 11.4L12 8.2l3.2 3.2', back: 'M15.6 15.4a4 4 0 0 0-3.8-5.6H8.6M10.8 7.4L8.4 9.8l2.4 2.4', none: 'M9 12h6', drift: 'M8 10.2h7.6l-1.8-1.8M16 13.8H8.4l1.8 1.8', build: 'M9.4 9.9a1.3 1.3 0 1 0 0-2.6a1.3 1.3 0 1 0 0 2.6M14.6 9.9a1.3 1.3 0 1 0 0-2.6a1.3 1.3 0 1 0 0 2.6M9.4 16.7a1.3 1.3 0 1 0 0-2.6a1.3 1.3 0 1 0 0 2.6M9.4 9.9v4.2M14.6 9.9c0 2.6-5.2 1.6-5.2 4.2' };
/** The status mark: a hexagon, like the scales of the family logo. The sign inside carries the meaning, colour only helps. */
const mark = (kind, tone = kind) => s('svg', { class: `mark ${tone}`, viewBox: '0 0 24 24', 'aria-hidden': 'true' },
  s('path', { class: 'shape', d: 'M7.5 4h9L21 12l-4.5 8h-9L3 12z' }), s('path', { class: 'glyph', d: GLYPH[kind] }));
const icon = (name, d) => s('svg', { class: `icon ${name}`, viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('path', { d }));
const chevron = () => icon('chevron', 'M4 6l4 4 4-4');
const arrow = () => icon('arrow', 'M2.5 8h10M9 4.5L12.5 8 9 11.5');

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
function ago(min) {
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${plural(Math.floor(min / 60), 'hour')} ago`;
  return `${plural(Math.floor(min / 1440), 'day')} ago`;
}
const cell = (sign, top, bottom, tone = '') => h('div', { class: `cell ${tone}` }, sign, h('div', { class: 'grow' }, h('div', { class: 'top' }, top), bottom ? h('div', { class: 'sub' }, bottom) : null));
const nothing = (text) => h('span', { class: 'sub' }, text);
const count = (n) => h('span', { class: 'n' }, String(n));
const appLink = (app, key) => h('a', { class: 'app-link', href: `#/apps/${encodeURIComponent(app.id)}`, 'data-key': key }, app.name);
const move = (from, to) => h('span', { class: 'move' }, from, arrow(), h('strong', null, to));
const migration = () => h('span', { class: 'tag warn' }, 'Database migration');

const releasesOf = (app) => state.releases[app.id];
const onProd = (app) => state.apps[app.id]?.[last.id];
const inGit = (app) => onProd(app).wanted ?? onProd(app).version;
const running = (app) => view.running.get(app.id);
const queued = (app) => view.batch.some((b) => b.app === app && b.status === 'waiting');
const busy = (app) => Boolean(running(app)) || queued(app);
/** Three segments, one per phase. */
const progress = (run) => h('span', { class: `progress${run.mode === 'rollback' ? ' back' : ''}`, 'aria-hidden': 'true' }, PHASES.map((_, i) => h('span', { class: i < run.phase ? 'done' : i === run.phase ? 'now' : '' })));
const runCell = (run) => cell(mark(run.mode === 'rollback' ? 'back' : 'run', 'run'), run.to, [PHASES[run.phase], progress(run)]);

// ---- the list of what should go to production
const plan = () => planList(config, state, view.list).filter(({ app }) => !busy(app));
function choose(app, version) {
  if (version === null) view.list.delete(app.id); else view.list.set(app.id, version);
  view.say = version === null ? `${app.name} removed from the list` : `${app.name} ${version} added to the list`;
  render();
}
/** Adds a version to the list, or takes it out again. */
const pickButton = (app, version, key, primary = false) => {
  const on = view.list.get(app.id) === version;
  return h('button', { class: `btn ${on ? 'on' : primary ? 'primary' : 'line'}`, 'data-key': key, 'aria-pressed': String(on), disabled: busy(app), 'aria-label': `${on ? 'Remove from the list:' : 'Add to the list:'} ${app.name} ${version}`, onclick: () => choose(app, on ? null : version) }, on ? 'In the list' : primary ? `Add ${version} to the list` : 'Add to the list');
};
const backButton = (app, version, key, pick = false) => h('button', { class: 'btn quiet', 'data-key': key, disabled: busy(app), 'aria-label': `Roll back ${app.name}${pick ? '' : ` to ${version}`}`, onclick: () => ask(app, version, pick) }, 'Roll back…');

// ---- the order: drag the grip, use the arrow keys on it, or press the button that moves an app up
let drag = null;

function moveItem(app, before) {
  const next = moveBefore(view.list, app.id, before);
  if ([...next.keys()].join() !== [...view.list.keys()].join()) {
    view.list = next;
    view.inOrder = true;
    const ids = plan().map((i) => i.app.id);
    view.say = `${app.name} is now ${ids.indexOf(app.id) + 1} of ${ids.length}. Apps deploy in this order.`;
  }
  render();
  document.querySelector(`[data-key="grip-${CSS.escape(app.id)}"]`)?.focus({ preventScroll: true });
}
function moveBy(app, step) {
  const ids = plan().map((i) => i.app.id);
  const to = ids.indexOf(app.id) + step;
  if (to < 0 || to >= ids.length) return;
  moveItem(app, step < 0 ? ids[to] : ids[to + 1] ?? null);
}

/** Pointer events, not HTML drag and drop, because that one does not work on touch screens. */
function startDrag(e, app) {
  if (e.button !== 0 || drag) return;
  const grip = e.currentTarget;
  const row = grip.closest('li');
  const scroller = row.closest('.list-body');
  const rows = [...row.parentElement.children];
  const boxes = rows.map((el) => el.getBoundingClientRect());
  const from = rows.indexOf(row);
  const [startY, startScroll] = [e.clientY, scroller.scrollTop];
  let to = from;
  const onMove = (ev) => {
    const edge = scroller.getBoundingClientRect();
    if (ev.clientY < edge.top + 30) scroller.scrollTop -= 10; else if (ev.clientY > edge.bottom - 30) scroller.scrollTop += 10;
    const shift = Math.max(boxes[0].top - boxes[from].top, Math.min(boxes.at(-1).bottom - boxes[from].bottom, ev.clientY - startY + scroller.scrollTop - startScroll));
    const middle = (i) => boxes[i].top + boxes[i].height / 2;
    const [top, bottom] = [boxes[from].top + shift, boxes[from].bottom + shift];
    to = from;
    while (to > 0 && top < middle(to - 1)) to -= 1;
    while (to === from || to > from) { if (to + 1 < rows.length && bottom > middle(to + 1)) to += 1; else break; }
    rows.forEach((el, i) => {
      const y = i === from ? shift : i >= to && i < from ? boxes[from].height : i > from && i <= to ? -boxes[from].height : 0;
      el.style.transform = y ? `translateY(${y}px)` : '';
    });
  };
  const end = (keep) => {
    removeEventListener('keydown', onKey, true);
    grip.removeEventListener('pointermove', onMove);
    drag = null;
    const others = rows.filter((el) => el !== row).map((el) => el.dataset.app);
    if (keep && to !== from) moveItem(app, others[to] ?? null); else render();
  };
  const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); end(false); } };
  drag = { row };
  row.classList.add('dragged');
  row.parentElement.classList.add('sorting');
  grip.setPointerCapture(e.pointerId);
  grip.addEventListener('pointermove', onMove);
  grip.addEventListener('pointerup', () => { if (drag?.row === row) end(true); }, { once: true });
  grip.addEventListener('pointercancel', () => { if (drag?.row === row) end(false); }, { once: true });
  addEventListener('keydown', onKey, true);
}

function listItem({ app, from, to, releases }, i, all) {
  const many = all.length > 1;
  return h('li', { 'data-app': app.id },
    many ? h('button', { class: 'grip', 'data-key': `grip-${app.id}`, 'aria-label': `Move ${app.name}, ${i + 1} of ${all.length}. Drag, or use the up and down arrow keys.`,
      onpointerdown: (e) => startDrag(e, app), onkeydown: (e) => { const step = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (step && !drag) { e.preventDefault(); moveBy(app, step); } } },
    s('svg', { class: 'dots', viewBox: '0 0 10 16', 'aria-hidden': 'true' }, [3, 8, 13].flatMap((y) => [2.5, 7.5].map((x) => s('circle', { cx: x, cy: y, r: 1.3 })))),
    view.inOrder ? h('span', { class: 'place' }, String(i + 1)) : null) : null,
    h('div', { class: 'grow' }, appLink(app, `list-${app.id}`), h('div', { class: 'sub' }, move(from, to)),
      h('div', { class: 'sub' }, plural(releases.length, 'release'), ' ', releases.some((r) => r.migration) ? migration() : null)),
    many && i > 0 ? h('button', { class: 'remove', 'data-key': `up-${app.id}`, 'aria-label': `Move ${app.name} up`, title: 'Move up', onclick: () => moveBy(app, -1) }, icon('up', 'M8 13V3.5M4 7l4-4 4 4')) : null,
    h('button', { class: 'remove', 'data-key': `remove-${app.id}`, 'aria-label': `Remove ${app.name}`, title: 'Remove', onclick: () => choose(app, null) }, icon('cross', 'M4 4l8 8M12 4l-8 8')));
}

function batchItem({ app, from, to, status }) {
  const run = running(app);
  const failed = status === 'failed';
  const text = { waiting: 'Waits for its turn', failed: `Failed. ${from} still runs.`, done: `Runs on ${last.name}` }[status];
  return h('li', null, mark({ running: 'run', waiting: 'none', failed: 'bad', done: 'ok' }[status]),
    h('div', { class: 'grow' }, appLink(app, `batch-${app.id}`), h('div', { class: 'sub' }, move(from, to)),
      status === 'running' && run ? h('div', { class: 'sub' }, PHASES[run.phase], progress(run)) : h('div', { class: `sub ${failed ? 'alarm' : ''}` }, text)),
    failed && onProd(app).wanted === to && !run ? h('button', { class: 'btn quiet', 'data-key': `fix-${app.id}`, onclick: () => ask(app, onProd(app).version) }, 'Put back…') : null);
}

function listPanel() {
  const items = plan();
  const going = view.batch.some((b) => b.status === 'running' || b.status === 'waiting');
  const order = (yes, key, text) => h('button', { 'data-key': key, 'aria-pressed': String(view.inOrder === yes), onclick: () => { view.inOrder = yes; render(); } }, text);
  return h('aside', { class: `list card${view.sheet ? ' open' : ''}${items.length || view.batch.length ? '' : ' empty'}`, 'aria-labelledby': 'list-title' },
    h('div', { class: 'list-head' }, h('h2', { id: 'list-title' }, 'To deploy', count(items.length)),
      h('button', { class: 'btn line review', 'data-key': 'review', 'aria-expanded': String(view.sheet), onclick: () => { view.sheet = !view.sheet; render(); } }, view.sheet ? 'Close' : items.length ? 'Review' : 'Show')),
    h('div', { class: 'list-body' },
      view.batch.length ? h('section', null, h('div', { class: 'list-sub' }, h('h3', null, going ? 'Deploying' : 'Finished'),
        going ? null : h('button', { class: 'link', 'data-key': 'clear', onclick: () => { view.batch = []; view.returned = 0; view.sheet = false; render(); } }, 'Clear')), h('ul', null, view.batch.map(batchItem)),
      view.returned ? h('p', { class: 'advice warn' }, `${plural(view.returned, 'app')} after it did not start and ${view.returned === 1 ? 'is' : 'are'} back in the list.`) : null) : null,
      items.length ? h(view.inOrder ? 'ol' : 'ul', { class: 'chosen' }, items.map(listItem)) : view.batch.length ? null : h('p', { class: 'sub' }, `Nothing chosen yet. Add apps here, then approve them together. Nothing goes to ${last.name} before that.`)),
    items.length ? h('div', { class: 'list-foot' },
      items.length > 1 ? h('div', { class: 'themes two', role: 'group', 'aria-label': 'How to deploy' }, order(false, 'order-off', 'All at once'), order(true, 'order-on', 'In this order')) : null,
      h('button', { class: 'btn primary', 'data-key': 'approve', onclick: approve }, `Approve and deploy ${plural(items.length, 'app')}`),
      items.length > 1 ? h('p', { class: 'sub' }, view.inOrder ? 'Each app starts when the one above it is healthy. If one fails, the rest does not start.' : 'All start together. If one fails, the others carry on. Drag to set an order.') : null,
      byHand(items)) : null);
}

/** The board is only a second way in, so it always shows the first one. */
const byHand = (items, steps = githubSteps(config, items, view.inOrder)) => h('details', { open: view.byHand, ontoggle: (e) => { view.byHand = e.target.open; } },
  h('summary', { 'data-key': 'by-hand' }, 'Do it in GitHub instead'),
  steps.map((step) => h('div', { class: 'by-hand' }, h('div', { class: 'sub' }, step.tag ? `Push this tag to ${step.repo}` : `${step.repo}, Actions, ${step.workflow}, Run workflow`),
    h('code', null, step.tag ?? step.several), step.inOrder ? h('div', { class: 'sub' }, 'and tick “One after another”') : null)),
  view.inOrder && steps.length > 1 ? h('p', { class: 'sub' }, 'These do not wait for each other. Start each one when the one before it is done.') : null);

function approve() {
  const items = plan();
  const ids = new Set(items.map(({ app }) => app.id));
  const queue = view.inOrder && items.length > 1 ? {} : null;
  view.batch = [...items.map((i) => ({ ...i, status: queue ? 'waiting' : 'running', queue })), ...view.batch.filter((b) => (b.status === 'running' || b.status === 'waiting') && !ids.has(b.app.id))];
  view.returned = 0;
  view.list.clear();
  if (queue) startNext(queue);
  else for (const { app, to } of items) start(app, to, 'deploy', null);
}

/** Checked again right before its turn: the world may have changed while it waited. */
function startNext(queue) {
  const next = view.batch.find((b) => b.queue === queue && b.status === 'waiting');
  if (!next) return;
  if (running(next.app) || releaseAction(config, next.app, state, next.to).action !== 'deploy') { stopQueue(queue); return; }
  next.status = 'running';
  start(next.app, next.to, 'deploy', null);
}

function stopQueue(queue) {
  const rest = view.batch.filter((b) => b.queue === queue && b.status === 'waiting');
  view.batch = view.batch.filter((b) => !rest.includes(b));
  view.list = new Map([...rest.map((b) => [b.app.id, b.to]), ...view.list]);
  view.returned = rest.length;
}

// ---- dashboard: what runs where, one row per app
const WHY = {
  unhealthy: (st, app) => `${st.to} is not healthy on ${config.environments.filter((e) => e.id in app.versions).at(-2).name}`,
  'not-tested': (st) => `${st.to} was not tested`,
  blocked: (st) => `${st.to} is blocked`,
  failed: (st) => `${st.to} did not start`,
  drift: () => 'The cluster differs from Git',
  unknown: () => 'No version found',
};
const GROUPS = [
  { id: 'ready', name: `Ready for ${last.name}`, has: (st) => st.kind === 'ready' },
  { id: 'attention', name: 'Needs attention', has: (st) => st.kind in WHY },
  { id: 'same', name: 'Up to date', has: (st) => st.kind === 'same' },
  { id: 'other', name: `Not shipped to ${last.name}`, has: (st) => st.kind === 'not-shipped' },
];

function envCell(app, env, st) {
  if (!(env.id in app.versions)) return nothing('Not used');
  const here = state.apps[app.id][env.id];
  const run = env === last ? running(app) : null;
  if (run) return runCell(run);
  if (env === last && queued(app)) return cell(mark('none'), here.version, 'Waits for its turn');
  if (here.wanted) return cell(mark('bad'), here.version, `${here.wanted} failed`, 'alarm');
  if (here.health !== 'healthy') return cell(mark('bad'), here.version, 'Not healthy', 'alarm');
  if (here.sync === 'out') return cell(mark('drift'), here.version, 'Out of sync', 'caution');
  return cell(mark('ok', env === last && st.waiting ? 'before' : 'ok'), here.version, ago(here.ago));
}

const tick = (key, label, on, some, change) => h('label', { class: 'tick' }, h('input', { type: 'checkbox', 'data-key': key, 'aria-label': label, checked: on, indeterminate: some && !on, onchange: (e) => change(e.target.checked) }));

function appRow({ app, st }) {
  const ready = st.kind === 'ready';
  const on = view.list.has(app.id);
  const waiting = st.waiting ? releasesBetween(releasesOf(app), onProd(app).version, st.to) : [];
  const open = view.open.has(app.id) && waiting.length > 0;
  const news = !waiting.length ? h('span', { class: `sub ${st.kind === 'drift' ? 'caution' : 'alarm'}` }, st.kind in WHY ? WHY[st.kind](st, app) : '')
    : h('button', { class: 'news', 'data-key': `open-${app.id}`, 'aria-expanded': String(open), 'aria-controls': `news-${app.id}`, onclick: () => { if (!view.open.delete(app.id)) view.open.add(app.id); render(); } },
      h('span', { class: 'grow' }, h('span', { class: 'top' }, plural(waiting.length, 'release')), h('span', { class: `sub ${ready ? '' : 'alarm'}` }, ready ? headline(waiting).title : WHY[st.kind](st, app))), chevron());
  return [
    h('tr', { class: on ? 'picked' : '' },
      h('td', { class: 'pick' }, ready && !busy(app) ? tick(`pick-${app.id}`, `Add ${app.name} ${st.to} to the list`, on, false, (yes) => choose(app, yes ? st.to : null)) : null),
      h('th', { scope: 'row' }, appLink(app, `app-${app.id}`), st.direct ? h('span', { class: 'sub' }, 'No test environment') : null),
      config.environments.map((env) => h('td', { 'data-label': env.name }, envCell(app, env, st))),
      h('td', { class: 'what' }, news)),
    open ? h('tr', { class: `more${on ? ' picked' : ''}`, id: `news-${app.id}` }, h('td', { class: 'pick' }), h('td', { colspan: String(config.environments.length + 2) },
      h('ul', { class: 'releases' }, waiting.map((r) => h('li', null, h('strong', null, r.version), h('span', null, r.title, r.migration ? migration() : null), h('span', { class: 'sub' }, `${r.by}, ${ago(r.ago)}`)))))) : null,
  ];
}

function envHead(env, all) {
  const here = all.filter(({ app }) => env.id in app.versions).map(({ app }) => state.apps[app.id][env.id]);
  const sick = here.filter((x) => x.health !== 'healthy' || x.wanted).length;
  return h('th', { scope: 'col' }, h('span', { class: 'top' }, env.name), h('span', { class: `sub ${sick ? 'alarm' : ''}` }, sick ? `${sick} of ${here.length} need${sick === 1 ? 's' : ''} help` : `${here.length} healthy`));
}

function dashboard() {
  const all = config.apps.map((app) => ({ app, st: appStatus(config, app, state) }));
  const shown = all.filter(({ app }) => app.name.toLowerCase().includes(view.find.trim().toLowerCase()));
  const group = ({ id, name, has }) => {
    const mine = shown.filter(({ st }) => has(st));
    if (mine.length === 0) return null;
    const free = id === 'ready' ? mine.filter(({ app }) => !busy(app)) : [];
    const on = free.filter(({ app }) => view.list.has(app.id)).length;
    return h('tbody', null, h('tr', { class: 'group' },
      h('td', { class: 'pick' }, free.length ? tick('pick-all', 'Add everything that is ready to the list', on === free.length, on > 0, (yes) => { for (const { app, st } of free) if (yes) view.list.set(app.id, view.list.get(app.id) ?? st.to); else view.list.delete(app.id); render(); }) : null),
      h('th', { scope: 'rowgroup', colspan: String(config.environments.length + 2) }, name, count(mine.length))), mine.map(appRow));
  };
  return [
    h('div', { class: 'title' }, h('h1', { id: 'page-title', tabindex: '-1' }, config.title),
      h('input', { type: 'search', 'data-key': 'find', placeholder: 'Find an app', 'aria-label': 'Find an app', value: view.find, oninput: (e) => { view.find = e.target.value; render(); } })),
    h('div', { class: 'card' }, shown.length === 0 ? h('p', { class: 'pad sub' }, 'No app matches.') : h('table', { class: 'matrix' },
      h('thead', null, h('tr', null, h('td', { class: 'pick' }), h('th', { scope: 'col' }, h('span', { class: 'top' }, 'App')), config.environments.map((e) => envHead(e, all)), h('th', { scope: 'col' }, h('span', { class: 'top' }, `Waiting for ${last.name}`)))),
      GROUPS.map(group))),
  ];
}

// ---- one app: the way of a version from the build to production, then a row per release
/** The page is drawn again at every phase, so the light takes its place from the clock and does not start over. */
const LIGHT_MS = 1300;
const wire = (kind, text) => h('li', { class: `wire ${kind}` }, h('span', { class: 'line' }, kind.startsWith('run') ? [0, LIGHT_MS / 2].map((shift) => h('i', { delay: `-${Math.round((performance.now() + shift) % LIGHT_MS)}ms` })) : null), h('span', { class: 'label' }, text));

function wireToProduction(app, st) {
  const run = running(app);
  if (run) return run.mode === 'rollback' ? wire('run back', 'Going back') : wire('run', 'Deploying');
  if (st.kind === 'ready') return wire('wait', `Manual, ${st.waiting} waiting`);
  if (st.kind === 'same' || st.kind === 'drift') return wire('ok', 'Manual');
  return wire('stop', 'Manual, stopped');
}

function stage(app, env, st) {
  const here = state.apps[app.id][env.id];
  const run = env === last ? running(app) : null;
  const well = here.health === 'healthy' && !here.wanted;
  const drift = here.sync === 'out';
  const back = env === last && !run ? earlierVersions(config, app, state) : [];
  return h('li', { class: `stage card${env === last && view.arrived === app.id ? ' arrived' : ''}` },
    run ? mark(run.mode === 'rollback' ? 'back' : 'run', 'run') : mark(!well ? 'bad' : drift ? 'drift' : 'ok'),
    h('div', { class: 'grow' }, h('h2', null, env.name), h('p', { class: 'version' }, here.version),
      run ? h('p', { class: 'sub' }, `To ${run.to}. ${PHASES[run.phase]}`, progress(run))
        : here.wanted ? h('p', { class: 'sub alarm' }, `${here.wanted} failed. ${here.version} still runs.`)
          : h('p', { class: `sub ${!well ? 'alarm' : drift ? 'caution' : ''}` }, `${well ? 'Healthy' : 'Not healthy'}, ${drift ? 'out of sync' : 'in sync'}, ${ago(here.ago)}`)),
    back.length ? backButton(app, back[0], 'back-card', true) : null);
}

function flow(app, st) {
  const newest = releasesOf(app)[0];
  const envs = config.environments.filter((e) => e.id in app.versions);
  return h('ul', { class: `flow stages-${envs.length + 1}`, 'aria-label': `The way to ${last.name}` },
    h('li', { class: 'stage card' }, mark('build'), h('div', { class: 'grow' }, h('h2', null, 'Build'), h('p', { class: 'version' }, newest.version), h('p', { class: 'sub' }, h('code', null, newest.sha)))),
    envs.map((env) => [env === last ? wireToProduction(app, st) : wire(state.apps[app.id][env.id].version === newest.version ? 'ok' : 'wait', 'Automatic'), stage(app, env, st)]));
}

const lastTo = (app, version) => state.deployments.find((d) => d.app === app.id && d.to === version);
/** How strong the green is: what runs now, the one before it, everything older. */
const strength = (n) => (n === 0 ? 'ok' : n === 1 ? 'before' : 'old');
const withAction = (what, button) => h('div', { class: 'with-action' }, what, button);

function prodCell(app, r, earlier) {
  const run = running(app);
  const here = onProd(app);
  const key = `${app.id}@${r.version}`;
  if (run?.to === r.version) return runCell(run);
  if (here.version === r.version) return here.sync === 'out' ? cell(mark('drift'), 'Running now', 'Out of sync', 'caution') : cell(mark('ok'), 'Running now', ago(here.ago));
  const { action, why } = releaseAction(config, app, state, r.version);
  const past = lastTo(app, r.version);
  if (state.blocked[key]) return withAction(cell(mark('none'), 'Blocked', state.blocked[key]), h('button', { class: 'btn quiet', 'data-key': `unblock-${r.version}`, 'aria-label': `Unblock ${r.version}`, onclick: () => { delete state.blocked[key]; view.say = `${app.name} ${r.version} is no longer blocked`; render(); } }, 'Unblock'));
  const button = action === 'deploy' ? pickButton(app, r.version, `act-${r.version}`) : action === 'rollback' ? backButton(app, r.version, `act-${r.version}`)
    : action === 'redeploy' ? h('button', { class: 'btn quiet', 'data-key': `act-${r.version}`, disabled: Boolean(run), onclick: () => ask(app, r.version) }, 'Try again…') : null;
  if (past?.status === 'failed') return withAction(cell(mark('bad'), 'Failed', ago(past.ago), 'alarm'), button);
  if (action === 'rollback') return withAction(cell(mark('ok', strength(1 + earlier.indexOf(r.version))), past ? ago(past.ago) : 'Ran before', past ? `by ${past.by}` : null), button);
  if (action) return button;
  if (why === 'unhealthy') return nothing('Has to be healthy on test first');
  if (why === 'never-ran') {
    const later = releasesOf(app).slice(0, releasesOf(app).indexOf(r)).reverse().find((x) => x.version === here.version || lastTo(app, x.version)?.status === 'done');
    return nothing(later ? `Went out with ${later.version}` : 'Never shipped');
  }
  return nothing('Not shipped');
}

function appPage(app) {
  const st = appStatus(config, app, state);
  const releases = releasesOf(app);
  const tested = first !== last && first.id in app.versions;
  const ships = last.id in app.versions;
  const earlier = ships ? earlierVersions(config, app, state) : [];
  const here = ships ? onProd(app) : null;
  const onTest = (r, i) => {
    const now = state.apps[app.id][first.id];
    const sick = now.version === r.version && now.health !== 'healthy';
    return cell(mark(sick ? 'bad' : 'ok', sick ? 'bad' : strength(i)), ago(r.ago), sick ? 'Not healthy' : null, sick ? 'alarm' : '');
  };
  const notice = (tone, title, text, button) => h('div', { class: `alert ${tone}` }, h('div', { class: 'grow' }, h('p', { class: 'top' }, title), h('p', null, text)), button);
  return [
    h('div', { class: 'title' }, h('div', null,
      h('a', { class: 'back', href: view.page === 'deployments' ? '#/deployments' : '#/', 'data-key': 'back' }, view.page === 'deployments' ? 'Deployments' : 'Dashboard'),
      h('h1', { id: 'page-title', tabindex: '-1' }, app.name), h('p', { class: 'sub' }, app.paths ? `${app.repo}: ${app.paths.join(', ')}` : app.repo)),
    st.kind === 'ready' && !busy(app) ? pickButton(app, st.to, 'add', true) : null),
    here?.wanted && !running(app) ? notice('', `${here.wanted} did not start on ${last.name}`, `${here.version} still runs, but Git asks for ${here.wanted}. Put ${here.version} back, or fix it and deploy a new release.`,
      h('button', { class: 'btn danger', 'data-key': 'put-back', onclick: () => ask(app, here.version) }, `Back to ${here.version}…`)) : null,
    st.kind === 'drift' && !running(app) ? notice('soft', `${last.name} differs from Git`, `Git says ${here.version}, but Argo CD found something else in the cluster. Syncing again puts back what Git says.`,
      h('button', { class: 'btn quiet', 'data-key': 'resync', onclick: () => ask(app, here.version) }, 'Sync again…')) : null,
    flow(app, st),
    h('div', { class: 'card' }, h('table', { class: 'versions' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, h('span', { class: 'top' }, 'Release')), tested ? h('th', { scope: 'col' }, h('span', { class: 'top' }, first.name)) : null, h('th', { scope: 'col' }, h('span', { class: 'top' }, last.name)))),
      h('tbody', null, releases.map((r, i) => h('tr', { class: view.list.get(app.id) === r.version ? 'picked' : here?.version === r.version ? 'now' : '' },
        h('th', { scope: 'row' }, h('span', { class: 'top' }, r.version), h('span', { class: 'change' }, r.title, r.migration ? migration() : null), h('span', { class: 'sub' }, h('code', null, r.sha), ` ${r.by}`)),
        tested ? h('td', { 'data-label': first.name }, onTest(r, i)) : null,
        h('td', { 'data-label': last.name }, ships ? prodCell(app, r, earlier) : nothing('Not shipped here'))))))),
  ];
}

// ---- deployments: every app in one list, each line on its own
function deployments() {
  const verb = { deploy: 'Deployed', rollback: 'Rolled back', redeploy: 'Synced again' };
  return [
    h('div', { class: 'title' }, h('div', null, h('h1', { id: 'page-title', tabindex: '-1' }, 'Deployments'), h('p', { class: 'sub' }, `What went to ${last.name}, and who sent it`)),
      h('select', { 'data-key': 'about', 'aria-label': 'App', onchange: (e) => { view.about = e.target.value; render(); } }, h('option', { value: '' }, 'All apps'),
        config.apps.filter((a) => last.id in a.versions).map((a) => h('option', { value: a.id, selected: view.about === a.id }, a.name)))),
    h('ol', { class: 'card log' },
      [...view.running].map(([id, run]) => h('li', null, cell(mark('run'), `${appById(id).name} ${run.to}`, [PHASES[run.phase], progress(run)]))),
      state.deployments.filter((d) => !view.about || d.app === view.about).map((d) => {
        const app = appById(d.app);
        const failed = d.status === 'failed';
        const live = !failed && onProd(app).version === d.to && !onProd(app).wanted && state.deployments.find((x) => x.app === d.app) === d;
        const back = live && !running(app) ? earlierVersions(config, app, state)[0] : null;
        const kind = failed ? 'bad' : d.mode === 'rollback' ? 'back' : 'ok';
        return h('li', null, cell(mark(kind, kind === 'ok' && !live ? 'before' : kind), [appLink(app, `log-${d.id}`), ` ${d.to}`, live ? h('span', { class: 'tag live' }, 'Running now') : null],
          `${failed ? 'Failed' : verb[d.mode]}, was ${d.from}. ${d.by}, ${ago(d.ago)}`, failed ? 'alarm' : ''), back ? backButton(app, back, `undo-${d.id}`) : null);
      })),
  ];
}

// ---- the question before a rollback or another sync
const dialog = document.getElementById('ask');

function ask(app, version, pick = false) {
  const from = inGit(app);
  const mode = deployMode(releasesOf(app), from, version);
  const back = mode === 'rollback';
  const sync = !back && !onProd(app).wanted;
  const moved = releasesBetween(releasesOf(app), from, version) ?? [];
  const risky = moved.filter((r) => r.migration).map((r) => r.version);
  const options = back ? earlierVersions(config, app, state) : [];
  const close = () => dialog.close();
  dialog.replaceChildren(h('form', { method: 'dialog', onsubmit: (e) => {
    e.preventDefault();
    const why = back && e.target.elements.block.checked ? e.target.elements.why.value.trim() || 'Rolled back' : null;
    close();
    start(app, version, mode, why ? { version: from, why } : null);
  } },
  h('h2', { id: 'ask-title' }, back ? `Roll back ${app.name}` : `${sync ? 'Sync' : 'Deploy'} ${app.name} again`),
  h('div', { class: 'change-box' }, h('div', null, h('span', { class: 'sub' }, onProd(app).wanted ? 'Git asks for' : `${last.name} now`), h('strong', null, from)), arrow(),
    h('div', null, h('span', { class: 'sub' }, back ? 'Back to' : 'After'), options.length > 1
      ? h('select', { 'aria-label': 'Version to go back to', onchange: (e) => ask(app, e.target.value, true) }, options.map((v) => h('option', { value: v, selected: v === version }, v))) : h('strong', null, version))),
  back ? [h('h3', null, `Takes back ${plural(moved.length, 'release')}`), h('ul', { class: 'releases' }, moved.map((r) => h('li', null, h('strong', null, r.version), h('span', null, r.title, r.migration ? migration() : null)))),
    h('p', { class: `advice ${risky.length ? 'warn' : ''}` }, risky.length ? `The database stays as it is. The migration from ${risky.join(' and ')} is not undone, so check that ${version} works with it.` : 'No database migration in between.'),
    h('div', { class: 'block' }, h('label', null, h('input', { type: 'checkbox', name: 'block', checked: true }), `Block ${from}, so nobody deploys it again by accident`),
      h('input', { type: 'text', name: 'why', placeholder: 'Reason (optional)', 'aria-label': 'Reason for blocking', maxlength: '80' }))] : null,
  sync ? h('p', { class: 'advice warn' }, 'Changes made by hand in the cluster will be lost.') : null,
  h('p', { class: 'sub' }, `Only ${app.name} changes. Other apps stay on their versions.`),
  h('div', { class: 'buttons' }, h('button', { type: 'button', class: 'btn quiet', onclick: close }, 'Cancel'),
    h('button', { type: 'submit', class: `btn ${back ? 'danger' : 'primary'}` }, back ? `Roll back to ${version}` : sync ? `Sync ${version} again` : `Deploy ${version} again`))));
  if (!dialog.open) dialog.showModal();
  dialog.querySelector(pick && options.length > 1 ? 'select' : '[type=submit]').focus();
}

// ---- a deployment (simulated). Apps move side by side, none waits for another.
function start(app, to, mode, block) {
  const fail = view.failNext;
  view.failNext = false;
  document.getElementById('fail').checked = false;
  view.list.delete(app.id);
  if (mode !== 'deploy') view.batch = view.batch.filter((b) => b.app !== app);
  view.running.set(app.id, { to, mode, phase: 0 });
  view.say = `${mode === 'rollback' ? 'Rolling back' : 'Deploying'} ${app.name} to ${to}`;
  render();
  const timer = setInterval(() => {
    const run = view.running.get(app.id);
    run.phase += 1;
    if (run.phase === PHASES.length) {
      clearInterval(timer);
      view.running.delete(app.id);
      finishDeployment(state, last.id, { app: app.id, to, by: 'You' }, !fail);
      if (block && !fail) state.blocked[`${app.id}@${block.version}`] = block.why;
      const mine = view.batch.find((b) => b.app === app);
      if (mine) mine.status = fail ? 'failed' : 'done';
      view.say = fail ? `${app.name} ${to} failed` : `${app.name} ${to} runs on ${last.name}`;
      if (!mine) toast(view.say, fail);
      view.arrived = fail ? null : app.id;
      if (mine?.queue) {
        const result = view.say;
        if (fail) stopQueue(mine.queue); else startNext(mine.queue);
        if (view.say !== result) view.say = `${result}. ${view.say}`;
      }
    }
    render();
    view.arrived = null;
  }, PHASE_MS);
}

function toast(text, bad) {
  const box = document.getElementById('toast');
  box.replaceChildren(mark(bad ? 'bad' : 'ok'), text);
  box.classList.add('on');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.remove('on'), 4000);
}

// ---- page
function navigation() {
  const link = (href, key, here, ...kids) => h('a', { href, 'data-key': key, 'aria-current': here ? 'page' : null }, ...kids);
  const dot = (app) => { const { kind } = appStatus(config, app, state); return kind === 'ready' ? ['new', 'has releases waiting'] : kind === 'drift' ? ['odd', 'needs attention'] : kind in WHY ? ['bad', 'needs attention'] : ['', '']; };
  return [
    h('div', { class: 'views' }, link('#/', 'nav-dashboard', !view.app && view.page === 'dashboard', 'Dashboard'), link('#/deployments', 'nav-deployments', !view.app && view.page === 'deployments', 'Deployments')),
    [...new Set(config.apps.map((a) => a.group ?? 'Apps'))].map((g) => h('div', { class: 'nav-apps' }, h('h2', null, g), config.apps.filter((a) => (a.group ?? 'Apps') === g).map((a) => {
      const [tone, say] = dot(a);
      return link(`#/apps/${encodeURIComponent(a.id)}`, `nav-${a.id}`, view.app === a, h('span', { class: `dot ${tone}` }), a.name, say ? h('span', { class: 'sr' }, `, ${say}`) : null);
    }))),
  ];
}

function render() {
  if (drag) return; // the page is drawn again as soon as the dragged app is dropped
  const focused = document.activeElement;
  const key = focused?.getAttribute?.('data-key');
  const caret = key === 'find' ? focused.selectionStart : null;
  const scrolled = document.querySelector('.list-body')?.scrollTop ?? 0;
  document.getElementById('nav').replaceChildren(...navigation().flat(Infinity));
  const page = view.app ? appPage(view.app) : view.page === 'deployments' ? deployments() : dashboard();
  document.getElementById('main').replaceChildren(h('div', { class: 'content' }, page), listPanel());
  document.querySelector('.list-body').scrollTop = scrolled;
  document.getElementById('live').textContent = view.say;
  if (key && !dialog.open) {
    const again = document.querySelector(`[data-key="${CSS.escape(key)}"]`);
    again?.focus({ preventScroll: true });
    if (caret !== null) again?.setSelectionRange(caret, caret);
  }
}

/** #/deployments and #/apps/checkout are addresses, so Back works and a link to an app can be shared. */
function route() {
  const id = /^#\/apps\/(.+)$/.exec(location.hash)?.[1];
  const [fromApp, fromPage] = [view.app, view.page];
  const key = document.activeElement?.getAttribute('data-key');
  view.app = id ? appById(decodeURIComponent(id)) ?? null : null;
  if (!view.app) view.page = location.hash === '#/deployments' ? 'deployments' : 'dashboard';
  else if (!fromApp) view.openedBy = key;
  document.title = `${view.app?.name ?? (view.page === 'deployments' ? 'Deployments' : config.title)}, ReleaseShip demo`;
  if (dialog.open) dialog.close();
  view.sheet = false;
  render();
  if (view.app === fromApp && view.page === fromPage) return;
  scrollTo(0, 0);
  const opener = fromApp && !view.app && view.openedBy ? document.querySelector(`[data-key="${CSS.escape(view.openedBy)}"]`) : null;
  (opener ?? document.getElementById('page-title')).focus();
}

// ---- light, dark, or whatever the system says
const themes = document.querySelectorAll('[data-set-theme]');
function showTheme() {
  const now = document.documentElement.dataset.theme ?? 'auto';
  for (const b of themes) b.setAttribute('aria-pressed', String(b.dataset.setTheme === now));
}
for (const b of themes) {
  b.addEventListener('click', () => {
    const to = b.dataset.setTheme;
    if (to === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = to;
    try { localStorage.setItem('theme', to); } catch { /* storage is off: the choice lasts until the page closes */ }
    showTheme();
  });
}
showTheme();

document.getElementById('fail').addEventListener('change', (e) => { view.failNext = e.target.checked; });
document.querySelector('.skip').addEventListener('click', (e) => { e.preventDefault(); document.getElementById('main').focus(); });
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
addEventListener('hashchange', route);
route();
