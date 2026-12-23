import { appStatus, deployMode, earlierVersions, finishDeployment, releaseAction, releasesBetween } from './model.js';
import { config, state as demo } from './demo.js';

const PHASES = ['Writing the version', 'Argo CD is syncing', 'Checking health'];
const PHASE_MS = 1300;
const last = config.environments.at(-1);
const appById = (id) => config.apps.find((a) => a.id === id);
const envName = (id) => config.environments.find((e) => e.id === id).name;

const state = structuredClone(demo);
const view = { page: 'dashboard', app: null, openedBy: null, only: 'all', find: '', about: '', open: new Set(), running: new Map(), arrived: null, failNext: false, say: '' };

// ---- small DOM helpers: text always goes in as text, never as HTML
function fill(el, props, kids) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'delay') el.style.animationDelay = v; // a style attribute would be refused by the page's own CSP
    else if (k === 'checked' || k === 'disabled' || k === 'value' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
const h = (tag, props, ...kids) => fill(document.createElement(tag), props, kids);
const s = (tag, props, ...kids) => fill(document.createElementNS('http://www.w3.org/2000/svg', tag), props, kids);

const GLYPH = { ok: 'M8 12.4l2.8 2.8L16 9.6', bad: 'M9 9l6 6M15 9l-6 6', run: 'M12 16V8.4M8.8 11.4L12 8.2l3.2 3.2', back: 'M15.6 15.4a4 4 0 0 0-3.8-5.6H8.6M10.8 7.4L8.4 9.8l2.4 2.4', none: 'M9 12h6', build: 'M9.4 9.9a1.3 1.3 0 1 0 0-2.6a1.3 1.3 0 1 0 0 2.6M14.6 9.9a1.3 1.3 0 1 0 0-2.6a1.3 1.3 0 1 0 0 2.6M9.4 16.7a1.3 1.3 0 1 0 0-2.6a1.3 1.3 0 1 0 0 2.6M9.4 9.9v4.2M14.6 9.9c0 2.6-5.2 1.6-5.2 4.2' };
/** The status mark: a hexagon, like the scales of the family logo. The sign inside carries the meaning, colour only helps. */
const mark = (kind, tone = kind) => s('svg', { class: `mark ${tone}`, viewBox: '0 0 24 24', 'aria-hidden': 'true' },
  s('path', { class: 'shape', d: 'M7.5 4h9L21 12l-4.5 8h-9L3 12z' }), s('path', { class: 'glyph', d: GLYPH[kind] }));

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
function ago(min) {
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${plural(Math.floor(min / 60), 'hour')} ago`;
  return `${plural(Math.floor(min / 1440), 'day')} ago`;
}
const cell = (icon, top, bottom, tone = '') => h('div', { class: `cell ${tone}` }, icon, h('div', null, h('div', { class: 'top' }, top), bottom ? h('div', { class: 'sub' }, bottom) : null));
const nothing = (text) => h('span', { class: 'nothing' }, text);
const releasesOf = (app) => state.releases[app.id];
const onProd = (app) => state.apps[app.id]?.[last.id];
const inGit = (app) => onProd(app).wanted ?? onProd(app).version;
const running = (app) => view.running.get(app.id);
/** Three segments, one per phase; a light runs through the one that is under way. */
const progress = (run) => h('span', { class: `progress${run.mode === 'rollback' ? ' back' : ''}`, 'aria-hidden': 'true' }, PHASES.map((_, i) => h('span', { class: i < run.phase ? 'done' : i === run.phase ? 'now' : '' })));
const runCell = (run) => cell(mark(run.mode === 'rollback' ? 'back' : 'run', 'run'), run.to, [PHASES[run.phase], progress(run)]);

const act = (app, version, action, key) => h('button', {
  class: `btn ${action === 'rollback' ? 'quiet' : 'line'}`, 'data-key': key, disabled: Boolean(running(app)),
  'aria-label': `${action === 'rollback' ? `Roll back ${app.name} to` : `Deploy ${app.name}`} ${version}`, onclick: () => ask(app, version),
}, action === 'rollback' ? 'Roll back…' : action === 'redeploy' ? 'Try again…' : 'Deploy…');

// ---- dashboard: one row per app, one column per environment
const WHY = {
  unhealthy: (st, app) => `${st.to} is not healthy on ${envName(config.environments.map((e) => e.id).filter((id) => id in app.versions).at(-2))}`,
  blocked: (st) => `${st.to} is blocked`,
  failed: (st) => `${st.to} failed on ${last.name}`,
  unknown: () => 'No version found',
};
const FILTERS = {
  all: ['All', () => true],
  ready: ['To deploy', (st) => st.kind === 'ready'],
  attention: ['Needs attention', (st) => st.kind in WHY],
};

function dashboardCell(app, env, st) {
  if (!(env.id in app.versions)) return nothing(env === last ? 'Not shipped here' : 'Not used');
  const here = state.apps[app.id][env.id];
  if (env !== last) return cell(mark(here.health === 'healthy' ? 'ok' : 'bad'), here.version, here.health === 'healthy' ? ago(here.ago) : 'Not healthy', here.health === 'healthy' ? '' : 'alarm');
  if (running(app)) return runCell(running(app));
  return h('div', { class: 'with-action' }, cell(mark('ok'), here.version, ago(here.ago)),
    st.kind === 'ready' ? h('button', { class: 'btn line', 'data-key': `deploy-${app.id}`, 'aria-label': `Deploy ${app.name} ${st.to}`, onclick: () => ask(app, st.to) }, 'Deploy…') : null);
}

function appRow({ app, st }) {
  const note = st.kind in WHY ? h('span', { class: 'sub alarm' }, WHY[st.kind](st, app))
    : st.kind === 'ready' ? h('span', { class: 'sub' }, `${plural(st.waiting, 'release')} waiting${st.direct ? ', no test environment' : ''}`) : null;
  return h('tr', null,
    h('th', { scope: 'row' }, h('a', { class: 'app-link', href: `#/apps/${encodeURIComponent(app.id)}`, 'data-key': `app-${app.id}` }, app.name), note),
    config.environments.map((env) => h('td', { 'data-label': env.name }, dashboardCell(app, env, st))));
}

function dashboard() {
  const all = config.apps.map((app) => ({ app, st: appStatus(config, app, state) }));
  const shown = all.filter(({ app, st }) => FILTERS[view.only][1](st) && app.name.toLowerCase().includes(view.find.trim().toLowerCase()));
  const groups = [...new Set(config.apps.map((a) => a.group ?? 'Apps'))];
  return [
    h('div', { class: 'title' }, h('h1', { id: 'page-title', tabindex: '-1' }, config.title)),
    h('div', { class: 'tools' },
      h('input', { type: 'search', 'data-key': 'find', placeholder: 'Find an app', 'aria-label': 'Find an app', value: view.find, oninput: (e) => { view.find = e.target.value; render(); } }),
      h('div', { class: 'filters', role: 'group', 'aria-label': 'Show' }, Object.entries(FILTERS).map(([id, [name, match]]) =>
        h('button', { 'data-key': `only-${id}`, 'aria-pressed': String(view.only === id), onclick: () => { view.only = id; render(); } }, name, h('span', { class: 'n' }, String(all.filter(({ st }) => match(st)).length)))))),
    groups.map((g) => {
      const mine = shown.filter(({ app }) => (app.group ?? 'Apps') === g);
      return mine.length === 0 ? null : h('section', { class: 'group' }, h('h2', null, g, h('span', { class: 'n' }, String(mine.length))),
        h('div', { class: 'card' }, h('table', { class: 'grid' },
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'App'), config.environments.map((e) => h('th', { scope: 'col' }, e.name)))),
          h('tbody', null, mine.map(appRow)))));
    }),
    shown.length === 0 ? h('p', { class: 'card pad sub' }, 'No app matches.') : null,
  ];
}

// ---- one app: the way of a version from the build to production, then a row per release
/** The page is drawn again at every phase, so the light takes its place from the clock and does not start over. */
const LIGHT_MS = 1300;
/** A wire between two stages. At rest its colour says whether something waits; while a version moves, light runs along it. */
const wire = (kind, text) => h('li', { class: `wire ${kind}` }, h('span', { class: 'line' }, kind.startsWith('run') ? [0, LIGHT_MS / 2].map((shift) => h('i', { delay: `-${Math.round((performance.now() + shift) % LIGHT_MS)}ms` })) : null), h('span', { class: 'label' }, text));

function wireToProduction(app, st) {
  const run = running(app);
  if (run) return run.mode === 'rollback' ? wire('run back', 'Going back') : wire('run', 'Deploying');
  if (st.kind === 'ready') return wire('wait', `${st.waiting} waiting`);
  if (st.kind === 'same') return wire('ok', 'Up to date');
  return wire('stop', { failed: 'Failed', blocked: 'Blocked', unhealthy: 'Stopped' }[st.kind] ?? 'Unknown');
}

function envCard(app, env) {
  const here = state.apps[app.id][env.id];
  const run = env === last ? running(app) : null;
  const well = here.health === 'healthy' && !here.wanted;
  const back = env === last && !run ? earlierVersions(config, app, state) : [];
  return h('li', { class: `stage card${run ? ' busy' : ''}${env === last && view.arrived === app.id ? ' arrived' : ''}` }, mark(run ? 'run' : well ? 'ok' : 'bad'),
    h('div', { class: 'grow' }, h('h3', null, env.name), h('p', { class: 'version' }, here.version),
      run ? [h('p', { class: 'sub' }, `To ${run.to}. ${PHASES[run.phase]}`), progress(run)]
        : here.wanted ? h('p', { class: 'sub alarm' }, `${here.wanted} failed. ${here.version} still runs.`)
          : h('p', { class: `sub ${well ? '' : 'alarm'}` }, `${well ? 'Healthy' : 'Not healthy'}, ${ago(here.ago)}`)),
    back.length ? h('button', { class: 'btn quiet', 'data-key': 'back-card', 'aria-label': `Roll back ${app.name}`, onclick: () => ask(app, back[0], true) }, 'Roll back…') : null);
}

function flow(app, st) {
  const newest = releasesOf(app)[0];
  const envs = config.environments.filter((e) => e.id in app.versions);
  return h('ul', { class: `flow stages-${envs.length + 1}`, 'aria-label': `The way to ${last.name}` },
    h('li', { class: 'stage card build' }, mark('build'),
      h('div', { class: 'grow' }, h('h3', null, 'Build'), h('p', { class: 'version' }, newest.version), h('p', { class: 'sub' }, h('code', null, newest.sha)))),
    envs.map((env) => [env === last ? wireToProduction(app, st) : wire(state.apps[app.id][env.id].version === newest.version ? 'ok' : 'wait', 'Automatic'), envCard(app, env)]));
}

const lastTo = (app, version) => state.deployments.find((d) => d.app === app.id && d.to === version);
/** How strong the green is: what runs now, the one before it, everything older. */
const strength = (n) => (n === 0 ? 'ok' : n === 1 ? 'before' : 'old');

function prodCell(app, r, earlier) {
  const run = running(app);
  const here = onProd(app);
  const key = `${app.id}@${r.version}`;
  if (run?.to === r.version) return runCell(run);
  if (here.version === r.version) return cell(mark('ok'), 'Running now', ago(here.ago));
  const { action, why } = releaseAction(config, app, state, r.version);
  const past = lastTo(app, r.version);
  if (state.blocked[key]) return h('div', { class: 'with-action' }, cell(mark('none'), 'Blocked', state.blocked[key]), h('button', { class: 'btn quiet', 'data-key': `unblock-${r.version}`, 'aria-label': `Unblock ${r.version}`, onclick: () => { delete state.blocked[key]; view.say = `${app.name} ${r.version} is no longer blocked`; render(); } }, 'Unblock'));
  if (past?.status === 'failed') return h('div', { class: 'with-action' }, cell(mark('bad'), 'Failed', ago(past.ago), 'alarm'), action ? act(app, r.version, action, `act-${r.version}`) : null);
  if (action === 'rollback') return h('div', { class: 'with-action' }, cell(mark('ok', strength(1 + earlier.indexOf(r.version))), past ? ago(past.ago) : 'Ran before', past ? `by ${past.by}` : null), act(app, r.version, action, `act-${r.version}`));
  if (action) return act(app, r.version, action, `act-${r.version}`);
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
  const first = config.environments[0];
  const tested = first !== last && first.id in app.versions;
  const ships = last.id in app.versions;
  const earlier = ships ? earlierVersions(config, app, state) : [];
  const here = ships ? onProd(app) : null;
  const onTest = (r, i) => {
    const now = state.apps[app.id][first.id];
    const sick = now.version === r.version && now.health !== 'healthy';
    return cell(mark(sick ? 'bad' : 'ok', sick ? 'bad' : strength(i)), ago(r.ago), sick ? 'Not healthy' : null, sick ? 'alarm' : '');
  };
  return [
    h('div', { class: 'title' }, h('div', null,
      h('a', { class: 'back', href: view.page === 'deployments' ? '#/deployments' : '#/', 'data-key': 'back' }, view.page === 'deployments' ? 'Deployments' : 'Dashboard'),
      h('h1', { id: 'page-title', tabindex: '-1' }, app.name),
      h('p', { class: 'sub' }, app.paths ? `${app.repo}: ${app.paths.join(', ')}` : app.repo)),
    st.kind === 'ready' && !running(app) ? h('button', { class: 'btn primary', 'data-key': 'deploy', onclick: () => ask(app, st.to) }, `Deploy ${st.to}…`) : null),
    here?.wanted && !running(app) ? h('div', { class: 'alert' },
      h('div', { class: 'grow' }, h('p', { class: 'top' }, `${here.wanted} did not start on ${last.name}`), h('p', null, `${here.version} still runs, but Git asks for ${here.wanted}. Put ${here.version} back, or fix it and deploy a new release.`)),
      h('button', { class: 'btn danger', 'data-key': 'put-back', onclick: () => ask(app, here.version) }, `Back to ${here.version}…`)) : null,
    flow(app, st),
    h('section', { class: 'group' }, h('h2', null, 'Releases', h('span', { class: 'n' }, String(releases.length))),
      h('div', { class: 'card' }, h('table', { class: 'grid releases' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Release'), tested ? h('th', { scope: 'col' }, first.name) : null, h('th', { scope: 'col' }, last.name))),
        h('tbody', null, releases.map((r, i) => h('tr', { class: here?.version === r.version ? 'now' : '' },
          h('th', { scope: 'row' }, h('span', { class: 'top' }, r.version), h('span', { class: 'change' }, r.title), h('span', { class: 'sub' }, h('code', null, r.sha), ` ${r.by}`, r.migration ? h('span', { class: 'tag warn' }, 'Database migration') : null)),
          tested ? h('td', { 'data-label': first.name }, onTest(r, i)) : null,
          h('td', { 'data-label': last.name }, ships ? prodCell(app, r, earlier) : nothing('Not shipped here')))))))),
  ];
}

// ---- deployments: every app in one list, each line on its own
function deployments() {
  const list = state.deployments.filter((d) => !view.about || d.app === view.about);
  const verb = { deploy: 'Deployed', rollback: 'Rolled back', redeploy: 'Deployed again' };
  return [
    h('div', { class: 'title' }, h('div', null, h('h1', { id: 'page-title', tabindex: '-1' }, 'Deployments'), h('p', { class: 'sub' }, `What went to ${last.name}, and who sent it`)),
      h('select', { 'data-key': 'about', 'aria-label': 'App', onchange: (e) => { view.about = e.target.value; render(); } }, h('option', { value: '' }, 'All apps'),
        config.apps.filter((a) => last.id in a.versions).map((a) => h('option', { value: a.id, selected: view.about === a.id }, a.name)))),
    h('ol', { class: 'card log' },
      [...view.running].map(([id, run]) => h('li', null, cell(mark('run'), `${appById(id).name} ${run.to}`, PHASES[run.phase]))),
      list.map((d) => {
        const app = appById(d.app);
        const live = d.status === 'done' && onProd(app).version === d.to && !onProd(app).wanted && state.deployments.find((x) => x.app === d.app) === d;
        const back = live && !running(app) ? earlierVersions(config, app, state)[0] : null;
        return h('li', null,
          cell(mark(d.status === 'failed' ? 'bad' : d.mode === 'rollback' ? 'back' : 'ok', d.status === 'failed' ? 'bad' : d.mode === 'rollback' ? 'back' : live ? 'ok' : 'before'),
            [h('a', { class: 'app-link', href: `#/apps/${encodeURIComponent(d.app)}`, 'data-key': `log-${d.id}` }, app.name), ` ${d.to}`, live ? h('span', { class: 'tag live' }, 'Running now') : null],
            `${d.status === 'failed' ? 'Failed' : verb[d.mode]}, was ${d.from}. ${d.by}, ${ago(d.ago)}`, d.status === 'failed' ? 'alarm' : ''),
          back ? act(app, back, 'rollback', `undo-${d.id}`) : null);
      })),
  ];
}

// ---- the question before anything changes
const dialog = document.getElementById('ask');

function ask(app, version, choose = false) {
  const from = inGit(app);
  const mode = deployMode(releasesOf(app), from, version);
  const back = mode === 'rollback';
  const moved = releasesBetween(releasesOf(app), from, version) ?? [];
  const risky = moved.filter((r) => r.migration).map((r) => r.version);
  const options = back ? earlierVersions(config, app, state) : [];
  const close = () => dialog.close();
  dialog.replaceChildren(h('form', { method: 'dialog', onsubmit: (e) => {
    e.preventDefault();
    const why = back && e.target.elements.block?.checked ? e.target.elements.why.value.trim() || 'Rolled back' : null;
    close();
    start(app, version, mode, why ? { version: from, why } : null);
  } },
  h('h2', { id: 'ask-title' }, back ? `Roll back ${app.name}` : `${mode === 'redeploy' ? 'Deploy again:' : 'Deploy'} ${app.name}`),
  h('div', { class: 'move' }, h('div', null, h('span', { class: 'sub' }, onProd(app).wanted ? 'Git asks for' : `${last.name} now`), h('strong', null, from)),
    s('svg', { class: 'arrow', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { d: 'M4 12h15M13 6l6 6-6 6' })),
    h('div', null, h('span', { class: 'sub' }, back ? 'Back to' : 'After'), options.length > 1 && (choose || back)
      ? h('select', { 'aria-label': 'Version to go back to', onchange: (e) => ask(app, e.target.value, true) }, options.map((v) => h('option', { value: v, selected: v === version }, v)))
      : h('strong', null, version))),
  moved.length ? [h('h3', null, back ? `Takes back ${plural(moved.length, 'release')}` : `Brings ${plural(moved.length, 'release')}`),
    h('ul', { class: 'moved' }, moved.map((r) => h('li', null, h('strong', null, r.version), h('span', null, r.title, r.migration ? h('span', { class: 'tag warn' }, 'Database migration') : null))))] : null,
  back ? h('p', { class: `advice ${risky.length ? 'warn' : ''}` }, risky.length ? `The database stays as it is. The migration from ${risky.join(' and ')} is not undone, so check that ${version} works with it.` : 'No database migration in between.') : null,
  back ? h('div', { class: 'block' }, h('label', null, h('input', { type: 'checkbox', name: 'block', checked: true }), `Block ${from}, so nobody deploys it again by accident`),
    h('input', { type: 'text', name: 'why', placeholder: 'Reason (optional)', 'aria-label': 'Reason for blocking', maxlength: '80' })) : null,
  h('p', { class: 'sub' }, `Only ${app.name} changes. Other apps stay on their versions.`),
  h('div', { class: 'buttons' }, h('button', { type: 'button', class: 'btn quiet', onclick: close }, 'Cancel'),
    h('button', { type: 'submit', class: `btn ${back ? 'danger' : 'primary'}` }, back ? `Roll back to ${version}` : `Deploy ${version} to ${last.name}`))));
  if (!dialog.open) dialog.showModal();
  dialog.querySelector(choose && options.length > 1 ? 'select' : '[type=submit]').focus();
}

// ---- a deployment (simulated). Several apps can move at the same time.
function start(app, to, mode, block) {
  const fail = view.failNext;
  view.failNext = false;
  document.getElementById('fail').checked = false;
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
      view.say = fail ? `${app.name} ${to} failed` : `${app.name} ${to} runs on ${last.name}`;
      toast(view.say, fail);
      view.arrived = fail ? null : app.id;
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
function render() {
  const focused = document.activeElement;
  const key = focused?.getAttribute?.('data-key');
  const caret = key === 'find' ? focused.selectionStart : null;
  const page = view.app ? null : view.page;
  for (const a of document.querySelectorAll('.rail a')) {
    if (a.dataset.page === page) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  document.getElementById('main').replaceChildren(...[view.app ? appPage(view.app) : view.page === 'deployments' ? deployments() : dashboard()].flat(Infinity).filter(Boolean));
  document.getElementById('live').textContent = view.say;
  if (key && !dialog.open) {
    const again = document.querySelector(`[data-key="${CSS.escape(key)}"]`);
    again?.focus();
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
  render();
  if (view.app === fromApp && view.page === fromPage) return;
  scrollTo(0, 0);
  const opener = fromApp && !view.app && view.openedBy ? document.querySelector(`[data-key="${CSS.escape(view.openedBy)}"]`) : null;
  (opener ?? document.getElementById('page-title')).focus();
}

document.getElementById('fail').addEventListener('change', (e) => { view.failNext = e.target.checked; });
document.querySelector('.skip').addEventListener('click', (e) => { e.preventDefault(); document.getElementById('main').focus(); });
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
addEventListener('hashchange', route);
route();
