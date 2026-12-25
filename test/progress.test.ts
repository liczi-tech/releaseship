// How far a release is, played against the fake GitHub with a clock of its own. No part of the bar may be full before
// something proved it, and none may become empty again.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { RunItem } from '../src/contract.ts';
import { holdBack } from './fake-github.ts';
import { file, image, INFRA, kustomization, readyShop } from './fixtures/harbor-shop.ts';
import { HOUR, settled, tabs } from './live-page.ts';

const SECOND = 1_000;

/** Mona in front of three apps that wait, and a workflow in which everything takes its time. */
async function shopOf(t: TestContext) {
  const shop = readyShop();
  shop.github.slow = true;
  const open = tabs(t, shop);
  const w = open();
  await w.signedIn();
  const { now, next, before } = shop.commits;
  /** Everything an app was seen in, to prove that it never went back. */
  const seen: string[] = [];
  const run = () => w.source.getSnapshot()!.runs[0]!;
  const item = (app = 'checkout'): RunItem => run().items.find((i) => i.app === app)!;
  const here = {
    ...w, open, run, item, seen,
    get source() { return w.source; },
    say: (app = 'checkout') => { const i = item(app); return `${i.state} ${i.part}${i.result ? ` ${i.result}` : ''}`; },
    deploy: (...apps: string[]) => w.release({ env: 'prod', items: (apps.length ? apps : ['checkout']).map((app) => ({ app, from: now, to: next })), inOrder: false, block: null }),
    inOrder: (...apps: string[]) => w.release({ env: 'prod', items: apps.map((app) => ({ app, from: now, to: next })), inOrder: true, block: null }),
    back: () => w.release({ env: 'prod', items: [{ app: 'checkout', from: now, to: before }], inOrder: false, block: null }),
    /** The workflow goes one step on, and the page looks at it. */
    step: async (times = 1) => { for (; times > 0; times--) { shop.github.step(); await w.pass(10 * SECOND); } },
    asked: () => w.tab.asked.splice(0).filter((x) => x.startsWith('GET https://api') || x.includes('graphql')),
  };
  return here;
}
type Shop = Awaited<ReturnType<typeof shopOf>>;
/** Steps until the job of the app runs: the run, `plan`, its end, and the job. */
const UNTIL_JOB = 3;

test('progress: the release that was measured, step by step', async (t) => {
  const w = await shopOf(t);
  const started = w.clock.now;
  await w.deploy();
  assert.deepEqual([w.say(), w.item().url, w.run().url], ['waiting 1', null, `https://github.com/${INFRA}/actions/runs/1001`], 'the run has a number');
  const at = async (seconds: number, play = () => {}) => { const left = started + seconds * SECOND - w.clock.now; for (let s = 0; s < left; s += SECOND) await w.pass(SECOND); play(); await w.pass(10 * SECOND); };
  await at(20, () => w.github.step());
  assert.equal(w.say(), 'waiting 1', '`plan` runs');
  await at(50, () => w.github.step());
  assert.equal(w.say(), 'waiting 2', 'the checks are done, and the job of the app has not begun');
  await at(65, () => w.github.step());
  assert.deepEqual([w.say(), w.item().url], ['running 2', `https://github.com/${INFRA}/actions/runs/1001/job/5002`]);
  await at(99, () => w.github.step());
  assert.equal(w.say(), 'running 3', 'written to Git');
  await at(240);
  assert.equal(w.say(), 'running 3', 'and more than two minutes without any news prove nothing');
  await at(250, () => w.github.step());
  assert.equal(w.say(), 'running 3 running', 'Argo CD syncs');
  await at(305, () => w.github.step());
  assert.deepEqual([w.say(), w.run().status], ['running 4 done', 'running'], 'healthy, while the workflow still ends');
  await at(325, () => w.github.step());
  assert.deepEqual([w.say(), w.run().status, w.item().took], ['done 4 done', 'done', 305 * SECOND]);
  assert.equal(w.source.getSnapshot()!.apps.checkout!.prod!.health, 'healthy');
  assert.equal(w.github.dispatched.length, 1);
});

test('progress: at most 3 requests every 10 seconds, every 30 with few left, and none on a hidden page', async (t) => {
  for (const [left, often] of [[5000, 10], [900, 30]] as const) await t.test(`${left} left`, async (t) => {
    const w = await shopOf(t);
    await w.deploy();
    w.github.left.core = w.github.left.graphql = left;
    w.github.step(UNTIL_JOB + 1);
    await w.pass(10 * SECOND);
    await w.pass(30 * SECOND);
    w.asked();
    const ticks: string[][] = [];
    for (let s = 0; s < 180; s++) { await w.pass(SECOND); const now = w.asked(); if (now.length) ticks.push(now); }
    const polls = ticks.filter((all) => !all.some((x) => x.includes('promote.yml')));
    // A poll is these three and nothing else: the run, its jobs, and one look at Git and the results.
    for (const poll of polls) assert.deepEqual(poll.map((x) => x.replace(`https://api.github.com/repos/${INFRA}/actions/`, '')), ['GET runs/1001', 'GET runs/1001/jobs?per_page=100', 'POST https://api.github.com/graphql']);
    assert.ok(polls.length >= 180 / often - 4 && polls.length <= 180 / often, `${polls.length} polls`);
    await w.show(false);
    w.asked();
    await w.pass(HOUR / 4);
    assert.deepEqual(w.asked(), []);
  });
});

test('progress: what a release of 6 minutes costs', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  w.asked();
  const steps = [20, 50, 65, 99, 250, 305, 325];
  let polls = 0;
  for (let s = 1; s <= 360; s++) { if (steps.includes(s)) w.github.step(); await w.pass(SECOND); }
  const all = w.asked();
  polls = all.length;
  const rest = all.filter((x) => x.startsWith('GET')).length;
  t.diagnostic(`a release of 6 minutes: ${polls} requests, ${rest} REST and ${polls - rest} GraphQL`);
  assert.equal(w.say(), 'done 4 done');
  assert.ok(polls <= 6 * 6 * 3 + 6 * 8, `${polls}`);
});

test('progress: a job that works for 15 minutes before it writes: what following it costs, with a second tab open', async (t) => {
  const w = await shopOf(t);
  const other = w.open();
  await other.signedIn();
  await w.deploy();
  other.source.refresh(); // it looks at the run too, from the first minute on
  await w.pass(5 * SECOND);
  w.asked();
  const start = { ...w.github.left };
  /** The same release as above, only that its job writes 15 minutes after it began. */
  const steps = [20, 50, 65, 965, 1116, 1171, 1191];
  /** Requests in each second, without those of a read of the whole board, which comes on top. */
  const following: number[] = [];
  let [all, rest] = [0, 0];
  let before = start;
  let hour = { core: 0, graphql: 0 };
  for (let s = 6; s <= 1230; s++) {
    if (steps.includes(s)) w.github.step();
    await w.pass(SECOND);
    const now = w.asked();
    all += now.length;
    rest += now.filter((x) => x.startsWith('GET')).length;
    following.push(now.some((x) => x.includes('promote.yml')) ? 0 : now.length);
    if (s === 120) before = { ...w.github.left };
    if (s === 720) hour = { core: (before.core - w.github.left.core) * 6, graphql: (before.graphql - w.github.left.graphql) * 6 };
    if (s === 960) assert.deepEqual([w.say(), other.source.getSnapshot()!.runs[0]!.items[0]!.part], ['running 2', 2], 'Git has nothing, however long it takes');
    if (s === 980) assert.equal(w.say(), 'running 3');
  }
  assert.equal(w.say(), 'done 4 done');
  const most = Math.max(...following.map((_, i) => following.slice(i, i + 10).reduce((a, b) => a + b, 0)));
  t.diagnostic(`a release of 20 minutes: ${all} requests in one tab, ${rest} REST and ${all - rest} GraphQL. Both tabs: ${start.core - w.github.left.core} REST and ${start.graphql - w.github.left.graphql} GraphQL`);
  t.diagnostic(`a job that goes on and on, both tabs: ${hour.core} REST and ${hour.graphql} GraphQL in an hour. Following asks at most ${most} in 10 seconds`);
  assert.equal(most, 3);
  assert.ok(all <= 20 * (6 * 3 + 8), `${all}`);
  assert.ok(hour.core > 0 && Math.max(hour.core, hour.graphql) < 5000 / 2, JSON.stringify(hour));
});

test('progress: answers that are held back, late or out of order never take a part back', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  await w.step(UNTIL_JOB);
  assert.equal(w.say(), 'running 2');
  // The look at Git hangs, and the time that passes proves nothing.
  const held = holdBack(w.github, /Progress$/);
  w.github.step();
  await w.pass(10 * SECOND);
  await w.pass(5 * SECOND);
  assert.equal(w.say(), 'running 2');
  // Meanwhile a whole read is faster and brings more.
  w.github.step(2);
  held.hold(/^$/);
  w.source.refresh();
  await w.pass(5 * SECOND);
  assert.equal(w.say(), 'running 4 done');
  held.go(/Progress$/); // it has only what was true before
  await settled();
  assert.equal(w.say(), 'running 4 done');
  await w.step();
  assert.equal(w.say(), 'done 4 done');
});

test('progress: an old answer about the jobs, after a newer one, changes nothing', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  await w.step(2);
  assert.equal(w.say(), 'waiting 2');
  /** What GitHub said about the run and its jobs before. */
  const old = await Promise.all(['', '/jobs?per_page=100'].map(async (x) => (await w.github.fetch(`https://api.github.com/repos/${INFRA}/actions/runs/1001${x}`, { method: 'GET' })).json()));
  await w.step(2);
  assert.equal(w.say(), 'running 3');
  w.github.instead = (what) => (what.endsWith('/runs/1001') ? Response.json(old[0]) : what.endsWith('/runs/1001/jobs') ? Response.json(old[1]) : what.endsWith('Progress') ? new Response('', { status: 502 }) : undefined);
  await w.pass(10 * SECOND);
  assert.equal(w.say(), 'running 3');
  await w.pass(60 * SECOND);
  assert.equal(w.say(), 'running 3', 'nor with a whole read');
});

test('progress: refused before the start, there is no run and nothing was sent', async (t) => {
  const w = await shopOf(t);
  w.set('prod', w.commits.before, ['checkout']);
  await assert.rejects(w.deploy(), /Look at the board again/);
  assert.deepEqual([w.source.getSnapshot()!.runs, w.github.dispatched], [[], []]);
});

test('progress: refused by `plan`, it stops at the checks', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  w.set('prod', w.commits.before, ['checkout']);
  await w.step(2);
  assert.deepEqual([w.run().status, w.say()], ['refused', 'not-started 1']);
  assert.match(w.run().refusal[0]!, /changed on prod/);
});

test('progress: refused by the job, it stops before Git, although Git has what somebody else wrote', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  await w.step(UNTIL_JOB);
  w.set('prod', w.commits.before, ['checkout']);
  await w.step();
  assert.deepEqual([w.say(), w.run().status], ['unknown 2', 'unknown']);
  assert.match(w.item().notes![0]!, /changed on prod/);
});

test('progress: a migration that fails stops at Argo CD, with the reason', async (t) => {
  const w = await shopOf(t);
  w.github.failing.add('checkout');
  await w.deploy();
  await w.step(UNTIL_JOB + 3);
  assert.equal(w.say(), 'running 3 failed', 'reported, and the job has not ended');
  await w.step();
  assert.deepEqual([w.say(), w.run().status, w.item().took], ['failed 3 failed', 'failed', undefined]);
  assert.match(w.item().notes![0]!, /checkout FAILED/);
});

test('progress: Argo CD never reports: nobody can tell, whatever the job says', async (t) => {
  const w = await shopOf(t);
  w.github.silent = true;
  await w.deploy();
  await w.step(UNTIL_JOB + 1);
  await w.pass(HOUR / 3);
  assert.equal(w.say(), 'running 3', 'time proves nothing');
  await w.step();
  assert.deepEqual([w.say(), w.run().status], ['unknown 3', 'unknown']);
});

test('attack: the job says success, and nobody reported a result: there is none', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  await w.step(UNTIL_JOB + 1);
  const [run] = w.github.runs;
  [run!.status, run!.conclusion] = ['completed', 'success'];
  Object.assign(run!.jobs[1]!, { status: 'completed', conclusion: 'success' });
  await w.pass(10 * SECOND);
  assert.deepEqual([w.say(), w.item().took], ['done 3', undefined]);
});

test('attack: an older good result of the same version, and one of another version, are not the result of this run', async (t) => {
  const w = await shopOf(t);
  // Production ran `before` once, and its result was good. A rollback to it begins.
  await w.back();
  await w.step(UNTIL_JOB);
  assert.equal(w.say(), 'running 2');
  // Test reports something, and the version that is still there is reported once more.
  const at = new Date(w.clock.now).toISOString();
  const old = [...w.infra.commits.values()].find((c) => c.files[file('prod', 'checkout')]?.includes(w.commits.before))!;
  const now = [...w.infra.commits.values()].findLast((c) => c.files[file('prod', 'checkout')]?.includes(w.commits.now))!;
  w.infra.status(old.oid, 'argocd/prod/checkout', 'SUCCESS', at);
  w.infra.status(now.oid, 'argocd/prod/checkout', 'SUCCESS', at);
  w.infra.status(now.oid, 'argocd/test/checkout', 'SUCCESS', at);
  await w.pass(10 * SECOND);
  assert.equal(w.say(), 'running 2');
  await w.pass(60 * SECOND);
  assert.equal(w.say(), 'running 2');
});

test('progress: a version that Git already asked for says nothing new, so the good end of the job is no result', async (t) => {
  const w = await shopOf(t);
  w.set('prod', w.commits.next, ['checkout']); // released and healthy before
  await w.pass(60 * SECOND);
  await w.pass(HOUR);
  const { next } = w.commits;
  w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'checkout', several: `checkout@${next}`, in_order: 'false', seen: `checkout@${next}`, block: '', dry_run: 'false' } }, w.github.people.hubert!);
  await w.pass(60 * SECOND);
  await w.step(UNTIL_JOB);
  assert.equal(w.say(), 'running 2');
  await w.step();
  assert.deepEqual([w.say(), w.item().took], ['done 2', undefined]);
});

test('progress: cancelled before Git, and after it', async (t) => {
  for (const [steps, expected] of [[UNTIL_JOB - 1, 'not-started 2'], [UNTIL_JOB, 'unknown 2'], [UNTIL_JOB + 2, 'unknown 3 running']] as const) await t.test(expected, async (t) => {
    const w = await shopOf(t);
    await w.deploy();
    await w.step(steps);
    w.github.cancel(w.github.runs[0]!);
    await w.pass(10 * SECOND);
    assert.deepEqual([w.say(), w.item().took], [expected, undefined]);
  });
});

test('progress: a second try begins again, says so, and does not count what the first one had', async (t) => {
  const w = await shopOf(t);
  w.github.failing.add('checkout');
  await w.deploy();
  await w.step(UNTIL_JOB + 4);
  assert.deepEqual([w.say(), w.run().attempt], ['failed 3 failed', undefined]);
  await w.pass(5 * 60 * SECOND);
  const [run] = w.github.runs;
  w.github.rerun(run!);
  const began = new Date(w.clock.now).toISOString().replace('.000Z', 'Z');
  await w.pass(60 * SECOND);
  assert.deepEqual([w.say(), w.run().attempt, w.run().since, w.run().status], ['waiting 2', 2, began, 'running'], '`plan` was good and does not run again');
  // An answer about the first try that comes late does not end the second one.
  w.github.instead = (what) => (what.endsWith('/runs/1001') ? Response.json({ id: 1001, display_title: run!.title, created_at: run!.at, updated_at: run!.at, status: 'completed', run_attempt: 1, actor: { id: 1 } }) : undefined);
  await w.pass(10 * SECOND);
  w.github.instead = () => undefined;
  assert.deepEqual([w.run().attempt, w.run().status], [2, 'running']);
  await w.step();
  assert.equal(w.say(), 'running 2');
  const wrote = w.infra.commit({ files: { 'k8s/prod/checkout/again.yaml': '1' }, at: new Date(w.clock.now).toISOString() }); // the same version once more
  w.infra.status(wrote, 'argocd/prod/checkout', 'PENDING', new Date(w.clock.now).toISOString());
  await w.pass(10 * SECOND);
  assert.equal(w.say(), 'running 3 running');
  await w.pass(5 * SECOND);
  w.infra.status(wrote, 'argocd/prod/checkout', 'SUCCESS', new Date(w.clock.now).toISOString());
  await w.pass(10 * SECOND);
  assert.equal(w.say(), 'running 4 done');
});

test('progress: when only the failed app is tried again, the other one keeps its result and its time', async (t) => {
  const w = await shopOf(t);
  w.github.failing.add('checkout');
  await w.deploy('mailer', 'checkout');
  await w.step(UNTIL_JOB + 4);
  const took = w.item('mailer').took;
  assert.deepEqual([w.say('mailer'), w.say('checkout'), took], ['done 4 done', 'failed 3 failed', (UNTIL_JOB + 2) * 10 * SECOND]);
  await w.pass(60 * SECOND);
  w.github.rerun(w.github.runs[0]!);
  await w.pass(60 * SECOND);
  assert.deepEqual([w.run().attempt, w.say('mailer'), w.item('mailer').took, w.say('checkout')], [2, 'done 4 done', took, 'waiting 2']);
});

test('progress: several apps that fail at once cost no more than three requests each time, and every reason comes', async (t) => {
  const w = await shopOf(t);
  const apps = ['catalog', 'checkout', 'mailer'];
  await w.deploy(...apps);
  await w.step(UNTIL_JOB + 1);
  const [run] = w.github.runs;
  const end = (name: string) => Object.assign(run!.jobs.find((j) => j.name === name)!, { status: 'completed', conclusion: 'failure', annotations: [{ annotation_level: 'failure', title: '', message: `${name} is UNKNOWN: x`, path: '.github' }] });
  end('catalog'); end('checkout');
  w.asked();
  await w.pass(10 * SECOND);
  const polled = w.asked();
  const poll = polled.slice(0, polled.findIndex((x) => x.includes('promote.yml') || x.includes('BoardFile')) + 1 || undefined).filter((x) => /runs\/1001|annotations/.test(x));
  assert.equal(poll.length, 3, poll.join());
  await w.pass(60 * SECOND);
  assert.deepEqual(['catalog', 'checkout'].map((app) => w.item(app).notes), [['catalog is UNKNOWN: x'], ['checkout is UNKNOWN: x']]);
  assert.equal(w.run().status, 'running');
});

test('progress: a rollback has the same parts', async (t) => {
  const w = await shopOf(t);
  await w.back();
  const all = [w.say()];
  for (let i = 0; i < 7; i++) { await w.step(); all.push(w.say()); }
  assert.deepEqual(all, ['waiting 1', 'waiting 1', 'waiting 2', 'running 2', 'running 3', 'running 3 running', 'running 4 done', 'done 4 done']);
  assert.equal(w.item().mode, 'rollback');
});

test('progress: two apps in an order, each with its own', async (t) => {
  const w = await shopOf(t);
  await w.inOrder('mailer', 'checkout');
  await w.step(UNTIL_JOB + 2);
  assert.deepEqual([w.run().inOrder, w.say('mailer'), w.say('checkout')], [true, 'running 3 running', 'waiting 2']);
  await w.step(2);
  assert.deepEqual([w.say('mailer'), w.say('checkout')], ['done 4 done', 'waiting 2']);
  await w.step(2);
  assert.deepEqual([w.say('mailer'), w.say('checkout')], ['done 4 done', 'running 3']);
});

test('progress: the run of somebody else, and a reload in the middle, are as far as they are', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  await w.step(UNTIL_JOB + 2);
  await w.load();
  assert.deepEqual([w.say(), w.run().startedBy, w.run().since], ['running 3 running', 'elsewhere', undefined], 'at once, with the first read');
  const other = w.open();
  await other.signedIn('hubert');
  assert.deepEqual([other.source.getSnapshot()!.runs[0]!.items[0]!.part, other.source.getSnapshot()!.runs[0]!.items[0]!.result], [3, 'running']);
  await w.step(2);
  assert.equal(w.say(), 'done 4 done');
});

test('progress: signed out in the middle, nothing is asked for and nothing moves', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  await w.step(UNTIL_JOB + 1);
  w.github.step(3);
  await w.pass(8 * HOUR);
  const [problem, said] = [w.source.getProblem()!.code, w.say()];
  assert.deepEqual([problem, said], ['signed-out', 'running 3'], 'the last thing that was read');
  w.asked();
  await w.pass(HOUR);
  assert.deepEqual(w.asked(), []);
});

test('progress: a trial has only the checks, and looks at Git for nothing', async (t) => {
  const shop = readyShop();
  shop.config.dryRun = true;
  shop.github.slow = true;
  const w = tabs(t, shop)();
  await w.signedIn();
  await w.release({ env: 'prod', items: [{ app: 'checkout', from: shop.commits.now, to: shop.commits.next }], inOrder: false, block: null });
  const item = () => { const r = w.source.getSnapshot()!.runs[0]!; return [r.status, r.items[0]!.state, r.items[0]!.part]; };
  assert.deepEqual(item(), ['running', 'waiting', 1]);
  shop.github.step(2);
  await w.pass(10 * SECOND);
  assert.deepEqual(item(), ['done', 'not-started', 2]);
  assert.equal(w.tab.asked.length > 0 && shop.github.seen.some((x) => x.endsWith('Progress')), false);
});

test('attack: a merge hides which version a result belongs to, so the quick look does not count it', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  await w.step(UNTIL_JOB + 1);
  const { main } = w.infra.branches;
  const at = new Date(w.clock.now).toISOString();
  // On a branch from before the release somebody goes back to the old version, and the merge keeps that.
  const side = w.infra.commit({ branch: 'side', parents: [w.infra.commits.get(main!)!.parents[0]!], at, files: { 'README.md': 'x' } });
  const merge = w.infra.commit({ parents: [main!, side], at, files: { [file('prod', 'checkout')]: kustomization({ checkout: `sha-${w.commits.now}` }) } });
  w.infra.status(merge, 'argocd/prod/checkout', 'SUCCESS', at);
  await w.pass(10 * SECOND);
  assert.equal(w.say(), 'running 3');
});

test('progress: the time counts from the click, also when the clock of the computer is wrong', async (t) => {
  const w = await shopOf(t);
  const github = w.github.now;
  w.github.now = () => github() + 5 * 60 * SECOND; // this computer is 5 minutes behind
  const click = w.clock.now;
  await w.deploy();
  await w.step();
  assert.equal(Date.parse(w.run().since!), click);
  await w.step(6);
  assert.deepEqual([w.say(), w.item().took], ['done 4 done', 50 * SECOND], 'and what it took is told by GitHub alone');
});

// ---- each of these is a way to a wrong "Healthy", or to a bar that goes back
const iso = (time: number) => new Date(time).toISOString();
/** Somebody else starts one app in GitHub. */
const byHubert = (w: Shop, dryRun = false) => {
  const { now, next } = w.commits;
  w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'checkout', several: `checkout@${next}`, in_order: 'false', seen: `checkout@${now}`, block: '', dry_run: String(dryRun) } }, w.github.people.hubert!);
  return w.github.runs.at(-1)!;
};

test('attack: somebody else releases the same version while this run still checks its list', async (t) => {
  const w = await shopOf(t);
  const other = byHubert(w);
  w.github.step(2, [other]);
  const mine = byHubert(w);
  await w.pass(60 * SECOND);
  w.github.step(1, [mine]); // its `plan` runs on
  for (let i = 0; i < 5; i++) { w.github.step(1, [other]); await w.pass(10 * SECOND); }
  await w.pass(60 * SECOND);
  assert.deepEqual([w.run().id, w.say()], [String(mine.id), 'waiting 1'], 'Git has it, and it is healthy, but not by this run');
  assert.equal(w.source.getSnapshot()!.runs[1]!.items[0]!.result, 'done');
});

test('attack: after the good result Argo CD begins once more: the bar does not go back, and it is not healthy any more', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  await w.step(UNTIL_JOB + 3);
  assert.equal(w.say(), 'running 4 done');
  const { took } = w.item();
  const tip = w.infra.commit({ at: iso(w.clock.now), files: { 'README.md': 'x' } });
  w.infra.status(tip, 'argocd/prod/checkout', 'PENDING', iso(w.clock.now));
  await w.pass(10 * SECOND);
  assert.deepEqual([w.say(), w.item().took], ['running 4 running', undefined]);
  w.infra.status(tip, 'argocd/prod/checkout', 'FAILURE', iso(w.clock.now));
  await w.pass(10 * SECOND);
  assert.equal(w.say(), 'running 4 failed');
  w.infra.status(tip, 'argocd/prod/checkout', 'SUCCESS', iso(w.clock.now));
  await w.pass(10 * SECOND);
  assert.equal(w.say(), 'running 4 done');
  assert.ok(w.item().took! > took!, 'it counts since it is good');
  const since = w.item().took;
  w.infra.status(tip, 'argocd/prod/checkout', 'SUCCESS', iso(w.clock.now)); // said again
  await w.step();
  assert.deepEqual([w.say(), w.item().took], ['done 4 done', since]);
});

test('attack: Git had the version before, and only other lines of the file changed since the run began', async (t) => {
  const w = await shopOf(t);
  w.set('prod', w.commits.next, ['checkout'], 'FAILURE');
  await w.pass(60 * SECOND);
  await w.release({ env: 'prod', items: [{ app: 'checkout', from: w.commits.next, to: w.commits.next }], inOrder: false, block: null });
  await w.step(UNTIL_JOB);
  for (let i = 0; i < 6; i++) w.infra.commit({ at: iso(w.clock.now), files: { [file('prod', 'checkout')]: kustomization({ checkout: `sha-${w.commits.next}` }, `namePrefix: a${i}-\n`) } });
  await w.pass(10 * SECOND);
  assert.equal(w.say(), 'running 2', 'the oldest of the few edits that were read is not when it was written');
});

test('attack: a merge hides that a commit with a good result had another version', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  await w.step(UNTIL_JOB + 1);
  assert.equal(w.say(), 'running 3');
  const [path, at] = [file('prod', 'checkout'), iso(w.clock.now)];
  const release = w.infra.branches.main!;
  const text = w.infra.commits.get(release)!.files[path]!;
  const side = w.infra.commit({ branch: 'side', parents: [w.infra.commits.get(release)!.parents[0]!], at, files: { 'README.md': 'x' } });
  const undone = w.infra.commit({ parents: [release, side], at, files: { [path]: kustomization({ checkout: `sha-${w.commits.now}` }) } });
  w.infra.status(undone, 'argocd/prod/checkout', 'SUCCESS', at); // the old version runs well
  w.infra.commit({ parents: [undone, release], at, files: { [path]: text } });
  await w.pass(10 * SECOND);
  assert.equal(w.say(), 'running 3');
  await w.pass(60 * SECOND);
  assert.equal(w.say(), 'running 3', 'and the whole read looks into the file');
});

test('attack: GitHub gives only a part of the answer', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  await w.step(UNTIL_JOB);
  let whole = false;
  w.github.instead = async (what, body) => {
    if (!what.endsWith('Progress') || whole) return undefined;
    whole = true;
    const answer = await (await w.github.fetch('https://api.github.com/graphql', { method: 'POST', body: JSON.stringify(body) })).json();
    whole = false;
    return Response.json({ ...answer, errors: [{ type: 'SERVICE_UNAVAILABLE', path: ['r0', 'ref', 'target', 'history'] }] });
  };
  w.github.step(3);
  await w.pass(10 * SECOND);
  assert.equal(w.say(), 'running 2');
  w.github.instead = () => undefined;
  await w.pass(10 * SECOND);
  assert.equal(w.say(), 'running 4 done');
});

test('attack: a trial that the workflow does not obey has no result, and Git is not asked about it', async (t) => {
  const w = await shopOf(t);
  const run = byHubert(w, true);
  run.inputs.dry_run = 'false';
  await w.pass(60 * SECOND);
  await w.step(UNTIL_JOB + 3);
  assert.deepEqual([w.run().dryRun, w.say()], [true, 'running 2']);
  assert.equal(w.github.seen.some((x) => x.endsWith('Progress')), false);
  await w.step();
  await w.pass(60 * SECOND);
  assert.equal(w.say(), 'unknown 2');
});

test('progress: a job without a word about its failure costs no request more', async (t) => {
  const w = await shopOf(t);
  await w.deploy('catalog', 'checkout');
  await w.step(UNTIL_JOB);
  Object.assign(w.github.runs[0]!.jobs.find((j) => j.name === 'catalog')!, { status: 'completed', conclusion: 'failure', annotations: [] });
  await w.pass(10 * SECOND);
  w.asked();
  for (let i = 0; i < 4; i++) { await w.pass(10 * SECOND); const now = w.asked(); assert.equal(now.length, 3, now.join()); }
});

test('progress: production in another repository, on another branch, and an app that is not there', async (t) => {
  const shop = readyShop();
  shop.github.slow = true;
  const [checkout, mailer] = [shop.config.apps[1]!, shop.config.apps[2]!];
  mailer.versions.prod = { repo: 'harbor-shop/prod', branch: 'live', file: 'mailer.yaml', image: image('mailer') };
  const prod = shop.github.repo('harbor-shop/prod');
  prod.commit({ branch: 'live', files: { 'mailer.yaml': kustomization({ mailer: `sha-${shop.commits.now}` }) } });
  const w = tabs(t, shop)();
  await w.signedIn();
  // This workflow writes elsewhere, so the two are played by hand.
  const at = () => iso(w.clock.now);
  w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'mailer', several: `mailer@${shop.commits.next}, checkout@${shop.commits.next}`, in_order: 'false', seen: '', block: '', dry_run: 'false' } }, w.github.people.hubert!);
  const job = (id: number, name: string, status: string) => ({ id, name, status, conclusion: status === 'completed' ? 'success' : null, started_at: at(), completed_at: null, steps: [], annotations: [] });
  Object.assign(w.github.runs[0]!, { status: 'in_progress', jobs: [job(1, 'plan', 'completed'), job(2, 'mailer', 'in_progress'), job(3, checkout.id, 'in_progress')] });
  await w.pass(60 * SECOND);
  const wrote = prod.commit({ branch: 'live', at: at(), files: { 'mailer.yaml': kustomization({ mailer: `sha-${shop.commits.next}` }) } });
  prod.status(wrote, 'argocd/prod/mailer', 'SUCCESS', at());
  const asked = w.github.seen.length;
  await w.pass(10 * SECOND);
  assert.equal(w.github.seen.slice(asked).filter((x) => x.endsWith('Progress')).length, 1, 'one request for both places');
  assert.deepEqual(w.source.getSnapshot()!.runs[0]!.items.map((i) => [i.app, i.part, i.result]), [['mailer', 4, 'done'], ['checkout', 2, undefined]]);
});

// ---- found by a reviewer who tried to break it
/** Somebody else starts any version in GitHub, and it runs to its end. */
const another = async (w: Shop, to: string) => {
  w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'checkout', several: `checkout@${to}`, in_order: 'false', seen: '', block: '', dry_run: 'false' } }, w.github.people.hubert!);
  await w.pass(60 * SECOND);
  await w.step(UNTIL_JOB + 4);
  await w.pass(60 * SECOND);
};
const first = (w: Shop) => { const run = w.source.getSnapshot()!.runs.find((r) => r.id === '1001')!; const [i] = run.items; return [run.status, `${i!.state} ${i!.part} ${i!.result}`, i!.took]; };

test('attack: the name of a run has a short version, and a later read loses the releases', async (t) => {
  const w = await shopOf(t);
  w.github.dispatch(INFRA, 'promote.yml', { ref: 'main', inputs: { app: 'checkout', several: `checkout@${w.commits.next.slice(0, 7)}`, in_order: 'false', seen: '', block: '', dry_run: 'false' } }, w.github.people.hubert!);
  await w.pass(60 * SECOND);
  await w.step(UNTIL_JOB + 3);
  assert.equal(w.say(), 'running 4 done');
  let inside = false;
  w.github.instead = async (what, body) => {
    if (inside || !what.endsWith(' Versions')) return undefined;
    inside = true;
    const answer: any = await (await w.github.fetch('https://api.github.com/graphql', { method: 'POST', body: JSON.stringify(body) })).json();
    inside = false;
    const { ref, object } = answer.data.repository;
    const errors: object[] = [];
    for (const [i, [, path]] of [...(body as any).query.matchAll(/f\d+: history\(first: \d+, (?:after: "[^"]*", )?path: "([^"]+)"/g)].entries()) if (path.includes('checkout')) { (ref?.target ?? object)[`f${i}`] = null; errors.push({ type: 'SERVICE_UNAVAILABLE', path: ['repository', 'ref', 'target', `f${i}`] }); }
    return Response.json({ ...answer, errors });
  };
  await w.pass(60 * SECOND);
  assert.deepEqual([w.say(), w.item().to], ['running 4 done', w.commits.next]);
});

test('attack: all jobs of a healthy run are tried again, and GitHub still lists those of the first try', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  await w.step(UNTIL_JOB + 4);
  assert.equal(w.say(), 'done 4 done');
  const old = await (await w.github.fetch(`https://api.github.com/repos/${INFRA}/actions/runs/1001/jobs`, { method: 'GET' })).json();
  await w.pass(60 * SECOND);
  const run = w.github.runs[0]!;
  run.jobs = run.jobs.map((j) => ({ ...j, conclusion: 'failure' })); // so that the fake runs all of them again
  w.github.rerun(run);
  w.github.instead = (what) => (what.endsWith('/runs/1001/jobs') ? Response.json(old) : undefined);
  await w.pass(60 * SECOND);
  assert.deepEqual([w.run().attempt, w.say()], [2, 'waiting 1'], 'the good result was the one of the first try');
  w.github.instead = () => undefined;
  await w.pass(10 * SECOND);
  assert.deepEqual([w.run().status, w.say()], ['running', 'waiting 1']);
});

test('attack: minutes after a release Argo CD syncs again: the release did not take longer for it', async (t) => {
  const w = await shopOf(t);
  await w.deploy();
  await w.step(UNTIL_JOB + 4);
  const took = w.item().took!;
  await w.pass(5 * 60 * SECOND);
  const tip = w.infra.commit({ at: iso(w.clock.now), files: { 'README.md': 'x' } });
  w.infra.status(tip, 'argocd/prod/checkout', 'PENDING', iso(w.clock.now));
  await w.pass(60 * SECOND);
  assert.deepEqual([w.say(), w.item().took], ['done 4 running', undefined]);
  w.infra.status(tip, 'argocd/prod/checkout', 'SUCCESS', iso(w.clock.now));
  await w.pass(60 * SECOND);
  assert.deepEqual([w.say(), w.item().took], ['done 4 done', took]);
  await w.load();
  assert.deepEqual([w.say(), w.item().took], ['done 4 done', undefined], 'after a reload nobody can tell how long it took');
});

test('attack: a later run brings the same version, and its result is not the one of the run before', async (t) => {
  await t.test('which had failed', async (t) => {
    const w = await shopOf(t);
    w.github.failing.add('checkout');
    await w.deploy();
    await w.step(UNTIL_JOB + 4);
    assert.deepEqual(first(w), ['failed', 'failed 3 failed', undefined]);
    await another(w, w.commits.now);
    await another(w, w.commits.next);
    assert.deepEqual(first(w), ['failed', 'failed 3 failed', undefined]);
  });
  await t.test('which had no result', async (t) => {
    const w = await shopOf(t);
    await w.deploy();
    await w.step(UNTIL_JOB + 1);
    const [run] = w.github.runs;
    Object.assign(run!, { status: 'completed', conclusion: 'success' });
    Object.assign(run!.jobs[1]!, { status: 'completed', conclusion: 'success', completed_at: iso(w.clock.now) });
    await w.pass(10 * SECOND);
    await another(w, w.commits.now);
    await another(w, w.commits.next);
    assert.deepEqual(first(w), ['done', 'done 3 undefined', undefined]);
  });
  await t.test('which was cancelled before it wrote', async (t) => {
    const w = await shopOf(t);
    await w.deploy();
    await w.step(UNTIL_JOB);
    w.github.cancel(w.github.runs[0]!);
    await w.pass(10 * SECOND);
    await another(w, w.commits.next);
    assert.deepEqual(first(w), ['unknown', 'unknown 2 undefined', undefined]);
  });
});

test('attack: a trial in which the workflow runs another app than the one that was asked for', async (t) => {
  const shop = readyShop();
  shop.config.dryRun = true;
  const w = tabs(t, shop)();
  await w.signedIn();
  await w.release({ env: 'prod', items: [{ app: 'checkout', from: shop.commits.now, to: shop.commits.next }], inOrder: false, block: null });
  shop.github.step(2);
  const [run] = shop.github.runs;
  run!.jobs.push({ ...run!.jobs[0]!, id: 9001, name: 'catalog' });
  await w.pass(10 * SECOND);
  assert.equal(w.source.getSnapshot()!.runs[0]!.status, 'unknown', 'nobody may say that nothing was deployed');
});
