// Starting releases through the live source: the checks in the order of docs/tasks/04-start-releases.md, the start itself, and two people at once.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Refused, type BoardConfig, type Problem, type ProblemCode, type ReleaseRequest, type Snapshot } from '../src/contract.ts';
import { checkFresh, checkRequest, fullVersion } from '../src/model.ts';
import { file, INFRA, kustomization, readyShop } from './fixtures/harbor-shop.ts';
import { FILE, HOUR, settled, tabs } from './live-page.ts';

/** Three apps that wait, and Mona in front of them. */
async function ready(t: TestContext, change: (c: BoardConfig, shop: ReturnType<typeof readyShop>) => void = () => {}) {
  const shop = readyShop();
  change(shop.config, shop);
  shop.github.serve(shop.config);
  const open = tabs(t, shop);
  const w = open();
  await w.signedIn();
  assert.ok(w.source.getSnapshot(), JSON.stringify(w.source.getProblem()));
  const { before, now, next } = shop.commits;
  return {
    ...w, open,
    get source() { return w.source; },
    /** Writes another file for the board. */
    file: (change: (c: any) => void) => { const c = structuredClone(shop.config); change(c); shop.infra.commit({ files: { [FILE]: JSON.stringify(c) } }); },
    deploy: (...apps: string[]): ReleaseRequest => ({ env: 'prod', items: (apps.length ? apps : ['checkout']).map((app) => ({ app, from: now, to: next })), inOrder: false, block: null }),
    back: (more: Partial<ReleaseRequest> = {}): ReleaseRequest => ({ env: 'prod', items: [{ app: 'checkout', from: now, to: before }], inOrder: false, block: null, ...more }),
    starts: () => shop.github.seen.filter((x) => x.endsWith('/dispatches')).length,
    /** Who runs what, and the state of each app. */
    runs: () => w.source.getSnapshot()!.runs.map((r) => [r.status, ...r.items.map((i) => `${i.app} ${i.state}`)]),
  };
}
type World = Awaited<ReturnType<typeof ready>>;
const problemOf = async (job: Promise<unknown>): Promise<Problem> => {
  try { await job; } catch (e) { assert.ok(e instanceof Refused, String(e)); return e.problem; }
  throw new Error('it was not refused');
};
/** Refused for this reason, and GitHub saw no start. */
async function refused(w: World, request: ReleaseRequest, code: ProblemCode, { app, text = /./, seen = w.source.getSnapshot()! }: { app?: string; text?: RegExp; seen?: Snapshot } = {}) {
  const problem = await problemOf(w.source.release(request, seen));
  assert.deepEqual([problem.code, problem.app], [code, app], problem.text);
  assert.match(problem.text, text);
  assert.match(problem.text, /[.)]$/);
  assert.deepEqual([w.starts(), w.github.dispatched, w.github.runs.filter((r) => r.actor.login === 'mona')], [0, [], []], 'nothing was started');
}
/** Nothing at all was asked. */
async function atOnce(w: World, request: ReleaseRequest, code: ProblemCode, more?: Parameters<typeof refused>[3]) {
  const asked = w.tab.asked.length;
  await refused(w, request, code, more);
  assert.equal(w.tab.asked.length, asked, 'nothing goes to GitHub before check 5');
}

// ---- the checks
test('attack: a start for another environment than the last one is refused, because the workflow would release to production', async (t) => {
  const w = await ready(t);
  for (const env of ['test', 'stage', '']) await atOnce(w, { ...w.deploy(), env }, 'not-releasable', { text: /^This page cannot release to .* ?yet\. Nothing was started\.$/ });
  await w.release(w.deploy());
  assert.equal(w.starts(), 1);
  assert.deepEqual(Object.keys(w.github.dispatched[0]!).filter((key) => /env/i.test(key)), [], 'the workflow is told no environment');
});

test('check 1, signed-out: a sign-in that has ended starts nothing', async (t) => {
  const w = await ready(t);
  const seen = w.source.getSnapshot()!;
  w.clock.now += 8 * HOUR;
  await atOnce(w, w.deploy(), 'signed-out', { seen });
  await atOnce(w, { ...w.deploy(), items: [] }, 'signed-out', { seen }); // before every other check
  assert.equal(w.source.getProblem()?.code, 'signed-out', 'and the page says so');
});

test('check 1, signed-out: a token that GitHub does not take any more, and a sign-out in the middle', async (t) => {
  const w = await ready(t);
  w.github.tokens.clear();
  await refused(w, w.deploy(), 'signed-out');
  assert.deepEqual([w.source.getProblem()?.code, [...w.tab.stored]], ['signed-out', [['ended', 'true']]]);
  await t.test('sign-out', async (t) => {
    const w = await ready(t);
    let go = () => {};
    const wait = new Promise<undefined>((done) => { go = () => done(undefined); });
    w.github.instead = (what) => (what.endsWith('Results') ? wait : undefined);
    const seen = w.source.getSnapshot()!;
    const open = refused(w, w.deploy(), 'signed-out', { seen });
    await settled();
    await w.source.signOut!();
    go();
    await open;
  });
});

test('check 2, bad-request: how many, and what a reason for a block may be', async (t) => {
  const w = await ready(t);
  await atOnce(w, { ...w.deploy(), items: [] }, 'bad-request');
  await atOnce(w, { ...w.deploy(), items: Array.from({ length: 51 }, () => w.deploy().items[0]!) }, 'bad-request');
  await atOnce(w, { ...w.deploy('checkout', 'catalog'), block: 'broken' }, 'bad-request');
  for (const block of ['', ' ', 'a\nb', 'a\rb', 'a\u2028b', 'a\u0000b', 'a\tb', '\ud800', 'x'.repeat(201)]) await atOnce(w, w.back({ block }), 'bad-request');
});

test('check 3, unknown-app: an app that the file does not name, also one that every object has', async (t) => {
  const w = await ready(t);
  for (const app of ['other', '__proto__', 'constructor', '', 'Checkout']) await atOnce(w, w.deploy('catalog', app), 'unknown-app', { app });
});

test('check 3, twice: an app is in the list once', async (t) => {
  const w = await ready(t);
  await atOnce(w, w.deploy('checkout', 'catalog', 'checkout'), 'twice', { app: 'checkout' });
});

test('check 3, bad-version: a version is a commit and nothing more, and what ran may be any image tag', async (t) => {
  const w = await ready(t);
  const [item] = w.deploy().items;
  for (const to of ['6a31a3d, checkout@1111111', '6a31a3', 'a'.repeat(41), 'A'.repeat(40), 'v1.5.0', '', ' 6a31a3d', '6a31a3d\n', 'sha-', 'sha-sha-6a31a3d']) await atOnce(w, { ...w.deploy(), items: [{ ...item!, to }] }, 'bad-version', { app: 'checkout' });
  for (const from of ['1.5.0, catalog@1', '"1.5.0"', '', '-x', 'a b', 'x'.repeat(129), '1.5.0\n']) await atOnce(w, { ...w.deploy(), items: [{ ...item!, from }] }, 'bad-version', { app: 'checkout' });
});

test('check 4, not-releasable: an app that goes out another way', async (t) => {
  const w = await ready(t, (c) => {
    c.targets.tags = { type: 'tag', repo: INFRA, prefix: 'v' };
    c.apps.find((a) => a.id === 'catalog')!.target = null;
    c.apps.find((a) => a.id === 'mailer')!.target = 'tags';
  });
  for (const app of ['catalog', 'mailer']) await atOnce(w, w.deploy('checkout', app), 'not-releasable', { app });
});

test('check 4, several-targets: one start is one workflow', async (t) => {
  const w = await ready(t, (c) => {
    c.targets.other = { type: 'pin', repo: INFRA, workflow: 'other.yml' };
    c.apps.find((a) => a.id === 'mailer')!.target = 'other';
  });
  await atOnce(w, w.deploy('checkout', 'mailer'), 'several-targets', { app: 'mailer' });
});

test('check 5, not-allowed: an App that may only read starts nothing, and the board offers nothing', async (t) => {
  for (const [name, change] of Object.entries<(i: any) => void>({ read: (i) => { i.permissions.actions = 'read'; }, paused: (i) => { i.suspended_at = '2026-12-01T00:00:00Z'; }, 'somebody else': (i) => { i.account.login = 'other'; } })) {
    await t.test(name, async (t) => {
      const w = await ready(t, (_, shop) => change(shop.github.installations[0]));
      assert.deepEqual(w.source.getSnapshot()!.can, { targets: [], unblock: false, orderAcrossTargets: false, rollbackWhileRunning: true });
      await refused(w, w.deploy(), 'not-allowed', { app: 'checkout', text: /Actions: write/ });
    });
  }
  const w = await ready(t);
  assert.deepEqual(w.source.getSnapshot()!.can.targets, ['pin']);
});

test('check 6, moved: Git asks for another version than the person saw', async (t) => {
  const w = await ready(t);
  w.set('prod', w.commits.before);
  const seen = w.source.getSnapshot()!;
  await refused(w, w.deploy(), 'moved', { app: 'checkout', text: new RegExp(`Git now asks for Checkout ${w.commits.before.slice(0, 7)}`), seen });
  assert.equal(w.source.getSnapshot()!.apps.checkout!.prod!.version, w.commits.before, 'the page shows the new one');
  await refused(w, w.deploy(), 'moved', { app: 'checkout', seen }); // the same click again
  // In a rollback, and with a block too.
  for (const block of [null, 'broken']) await refused(w, { ...w.back({ block }), items: [{ app: 'checkout', from: w.commits.now, to: w.commits.next }] }, 'moved', { app: 'checkout' });
});

test('check 6, moved: the version on production cannot be read any more', async (t) => {
  const w = await ready(t);
  const seen = w.source.getSnapshot()!;
  w.infra.commit({ files: { 'k8s/prod/checkout/kustomization.yaml': null } });
  await refused(w, w.back(), 'moved', { app: 'checkout', seen, text: /Version not readable/ });
});

test('check 6, moved: the file of the board is another one, whatever changed in it', async (t) => {
  for (const [name, change] of Object.entries<(c: any) => void>({
    'the workflow': (c) => { c.targets.cluster.workflow = 'other.yml'; },
    'the trial begins': (c) => { c.dryRun = true; },
    'the gate': (c) => { c.apps[1].gate = 'none'; },
    'a version file': (c) => { c.apps[0].versions.prod.file = 'k8s/prod/mailer/kustomization.yaml'; },
    'only a name': (c) => { c.title = 'Harbor Shop 2'; },
  })) await t.test(name, async (t) => {
    const w = await ready(t);
    w.file(change);
    const seen = w.source.getSnapshot()!;
    await refused(w, w.back(), 'moved', { app: 'checkout', text: /file of the board/ });
    assert.notDeepEqual(w.source.getSnapshot()!.config, seen.config, 'the page shows the new file');
    assert.equal(w.source.getSnapshot()!.dryRun, name === 'the trial begins');
  });
});

test('check 6, moved: the trial ended a moment ago, and the person still saw it, also when the page has read the new file since', async (t) => {
  const w = await ready(t, (c) => { c.dryRun = true; });
  const seen = w.source.getSnapshot()!;
  assert.equal(seen.dryRun, true);
  w.file((c) => { delete c.dryRun; });
  await refused(w, w.deploy(), 'moved', { app: 'checkout', seen });
  await w.pass(60_000);
  assert.equal(w.source.getSnapshot()!.dryRun, false);
  await refused(w, w.deploy(), 'moved', { app: 'checkout', seen }); // the second part of an approval, or a dialog that was open all the time
  await w.release(w.deploy());
  assert.equal(w.github.dispatched[0].inputs.dry_run, 'false', 'after another look it goes out');
});

test('check 6, bad-config: a typing mistake in the file does not turn a trial into a release', async (t) => {
  const w = await ready(t, (c) => { c.dryRun = true; });
  w.file((c) => { delete c.dryRun; c.dryrun = true; });
  await refused(w, w.deploy(), 'bad-config', { text: /"dryrun" is not a field of this file/ });
});

test('check 7, unknown-version: a commit that the board does not know, or one that could be two', async (t) => {
  const w = await ready(t);
  const [item] = w.deploy().items;
  for (const to of ['6a31a3d', 'f'.repeat(40)]) await refused(w, { ...w.deploy(), items: [{ ...item!, to }] }, 'unknown-version', { app: 'checkout' });
  const list = (...versions: string[]) => versions.map((version) => ({ version }));
  const [a, b] = [`1234567${'a'.repeat(33)}`, `1234567${'b'.repeat(33)}`];
  assert.equal(fullVersion(list(a, b), '1234567'), null);
  assert.deepEqual([fullVersion(list(a, b), '1234567a'), fullVersion(list(a, b), `sha-${b}`), fullVersion(list('sha-1234567', '2.0.0'), '1234567')], [a, b, 'sha-1234567']);
  assert.equal(fullVersion(list('20261224'), '20261224'), null, 'a date is no commit');
});

test('check 8: blocked, not-tested, unhealthy, unconfirmed, never-ran, current. The rules of the board on what was just read', async (t) => {
  const last = (w: World) => ({ ...w.deploy(), items: [{ app: 'checkout', from: w.commits.now, to: w.commits.next }] });
  const cases: [ProblemCode, (w: World) => ReleaseRequest][] = [
    ['blocked', (w) => { w.infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n- app: checkout\n  version: sha-${w.commits.next}\n  reason: x\n` } }); return last(w); }],
    ['not-tested', (w) => { w.set('test', w.commits.before); w.set('test', w.commits.now); return last(w); }],
    ['unhealthy', (w) => { w.infra.status(w.infra.branches.main!, 'argocd/test/checkout', 'FAILURE', '2026-12-22T10:00:00Z'); return last(w); }],
    ['unconfirmed', (w) => { w.set('test', w.commits.now); w.set('test', w.commits.next, undefined, 'PENDING'); return last(w); }],
    ['current', (w) => ({ ...w.deploy(), items: [{ app: 'checkout', from: w.commits.now, to: w.commits.now }] })],
  ];
  for (const [code, change] of cases) await t.test(code, async (t) => {
    const w = await ready(t);
    await refused(w, change(w), code, { app: 'checkout' });
  });
  await t.test('never-ran', async (t) => {
    const w = await ready(t, (_, { set, shop }) => {
      set('test', shop.commit({ message: 'Newer', files: { 'services/checkout/a.ts': 'Newer' } }));
      set('prod', shop.branches.main!);
    });
    await refused(w, { ...w.back(), items: [{ app: 'checkout', from: w.shop.branches.main!, to: w.commits.next }] }, 'never-ran', { app: 'checkout' });
  });
});

test('check 8: test confirmed the version, the next one failed, and nothing was reported since Git went back: it is started, once', async (t) => {
  const w = await ready(t);
  w.set('test', w.shop.commit({ message: 'Newer', files: { 'services/checkout/a.ts': 'Newer' } }), ['checkout'], 'FAILURE');
  w.infra.commit({ files: { [file('test', 'checkout')]: kustomization({ checkout: `sha-${w.commits.next}` }) } });
  await w.release(w.deploy());
  assert.deepEqual([w.starts(), w.github.dispatched[0].inputs.several], [1, `checkout@${w.commits.next}`]);
  await settled(); // a start does not wait until the page shows its read
  assert.equal(w.source.getSnapshot()!.apps.checkout!.test!.health, 'unknown');
});

test('check 9, bad-request: only a rollback blocks a version', async (t) => {
  const w = await ready(t);
  await refused(w, { ...w.deploy(), block: 'broken' }, 'bad-request', { app: 'checkout' });
});

test('check 10, busy: a run holds its apps, also one that somebody else started, and a rollback may start all the same', async (t) => {
  const w = await ready(t);
  const { now, next } = w.commits;
  const inputs = { app: 'checkout', several: `checkout@${next}`, seen: `checkout@${now}` };
  w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs }, w.github.people.hubert!);
  w.github.dispatched.length = 0;
  await refused(w, w.deploy(), 'busy', { app: 'checkout', text: /still deploying/ });
  await w.release({ ...w.back(), items: [{ app: 'checkout', from: now, to: w.commits.before }] });
  assert.equal(w.starts(), 1);
  await w.release(w.deploy('mailer'));
  assert.equal(w.starts(), 2, 'another app is free');
});

test('check 10, busy: a run whose apps nobody knows yet holds every app of its target', async (t) => {
  const w = await ready(t, (c) => { c.targets.other = { type: 'pin', repo: INFRA, workflow: 'other.yml' }; c.apps.find((a) => a.id === 'mailer')!.target = 'other'; });
  w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'catalog' } }, w.github.people.hubert!);
  w.github.runs[0]!.title = 'Release to production';
  w.github.dispatched.length = 0;
  await refused(w, w.deploy(), 'busy', { app: 'checkout', text: /Somebody started a release a moment ago\. Wait until its list is known\./ });
  await w.release(w.deploy('mailer')); // another workflow
  w.github.step(2, w.github.runs.slice(0, 1)); // now it has a job for each app
  await w.release(w.deploy());
  assert.equal(w.starts(), 2);
});

test('check 10, busy: an active run behind 29 newer ones is seen by a page that was just loaded', async (t) => {
  const w = await ready(t);
  const hubert = (app: string) => w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app, several: `${app}@${w.commits.next}`, dry_run: String(app !== 'checkout') } }, w.github.people.hubert!);
  hubert('checkout');
  for (let i = 0; i < 29; i++) hubert('mailer');
  w.github.finish(w.github.runs.slice(1));
  w.github.dispatched.length = 0;
  await w.load();
  await refused(w, w.deploy(), 'busy', { app: 'checkout' });
});

test('check 10, busy: when the runs cannot be read, only a rollback starts', async (t) => {
  const w = await ready(t);
  w.github.instead = (what) => (what.endsWith('/runs') ? new Response('', { status: 500 }) : undefined);
  await refused(w, w.deploy(), 'busy', { app: 'checkout', text: /cannot be read/ });
  assert.deepEqual(w.source.getSnapshot()!.gaps.filter((g) => g.what === 'runs').map((g) => [g.app, g.env, g.text]), [[null, null, 'Runs are not visible for promote.yml: GitHub did not answer as expected. Try again in a minute.']]);
  await w.release(w.back());
  assert.equal(w.starts(), 1);
});

test('check 10, busy: a workflow whose runs cannot be read holds its own apps, and not those of another one', async (t) => {
  const w = await ready(t, (c) => { c.targets.other = { type: 'pin', repo: INFRA, workflow: 'other.yml' }; c.apps.find((a) => a.id === 'mailer')!.target = 'other'; });
  w.github.instead = (what) => (what.endsWith('/other.yml/runs') ? Response.json({ message: 'Not Found' }, { status: 404 }) : undefined);
  await refused(w, w.deploy('mailer'), 'busy', { app: 'mailer', text: /cannot be read/ });
  await w.release(w.deploy());
  assert.equal(w.starts(), 1);
});

test('check 10, busy: two names for the same workflow are one, also when its runs cannot be read', async (t) => {
  const w = await ready(t, (c) => { c.targets.again = { ...c.targets.cluster! }; c.apps.find((a) => a.id === 'mailer')!.target = 'again'; });
  w.github.instead = (what) => (what.endsWith('/runs') ? Response.json({ message: 'Not Found' }, { status: 404 }) : undefined);
  for (const app of ['mailer', 'checkout']) await refused(w, w.deploy(app), 'busy', { app, text: /cannot be read/ });
});

test('check 6, moved: somebody released this version and took it back since the person looked, and a rollback goes all the same', async (t) => {
  const w = await ready(t);
  const seen = w.source.getSnapshot()!;
  w.set('prod', w.commits.next, ['checkout']);
  w.set('prod', w.commits.now, ['checkout']);
  await refused(w, w.deploy(), 'moved', { app: 'checkout', seen, text: /was released and taken back since you looked/ });
  await w.release(w.deploy('catalog'));
  await w.release(w.deploy()); // now it was on the screen
  assert.equal(w.starts(), 2);
  await t.test('a rollback', async (t) => {
    const w = await ready(t);
    const seen = w.source.getSnapshot()!;
    w.set('prod', w.commits.before, ['checkout']);
    w.set('prod', w.commits.now, ['checkout']);
    await w.source.release(w.back(), seen);
    assert.equal(w.starts(), 1);
  });
});

test('check 10, busy: the same app cannot be sent while it is being sent, not even back', async (t) => {
  const w = await ready(t);
  const first = w.release(w.deploy());
  for (const request of [w.deploy(), w.back(), w.deploy('catalog', 'checkout')]) assert.equal((await problemOf(w.release(request))).code, 'busy');
  await first;
  assert.equal(w.starts(), 1);
  assert.equal((await problemOf(w.release(w.deploy()))).code, 'busy', 'and then its run holds it, before GitHub shows it in a list');
  assert.equal(w.starts(), 1);
});

test('the checks answer in their order', async (t) => {
  const w = await ready(t);
  const snapshot = w.source.getSnapshot()!;
  const request = { ...w.deploy('checkout', 'checkout'), block: 'x' };
  assert.equal(checkRequest(snapshot.config, request)?.code, 'bad-request');
  assert.equal(checkRequest(snapshot.config, { ...request, block: null })?.code, 'twice');
  const later = (more: Partial<Snapshot>, r = w.deploy()) => { const found = checkFresh(r, snapshot, { ...snapshot, ...more }); return 'code' in found ? found.code : 'goes'; };
  const other = structuredClone(snapshot.config);
  assert.equal(later({}), 'goes');
  assert.equal(later({ config: other, can: { ...snapshot.can, targets: [] } }), 'not-allowed');
  assert.equal(later({ config: other }), 'moved');
});

test('the read that decides begins after the click, never one that was already running', async (t) => {
  const w = await ready(t);
  let go = () => {};
  const wait = new Promise<undefined>((done) => { go = () => done(undefined); });
  let first = true;
  // The minute's read has the file and the versions already and waits for the rest.
  w.github.instead = (what) => { if (!what.endsWith('Blocked') || !first) return undefined; first = false; return wait; };
  await w.pass(60_000);
  const seen = w.source.getSnapshot()!;
  w.set('prod', w.commits.before);
  await refused(w, w.deploy(), 'moved', { app: 'checkout', seen });
  const newest = w.source.getSnapshot();
  go();
  await settled();
  assert.equal(w.source.getSnapshot(), newest, 'and the older read does not come back over it');
});

test('nothing starts when the file, the versions or the results cannot be read', async (t) => {
  for (const part of ['BoardFile', 'Versions', 'Results']) await t.test(part, async (t) => {
    const w = await ready(t);
    const seen = w.source.getSnapshot()!;
    w.github.instead = (what) => (what.endsWith(part) ? new Response('', { status: 502 }) : undefined);
    const problem = await problemOf(w.source.release(w.back(), seen));
    assert.equal(problem.code, 'github-down');
    assert.match(problem.text, /Nothing was started\./);
    assert.equal(w.starts(), 0);
  });
  await t.test('blocks are no reason', async (t) => {
    const w = await ready(t);
    w.github.instead = (what) => (what.endsWith('Blocked') ? new Response('', { status: 502 }) : undefined);
    await w.release(w.deploy());
    assert.equal(w.starts(), 1);
  });
  await t.test('nor is an entry with a typing mistake: the page names it, and the workflow checks the file', async (t) => {
    const w = await ready(t);
    w.infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n- app: checkout\n  version: ${w.commits.next.slice(0, 6)}\n  reason: x\n` } });
    await w.release(w.deploy());
    assert.equal(w.starts(), 1);
    assert.match(w.source.getSnapshot()!.gaps.map((g) => g.text).join(), new RegExp(`cannot use entry 1 of k8s/blocked.yaml \\(checkout, ${w.commits.next.slice(0, 6)}\\)`));
  });
});

test('a repository that was renamed: GitHub would lead to its new owner, so nothing starts', async (t) => {
  const w = await ready(t);
  w.github.repos['somebody-else/infra'] = w.github.repos[INFRA]!;
  delete w.github.repos[INFRA];
  w.github.renamed[INFRA] = 'somebody-else/infra';
  await refused(w, w.deploy(), 'no-board');
  assert.equal(w.source.getSnapshot(), null);
  await t.test('also when it happens between the read and the start', async (t) => {
    const w = await ready(t);
    w.github.instead = (what) => { if (what.endsWith('/dispatches')) w.github.renamed[INFRA] = 'somebody-else/infra'; return undefined; };
    w.github.repos['somebody-else/infra'] = w.github.repos[INFRA]!;
    const problem = await problemOf(w.release(w.deploy()));
    assert.deepEqual([problem.code, w.github.dispatched], ['github-refused', []]);
    assert.match(problem.text, /renamed or moved.*Nothing was started\./);
  });
});

test('check 6, moved: what was a deployment on the screen would now be a rollback, which has other rules', async (t) => {
  const w = await ready(t);
  const seen = w.source.getSnapshot()!;
  const turned = structuredClone(seen);
  turned.config = seen.config;
  turned.releases.checkout!.reverse(); // the order can change when a version arrives that is no commit
  turned.deployments.push({ ...seen.deployments.find((d) => d.app === 'checkout')!, to: w.commits.next, status: 'done' });
  const found = checkFresh(w.deploy(), seen, turned);
  assert.deepEqual('code' in found && [found.code, found.app], ['moved', 'checkout']);
});

test('check 10, busy: one bad answer about a run does not make it over', async (t) => {
  for (const status of [403, 404]) await t.test(String(status), async (t) => {
    const w = await ready(t);
    await w.release({ ...w.deploy('catalog', 'checkout'), inOrder: true });
    w.github.step(3);
    for (let i = 0; i < 18; i++) await w.pass(10_000);
    w.github.instead = (what) => (what.endsWith('/runs/1001') ? new Response('', { status }) : undefined);
    await w.pass(10_000);
    w.github.instead = () => undefined;
    assert.equal(w.source.getSnapshot()!.runs[0]!.status, 'running');
    assert.equal((await problemOf(w.release(w.deploy()))).code, 'busy');
    assert.equal(w.starts(), 1);
  });
});

test('check 10, busy: somebody runs the failed jobs again, and those jobs cannot be read', async (t) => {
  const w = await ready(t);
  w.github.failing.add('catalog');
  await w.release({ ...w.deploy('catalog', 'checkout'), inOrder: true });
  w.github.finish();
  await w.pass(10_000);
  assert.deepEqual(w.runs(), [['failed', 'catalog failed', 'checkout not-started']]);
  w.github.rerun(w.github.runs[0]!);
  w.github.instead = (what) => (what.endsWith('/jobs') ? new Response('', { status: 502 }) : undefined);
  assert.equal((await problemOf(w.release(w.deploy()))).code, 'busy');
  assert.equal(w.starts(), 1);
});

test('check 10, busy: the jobs of a run count, whatever its name says', async (t) => {
  for (const title of ['Release by hubert@harbor.example', 'Release Checkout@1234567', 'Release catalog@1234567, che', 'Release catalog@1234567 and checkout', 'Release catalog@1234567, Checkout@1234567']) for (const steps of [0, 1, 2]) await t.test(`${title}, after ${steps} steps`, async (t) => {
    const w = await ready(t);
    w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'checkout' } }, w.github.people.hubert!);
    w.github.runs[0]!.title = title;
    w.github.step(steps);
    w.github.dispatched.length = 0;
    await refused(w, w.deploy(), 'busy', { app: 'checkout' });
  });
});

test('check 10, busy: an app that has not started in a run that goes on is not free', async (t) => {
  const w = await ready(t);
  const snapshot = w.source.getSnapshot()!;
  const code = (state: 'not-started' | 'done' | 'failed') => {
    const item = { app: 'checkout', from: null, to: w.commits.next, mode: null, state, part: 2 as const, url: null };
    const found = checkFresh(w.deploy(), snapshot, { ...snapshot, runs: [{ id: '1', env: 'prod', url: null, startedBy: 'elsewhere', at: '', inOrder: false, dryRun: false, status: 'running', refusal: [], items: [item] }] });
    return 'code' in found ? found.code : 'goes';
  };
  assert.deepEqual([code('not-started'), code('done'), code('failed')], ['busy', 'goes', 'goes']);
});

// ---- the start
test('the start: the exact body for one app, two in an order, a rollback, a rollback with a block, and a trial', async (t) => {
  const cases: [string, (w: World) => ReleaseRequest, (v: World['commits']) => object, boolean?][] = [
    ['one app', (w) => ({ ...w.deploy(), inOrder: true }), ({ now, next }) => ({ app: 'checkout', several: `checkout@${next}`, in_order: 'false', seen: `checkout@${now}`, block: '', dry_run: 'false' })],
    ['two in an order', (w) => ({ ...w.deploy('mailer', 'checkout'), inOrder: true }), ({ now, next }) => ({ app: 'mailer', several: `mailer@${next}, checkout@${next}`, in_order: 'true', seen: `mailer@${now}, checkout@${now}`, block: '', dry_run: 'false' })],
    ['two at once', (w) => w.deploy('mailer', 'checkout'), ({ now, next }) => ({ app: 'mailer', several: `mailer@${next}, checkout@${next}`, in_order: 'false', seen: `mailer@${now}, checkout@${now}`, block: '', dry_run: 'false' })],
    ['a rollback', (w) => w.back(), ({ before, now }) => ({ app: 'checkout', several: `checkout@${before}`, in_order: 'false', seen: `checkout@${now}`, block: '', dry_run: 'false' })],
    ['a rollback with a block', (w) => w.back({ block: 'Refunds, "twice" 👩‍💻' }), ({ before, now }) => ({ app: 'checkout', several: `checkout@${before}`, in_order: 'false', seen: `checkout@${now}`, block: 'Refunds, "twice" 👩‍💻', dry_run: 'false' })],
    ['a trial', (w) => w.deploy(), ({ now, next }) => ({ app: 'checkout', several: `checkout@${next}`, in_order: 'false', seen: `checkout@${now}`, block: '', dry_run: 'true' }), true],
    ['a version that was cut', (w) => ({ ...w.deploy(), items: [{ app: 'checkout', from: w.commits.now, to: `sha-${w.commits.next.slice(0, 7)}` }] }), ({ now, next }) => ({ app: 'checkout', several: `checkout@${next}`, in_order: 'false', seen: `checkout@${now}`, block: '', dry_run: 'false' })],
  ];
  for (const [name, request, inputs, dryRun] of cases) await t.test(name, async (t) => {
    const w = await ready(t, (c) => { if (dryRun) c.dryRun = true; });
    const started = await w.release(request(w));
    assert.deepEqual(w.github.dispatched, [{ ref: 'main', inputs: inputs(w.commits) }]);
    assert.deepEqual(started, { runId: '1001', url: `https://github.com/${INFRA}/actions/runs/1001` });
    assert.deepEqual([w.source.getSnapshot()!.dryRun, w.source.getSnapshot()!.runs[0]!.dryRun], [Boolean(dryRun), Boolean(dryRun)]);
    w.github.finish();
    assert.equal(w.github.runs[0]!.conclusion, 'success', 'and the workflow takes it');
  });
});

test('the start: the branch of the target, and a version on production that is no commit goes along whole', async (t) => {
  let newer = '';
  const w = await ready(t, (c, { infra, set, shop }) => {
    set('prod', '"v1.5.0"', ['checkout']);
    set('test', newer = shop.commit({ files: { 'services/checkout/a.ts': 'Newer' } }));
    infra.branches.release = infra.branches.main!;
    Object.assign(c.targets.cluster!, { branch: 'release' });
    for (const a of c.apps) for (const v of Object.values(a.versions)) v.branch = 'release';
  });
  assert.equal(w.source.getSnapshot()!.apps.checkout!.prod!.version, 'v1.5.0');
  await w.release({ ...w.deploy(), items: [{ app: 'checkout', from: 'v1.5.0', to: newer }] });
  assert.deepEqual([w.github.dispatched[0].ref, w.github.dispatched[0].inputs.seen], ['release', 'checkout@v1.5.0']);
  w.github.finish();
  assert.equal(w.github.runs[0]!.conclusion, 'success');
});

test('the start sends what the person saw: production changes after the read, and the workflow refuses, also a rollback and one with a block', async (t) => {
  const { before, next } = readyShop().commits;
  for (const [name, to, block, other] of [['a release', next, null, before], ['a rollback', before, null, next], ['a rollback with a block', before, 'broken', next]] as const) await t.test(name, async (t) => {
    const w = await ready(t);
    const { now } = w.commits;
    // Between our read and our start, so only the workflow can notice.
    w.github.instead = (what) => { if (what.endsWith('/dispatches')) w.set('prod', other); return undefined; };
    await w.release({ env: 'prod', items: [{ app: 'checkout', from: now, to }], inOrder: false, block });
    assert.equal(w.github.dispatched[0].inputs.seen, `checkout@${now}`);
    w.github.finish();
    await w.pass(10_000);
    const [run] = w.source.getSnapshot()!.runs;
    assert.deepEqual([run!.status, run!.refusal], ['refused', [`Refused: checkout changed on prod since you looked: you saw ${now}, prod now runs sha-${other}. Look again`]]);
    assert.deepEqual([w.source.getSnapshot()!.apps.checkout!.prod!.version, Object.keys(w.source.getSnapshot()!.blocked)], [other, []], 'nothing was written');
  });
});

test('no answer: the release may have started, it is not sent again, and its run is recognized', async (t) => {
  for (const [name, lose] of Object.entries<(w: World) => void>({
    'the answer got lost': (w) => { w.github.losesAnswers = true; },
    'a 502 after GitHub did it': (w) => { w.tab.instead = async (what) => { if (!what.endsWith('/dispatches')) return undefined; w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'checkout', several: `checkout@${w.commits.before}`, seen: `checkout@${w.commits.now}` } }, w.github.people.mona!); return new Response('', { status: 502 }); }; },
  })) await t.test(name, async (t) => {
    const w = await ready(t);
    lose(w);
    const problem = await problemOf(w.release(w.back()));
    assert.deepEqual(problem, { code: 'maybe-started', text: 'GitHub did not answer. The release may have started. Look in GitHub before you try again.' });
    await w.pass(600_000);
    assert.deepEqual([w.github.dispatched.length, w.tab.asked.filter((x) => x.endsWith('/dispatches')).length], [1, 1]);
    const [run] = w.source.getSnapshot()!.runs;
    assert.deepEqual([run!.startedBy, run!.items[0]!.mode, run!.items[0]!.from], ['board', 'rollback', w.commits.now], 'a refused rollback must not look like a deployment');
  });
});

test('no answer: after 20 seconds the request is given up, and it goes out once', async (t) => {
  const w = await ready(t);
  let signal: AbortSignal | null | undefined;
  const limit = t.mock.method(AbortSignal, 'timeout');
  const real = w.github.fetch;
  w.github.fetch = async (input, init) => { if (!String(input).endsWith('/dispatches')) return real(input, init); signal = init?.signal; throw new DOMException('timed out', 'TimeoutError'); };
  assert.equal((await problemOf(w.release(w.deploy()))).code, 'maybe-started');
  const mine = limit.mock.calls.find((c) => c.result === signal);
  assert.deepEqual(mine?.arguments, [20_000]);
  assert.equal(w.tab.asked.filter((x) => x.endsWith('/dispatches')).length, 1);
});

test('somebody else starts the same app in that moment: his run is not taken for ours', async (t) => {
  const w = await ready(t);
  w.github.instead = (what) => {
    if (!what.endsWith('/dispatches')) return undefined;
    w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'checkout', several: `checkout@${w.commits.next}` } }, w.github.people.hubert!);
    return new Response('', { status: 500 }); // ours never arrived
  };
  assert.equal((await problemOf(w.release(w.deploy()))).code, 'maybe-started');
  await w.pass(60_000);
  assert.deepEqual(w.source.getSnapshot()!.runs.map((r) => [r.startedBy, r.items[0]!.mode]), [['elsewhere', null]]);
});

test('GitHub refuses the start: nothing started, and the text says what to look at', async (t) => {
  for (const [name, prepare, code, text] of [
    ['403', (w) => { w.github.people.mona!.readOnly = true; }, 'github-refused', /no write access to harbor-shop\/infra.*Actions: write.*not installed there/],
    ['404', (w) => { w.github.workflows = []; w.github.instead = (what) => (what.endsWith('/runs') ? Response.json({ total_count: 0, workflow_runs: [] }) : undefined); }, 'github-refused', /promote\.yml/],
    ['422', (w) => { w.github.workflows[0]!.inputs = ['app', 'version']; }, 'github-refused', /no such input.*no branch main/],
    ['400', (w) => { w.github.instead = (what) => (what.endsWith('/dispatches') ? new Response('{"message":"raw answer"}', { status: 400 }) : undefined); }, 'github-refused', /did not take the start/],
    ['401', (w) => { w.github.instead = (what) => (what.endsWith('/dispatches') ? new Response('', { status: 401 }) : undefined); }, 'github-refused', /no write access/],
    ['429', (w) => { w.github.instead = (what) => (what.endsWith('/dispatches') ? new Response('', { status: 429, headers: { 'retry-after': '60' } }) : undefined); }, 'github-limit', /no more requests/],
  ] as [string, (w: World) => void, ProblemCode, RegExp][]) await t.test(name, async (t) => {
    const w = await ready(t);
    prepare(w);
    const problem = await problemOf(w.release(w.deploy()));
    assert.equal(problem.code, code);
    assert.match(problem.text, text);
    assert.match(problem.text, /Nothing was started\.$/);
    assert.doesNotMatch(problem.text, /raw answer|must_not_leak/);
    assert.deepEqual([w.starts(), w.github.runs.length, w.source.getSnapshot()!.runs.length], [1, 0, 0]);
    w.github.people.mona!.readOnly = undefined;
  });
});

test('a sign-in that ends right at the start', async (t) => {
  const w = await ready(t);
  w.github.instead = (what) => { if (what.endsWith('/dispatches')) w.github.tokens.clear(); return undefined; };
  assert.equal((await problemOf(w.release(w.deploy()))).code, 'signed-out');
  assert.deepEqual([w.source.getProblem()?.code, [...w.tab.stored], w.github.runs.length], ['signed-out', [['ended', 'true']], 0]);
});

test('an answer without a run: a 204, a body that makes no sense', async (t) => {
  for (const [name, body] of [['204', null], ['no JSON', '<html>'], ['no id', '{}'], ['a strange id', '{"workflow_run_id":"../../evil","html_url":"javascript:alert(1)"}']] as const) await t.test(name, async (t) => {
    const w = await ready(t);
    w.tab.instead = async (what) => {
      if (!what.endsWith('/dispatches')) return undefined;
      w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'checkout', several: `checkout@${w.commits.next}`, seen: `checkout@${w.commits.now}` } }, w.github.people.mona!);
      return new Response(body, { status: body === null ? 204 : 200 });
    };
    assert.deepEqual(await w.release(w.deploy()), { runId: null, url: `https://github.com/${INFRA}/actions/workflows/promote.yml` });
    await w.pass(5_000);
    const [run] = w.source.getSnapshot()!.runs;
    assert.deepEqual([run!.id, run!.startedBy, run!.items[0]!.mode], ['1001', 'board', 'deploy']);
  });
});

test('offline: nothing is sent, before the read and right before the start', async (t) => {
  const w = await ready(t);
  let online = false;
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  t.after(() => { delete (navigator as { onLine?: boolean }).onLine; });
  await atOnce(w, w.deploy(), 'offline', { text: /Nothing was started\./ });
  online = true;
  w.github.instead = (what) => { if (what.endsWith('Blocked')) online = false; return undefined; };
  await refused(w, w.deploy(), 'offline');
});

// ---- two people
/** Mona and Hubert, each with a tab of their own. */
async function two(t: TestContext) {
  const mona = await ready(t);
  const hubert = mona.open();
  await hubert.signedIn('hubert');
  return { mona, hubert };
}

test('two people, one after the other: the second is told that the app is busy, or that production moved', async (t) => {
  const { mona, hubert } = await two(t);
  const seen = hubert.source.getSnapshot()!;
  await mona.release(mona.deploy());
  assert.equal((await problemOf(hubert.source.release(mona.deploy(), seen))).code, 'busy');
  mona.github.finish();
  const problem = await problemOf(hubert.source.release(mona.back(), seen));
  assert.equal(problem.code, 'moved');
  assert.match(problem.text, new RegExp(`Git now asks for Checkout ${mona.commits.next.slice(0, 7)}`));
  assert.equal(mona.github.dispatched.length, 1);
});

test('two people at the same moment: both pass their checks, the workflow refuses the second, and its page says why', async (t) => {
  const { mona, hubert } = await two(t);
  const started = await Promise.all([mona.release(mona.deploy()), hubert.release(mona.back())]);
  assert.deepEqual(started.map((s) => s.runId).sort(), ['1001', '1002']);
  mona.github.finish([mona.github.runs[0]!]);
  mona.github.finish();
  await mona.pass(10_000);
  const run = (w: typeof mona | typeof hubert, id: string | null) => w.source.getSnapshot()!.runs.find((r) => r.id === id)!;
  const second = started.findIndex((s) => s.runId === '1002');
  const [winner, loser] = second === 1 ? [mona, hubert] : [hubert, mona];
  assert.equal(run(winner, '1001').status, 'done');
  const lost = run(loser, '1002');
  assert.deepEqual([lost.status, lost.startedBy, lost.items[0]!.state], ['refused', 'board', 'not-started']);
  assert.match(lost.refusal.join(), /^Refused: checkout changed on prod since this run started: it runs sha-[0-9a-f]{40}\. Look again$/);
  assert.equal(run(winner, '1002').startedBy, 'elsewhere');
});

test('two people at the same moment, and both lists were already accepted: one writes, and the other page does not claim a result', async (t) => {
  const { mona, hubert } = await two(t);
  await mona.release(mona.deploy());
  await hubert.release(mona.back());
  mona.github.finish(); // both plans, then both jobs
  await mona.pass(10_000);
  const [run] = hubert.source.getSnapshot()!.runs;
  assert.deepEqual([run!.id, run!.status, run!.items[0]!.state], ['1002', 'unknown', 'unknown']);
  assert.match(run!.items[0]!.notes!.join(), /^Refused: checkout changed on prod since this run started/);
  assert.equal(hubert.source.getSnapshot()!.apps.checkout!.prod!.version, mona.commits.next);
});

// ---- the whole way
test('approve three in an order, the second fails: the third is not started, and Git says what runs', async (t) => {
  const w = await ready(t);
  const { now, next } = w.commits;
  w.github.failing.add('catalog');
  await w.release({ ...w.deploy('checkout', 'catalog', 'mailer'), inOrder: true });
  assert.deepEqual(w.runs(), [['running', 'checkout waiting', 'catalog waiting', 'mailer waiting']]);
  const story: string[] = [];
  while (w.source.getSnapshot()!.runs[0]!.status === 'running') {
    w.github.step();
    await w.pass(10_000);
    const line = w.runs()[0]!.join(', ');
    if (story.at(-1) !== line) story.push(line);
  }
  assert.deepEqual(story, [
    'running, checkout waiting, catalog waiting, mailer waiting',
    'running, checkout running, catalog waiting, mailer waiting',
    'running, checkout done, catalog waiting, mailer waiting',
    'running, checkout done, catalog running, mailer waiting',
    'failed, checkout done, catalog failed, mailer not-started',
  ]);
  const { apps, runs } = w.source.getSnapshot()!;
  assert.deepEqual([apps.checkout!.prod!.version, apps.catalog!.prod!.wanted, apps.mailer!.prod!.version], [next, next, now]);
  assert.deepEqual(runs[0]!.items.map((i) => [i.from, i.to, i.mode]), Array(3).fill([now, next, 'deploy']));
  assert.equal(w.github.dispatched.length, 1);
  // What failed can be tried again, and what did not start too.
  await w.release({ env: 'prod', items: [{ app: 'catalog', from: next, to: next }, { app: 'mailer', from: now, to: next }], inOrder: false, block: null });
  assert.equal(w.github.dispatched.length, 2);
});

test('a run that was just started can answer 404: the page keeps what it knows, holds the app, and goes on asking', async (t) => {
  const w = await ready(t);
  let hidden = true;
  w.github.instead = (what) => (!hidden ? undefined : what.endsWith('/actions/runs/1001') ? Response.json({ message: 'Not Found' }, { status: 404 }) : what.endsWith('.yml/runs') ? Response.json({ total_count: 0, workflow_runs: [] }) : undefined);
  await w.release(w.deploy());
  for (let i = 0; i < 5; i++) {
    await w.pass(10_000);
    assert.deepEqual(w.runs(), [['running', 'checkout waiting']]);
  }
  assert.equal(w.github.seen.filter((x) => x.endsWith('/actions/runs/1001')).length, 5);
  assert.equal((await problemOf(w.release(w.deploy()))).code, 'busy');
  hidden = false;
  w.github.step(3);
  await w.pass(10_000);
  assert.deepEqual(w.runs(), [['running', 'checkout running']]);
  assert.equal(w.starts(), 1);
  await t.test('and one that stays away is unknown after a minute, until it shows up', async (t) => {
    const w = await ready(t);
    let hidden = true;
    w.github.instead = (what) => (hidden && /\/actions\/(runs\/1001|workflows\/promote\.yml\/runs)$/.test(what) ? Response.json({ workflow_runs: [], total_count: 0 }, { status: what.endsWith('.yml/runs') ? 200 : 404 }) : undefined);
    await w.release(w.deploy());
    await w.pass(60_000);
    assert.deepEqual(w.runs(), [['running', 'checkout waiting']]);
    await w.pass(10_000);
    assert.deepEqual(w.runs(), [['unknown', 'checkout unknown']]);
    assert.equal(w.source.getSnapshot()!.runs[0]!.missing, true, 'so the page holds its apps');
    hidden = false;
    w.github.step(3);
    assert.equal((await problemOf(w.release(w.deploy()))).code, 'busy', 'the read before a start asks for it again');
    assert.deepEqual([w.runs(), w.starts()], [[['running', 'checkout running']], 1]);
  });
});

test('the script of the workflow breaks: in the plan nothing was released, at an app nobody knows, and the rest is not started', async (t) => {
  const w = await ready(t);
  w.github.breaking.add('plan');
  await w.release(w.deploy());
  w.github.finish();
  await w.pass(10_000);
  const [plan] = w.source.getSnapshot()!.runs;
  assert.deepEqual([plan!.status, plan!.items[0]!.state, plan!.refusal], ['refused', 'not-started', ['BROKEN: TypeError in plan, line 877 of release-prod.py. Nothing was released. The log says more']]);
  w.github.breaking.add('catalog');
  await w.release({ ...w.deploy('catalog', 'mailer'), inOrder: true });
  w.github.finish();
  await w.pass(10_000);
  const [run] = w.source.getSnapshot()!.runs;
  assert.deepEqual([run!.status, ...run!.items.map((i) => i.state)], ['unknown', 'unknown', 'not-started']);
  assert.match(run!.items[0]!.notes!.join(), /^BROKEN: .*Look at Argo CD: it may be released\. The log says more$/);
});

test('a rollback with a block: the version that left is blocked in Git', async (t) => {
  const w = await ready(t);
  await w.release(w.back({ block: 'Refunds are paid twice' }));
  w.github.finish();
  await w.pass(10_000);
  const { apps, blocked, runs } = w.source.getSnapshot()!;
  assert.deepEqual([apps.checkout!.prod!.version, blocked, runs[0]!.status], [w.commits.before, { [`checkout@${w.commits.now}`]: 'Refunds are paid twice' }, 'done']);
});

test('a start needs about 10 requests, and one token goes only to GitHub', async (t) => {
  const w = await ready(t);
  const [token] = [...w.github.tokens.keys()] as [string];
  const asked = w.tab.asked.length;
  await w.release(w.deploy('checkout', 'catalog', 'mailer'));
  const mine = w.tab.asked.slice(asked);
  assert.ok(mine.length <= 10, mine.join('\n'));
  assert.ok(mine.every((x) => x.includes(' https://api.github.com/')), mine.join('\n'));
  assert.equal(mine.at(-1), `POST https://api.github.com/repos/${INFRA}/actions/workflows/promote.yml/dispatches`, 'the start follows the read at once');
  assert.doesNotMatch(JSON.stringify([w.source.getSnapshot(), w.github.dispatched, mine]), new RegExp(token));
});

// ---- with few requests left, and with what a tab keeps in memory
const FEW = 900;
/** What is asked from the click on, by the name of the query or the end of the address. */
const askedBy = async (w: World, job: () => Promise<unknown>) => { const from = w.github.seen.length; await job().catch(() => {}); return w.github.seen.slice(from).map((x) => x.split(/[ /]/).at(-1)!); };

test('few requests left: the read before a start is the same as with many, and says it first', async (t) => {
  const start = (left: number) => async () => {
    const w = await ready(t, (_, { github }) => { (github.installations[0] as any).permissions.checks = undefined; });
    w.github.left.graphql = left;
    await w.pass(60_000);
    await w.pass(1_000); // a moment after a read, so there would be something to take from memory
    const asked = await askedBy(w, () => w.release(w.deploy()));
    return { asked, gaps: w.source.getSnapshot()!.gaps.slice(0, 2).map((g) => g.what) };
  };
  let [many, few]: Awaited<ReturnType<ReturnType<typeof start>>>[] = [];
  await t.test('many', async () => { many = await start(5000)(); });
  t.mock.timers.reset();
  await t.test('few', async () => { few = await start(FEW)(); });
  assert.deepEqual(few!.asked, many!.asked);
  for (const part of ['BoardFile', 'Versions', 'Results', 'Blocked', 'runs']) assert.ok(few!.asked.includes(part), part);
  assert.equal(few!.asked.at(-1), 'dispatches');
  assert.deepEqual([few!.gaps, many!.gaps[0]], [['limit', 'access'], 'access']);
});

test('few requests left: a read before a start that GitHub does not answer starts nothing', async (t) => {
  for (const [part, answer, code] of [
    ['BoardFile', 502, 'github-down'], ['Versions', 502, 'github-down'], ['Results', 502, 'github-down'], ['/runs', 502, 'busy'], ['', 502, 'github-down'], ['', null, 'github-down'], ['', 403, 'github-limit'],
  ] as const) await t.test(`${part || 'everything'}: ${answer ?? 'no connection'}`, async (t) => {
    const w = await ready(t);
    w.github.left.graphql = FEW;
    await w.pass(60_000);
    const seen = w.source.getSnapshot()!;
    w.github.instead = (what) => {
      if (!what.endsWith(part)) return undefined;
      if (answer === null) throw new TypeError('fetch failed');
      return new Response('', { status: answer, headers: answer === 403 ? { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((w.clock.now + HOUR) / 1000) } : {} });
    };
    assert.equal((await problemOf(w.source.release(w.deploy(), seen))).code, code);
    assert.deepEqual([w.starts(), w.github.dispatched], [0, []]);
  });
});

test('few requests left: after a failed read before a start the page reads again in a minute, after a good one in five', async (t) => {
  const w = await ready(t);
  w.github.left.graphql = FEW;
  await w.pass(60_000);
  assert.equal(w.reads(), 2);
  await w.pass(100_000);
  w.github.instead = (what) => (what.endsWith('BoardFile') ? new Response('', { status: 502 }) : undefined);
  assert.equal((await problemOf(w.release(w.deploy()))).code, 'github-down');
  w.github.instead = () => undefined;
  await w.pass(59_999);
  assert.equal(w.reads(), 3);
  await w.pass(1);
  assert.equal(w.reads(), 4);
  await w.pass(200_000);
  await refused(w, { ...w.deploy(), items: [{ app: 'checkout', from: w.commits.before, to: w.commits.next }] }, 'moved', { app: 'checkout' });
  assert.equal(w.reads(), 5);
  await w.pass(299_999);
  assert.equal(w.reads(), 5);
  await w.pass(1);
  assert.equal(w.reads(), 6);
});

test('what a tab keeps in memory decides no start: each thing the checks rely on is asked for again after the click', async (t) => {
  const cases: [string, string, ProblemCode, (w: World) => void][] = [
    ['the file of the board', 'BoardFile', 'moved', (w) => w.file((c) => { c.title = 'Harbor Shop 2'; })],
    ['the version in Git', 'Versions', 'moved', (w) => { w.set('prod', w.commits.before); }],
    ['the result on test', 'Results', 'unhealthy', (w) => { w.infra.status(w.infra.branches.main!, 'argocd/test/checkout', 'FAILURE', '2026-12-22T10:00:00Z'); }],
    ['the blocked versions', 'Blocked', 'blocked', (w) => { w.infra.commit({ files: { 'k8s/blocked.yaml': `blocked:\n- app: checkout\n  version: ${w.commits.next}\n  reason: x\n` } }); }],
    ['the runs', 'runs', 'busy', (w) => { w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'checkout', several: `checkout@${w.commits.next}` } }, w.github.people.hubert!); w.github.dispatched.length = 0; }],
  ];
  for (const [name, part, code, change] of cases) await t.test(name, async (t) => {
    const w = await ready(t);
    w.github.left.graphql = FEW;
    await w.pass(60_000); // the second read has everything in memory that a tab keeps
    const seen = w.source.getSnapshot()!;
    change(w);
    const asked = await askedBy(w, () => refused(w, w.deploy(), code, { app: 'checkout', seen }));
    assert.equal(asked.filter((x) => x === part).length, 1, asked.join());
    await refused(w, w.deploy(), code, { app: 'checkout', seen }); // and the next click asks again
  });
});
