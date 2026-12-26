// What the board says about a run, from answers in the shape of test/fixtures/runs.json.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Deployment, Release, Run } from '../src/contract.ts';
import { createGitHub } from '../src/github/client.ts';
import { createRuns, listIn } from '../src/github/runs.ts';
import { board, INFRA, readyShop, service } from './fixtures/harbor-shop.ts';
import { tabs } from './live-page.ts';

const recorded = JSON.parse(readFileSync(new URL('./fixtures/runs.json', import.meta.url), 'utf8'));
const NOW = Date.parse('2026-12-23T23:07:00Z');
const [ONE, TWO] = ['1'.repeat(40), '2'.repeat(40)];
const config = board(['checkout', 'catalog', 'mailer'].map((id) => service(id)));
const releases = Object.fromEntries(config.apps.map((a) => [a.id, [TWO, ONE].map((version) => ({ version }) as Release)]));
const deployed = (app: string, status: Deployment['status'], more: Partial<Deployment> = {}): Deployment => ({ id: `${app}-${status}`, app, env: 'prod', from: ONE, to: TWO, by: null, at: '2026-12-23T23:06:00Z', mode: 'deploy', status, url: null, ...more });

const step = (conclusion: string | null, status = 'completed') => ({ name: 'x', status, conclusion, number: 1 });
const [planned, skipped] = recorded['dry run, accepted'].jobs;
const refusedPlan = recorded['dry run, refused by the plan'].jobs[0];
/** A job in the recorded shape. */
const job = (name: string, more: object = {}) => ({ ...planned, id: 7000 + name.length, name, ...more });
const run = (more: object = {}) => ({ ...recorded['dry run, accepted'].run, display_title: `Release checkout@${TWO}`, ...more });

/** GitHub with these runs, each with its jobs and the annotations of `plan`. */
function gitHub(first: { run: any; jobs?: any[] | null; notes?: any[] | Response }[]) {
  const w = {
    all: first, asked: [] as string[], now: NOW,
    instead: (_: string): Response | undefined => undefined,
    runs: undefined as unknown as ReturnType<typeof createRuns>,
    show: async (deployments: Deployment[] = []): Promise<Run[]> => { w.gaps = await w.runs.read(config); return w.runs.shown(config, { releases, deployments }); },
    gaps: [] as unknown[],
  };
  const fetch = async (input: any) => {
    const { pathname, searchParams, origin } = new URL(String(input));
    assert.equal(origin, 'https://api.github.com');
    const path = pathname.replace(`/repos/${INFRA}/`, '');
    w.asked.push(path);
    const other = w.instead(path);
    if (other) return other;
    if (path === 'actions/workflows/promote.yml/runs') {
      assert.deepEqual(Object.fromEntries(searchParams), { event: 'workflow_dispatch', branch: 'main', per_page: '30' });
      return Response.json({ total_count: w.all.length, workflow_runs: w.all.map((r) => r.run) });
    }
    const mine = w.all.find((r) => path.startsWith(`actions/runs/${r.run.id}`) || (r.jobs ?? []).some((j) => path === `check-runs/${/\d+$/.exec(j.check_run_url)?.[0]}/annotations`));
    if (!mine) return Response.json({ message: 'Not Found' }, { status: 404 });
    if (path.endsWith('/jobs')) return mine.jobs === null ? new Response('', { status: 500 }) : Response.json({ total_count: mine.jobs?.length ?? 0, jobs: mine.jobs ?? [] });
    if (path.endsWith('/annotations')) return mine.notes instanceof Response ? mine.notes : Response.json(mine.notes ?? []);
    return Response.json(mine.run);
  };
  w.runs = createRuns({ github: createGitHub({ token: 't', fetch: fetch as typeof globalThis.fetch, now: () => w.now }), person: 1, now: () => w.now });
  return w;
}
const one = async (r: object, jobs: any[] | null, deployments: Deployment[] = [], notes?: any[] | Response) => (await gitHub([{ run: run(r), jobs, ...(notes ? { notes } : {}) }]).show(deployments))[0]!;
const states = (r: Run) => r.items.map((i) => `${i.app} ${i.state}`);

test('runs, the recorded answers: a trial that was accepted, and one that was refused', async () => {
  const said = await Promise.all(['dry run, accepted', 'dry run, refused by the plan'].map(async (name) => {
    const { run, jobs, 'annotations of plan': notes } = recorded[name];
    return (await gitHub([{ run, jobs, notes }]).show())[0]!;
  }));
  const item = { app: 'checkout', from: null, to: TWO, mode: null, state: 'not-started', part: 2, url: null };
  assert.deepEqual(said, [
    { id: '1001', env: 'prod', target: 'cluster', startedBy: 'elsewhere', at: '2026-12-23T23:05:03Z', inOrder: false, dryRun: true, status: 'done', url: `https://github.com/${INFRA}/actions/runs/1001`, refusal: [], items: [item] },
    { id: '1002', env: 'prod', target: 'cluster', startedBy: 'elsewhere', at: '2026-12-23T23:05:48Z', inOrder: false, dryRun: true, status: 'refused', url: `https://github.com/${INFRA}/actions/runs/1002`, items: [{ ...item, part: 1 }],
      refusal: [`Refused: checkout changed on prod since you looked: you saw ${TWO}, prod now runs sha-${ONE}. Look again`] },
  ]);
});

test('runs, the state of an app: every line of the table', async () => {
  const failure = [deployed('checkout', 'failed')];
  for (const [name, jobs, deployments, expected] of [
    ['no job yet', [planned], [], 'waiting'],
    ['queued', [job('checkout', { status: 'queued', conclusion: null, steps: [] })], [], 'waiting'],
    ['waiting', [job('checkout', { status: 'waiting', conclusion: null, steps: [] })], [], 'waiting'],
    ['pending', [job('checkout', { status: 'pending', conclusion: null, steps: [] })], [], 'waiting'],
    ['in progress', [job('checkout', { status: 'in_progress', conclusion: null })], [], 'running'],
    ['success', [job('checkout')], [], 'done'],
    ['success, and Argo CD says so', [job('checkout')], [deployed('checkout', 'done')], 'done'],
    ['success, but Argo CD says that it failed', [job('checkout')], failure, 'unknown'],
    ['failure, and Argo CD says so', [job('checkout', { conclusion: 'failure' })], failure, 'failed'],
    ['timed out, and Argo CD says that it failed', [job('checkout', { conclusion: 'timed_out' })], failure, 'failed'],
    ['failure, without a result', [job('checkout', { conclusion: 'failure' })], [deployed('checkout', 'unknown')], 'unknown'],
    ['failure, but Argo CD says that it is healthy', [job('checkout', { conclusion: 'failure' })], [deployed('checkout', 'done')], 'unknown'],
    ['failure of another version', [job('checkout', { conclusion: 'failure' })], [deployed('checkout', 'failed', { to: ONE })], 'unknown'],
    ['failure, and the last failure of this version is from another time', [job('checkout', { conclusion: 'failure' })], [deployed('checkout', 'done', { to: ONE }), deployed('checkout', 'failed', { at: '2026-12-01T00:00:00Z' })], 'unknown'],
    ['skipped', [job('checkout', { conclusion: 'skipped', steps: [] })], [], 'not-started'],
    ['cancelled before a step ran', [job('checkout', { conclusion: 'cancelled', steps: [] })], [], 'not-started'],
    ['cancelled later', [job('checkout', { conclusion: 'cancelled', steps: [step('success'), step('cancelled')] })], [], 'unknown'],
    ['cancelled in its first step', [job('checkout', { conclusion: 'cancelled', steps: [step('cancelled'), step('skipped')] })], [], 'unknown'],
    ['cancelled later, and it failed', [job('checkout', { conclusion: 'cancelled', steps: [step('success')] })], failure, 'unknown'],
    ['a conclusion that nobody knows', [job('checkout', { conclusion: 'neutral' })], failure, 'unknown'],
    ['a status that nobody knows', [job('checkout', { status: 'dreaming', conclusion: null })], [], 'unknown'],
    ['a job of another name', [planned, job('release (checkout)'), job('Checkout'), skipped], [], 'waiting'],
  ] as [string, any[], Deployment[], string][]) {
    const found = await one({ status: 'in_progress', conclusion: null }, jobs, deployments);
    assert.deepEqual([found.status, found.items[0]!.state], ['running', expected], name);
  }
});

test('runs, the state of a run: every line of the table', async () => {
  const title = { display_title: `Release checkout@${TWO}, catalog@${TWO}` };
  const bad = job('catalog', { conclusion: 'failure' });
  for (const [name, more, jobs, deployments, expected] of [
    ['not completed', { status: 'queued', conclusion: null }, [], [], ['running', 'checkout waiting', 'catalog waiting']],
    ['one is done, the run goes on', { status: 'in_progress', conclusion: null }, [planned, job('checkout')], [], ['running', 'checkout done', 'catalog waiting']],
    ['plan failed', {}, [refusedPlan, skipped], [], ['refused', 'checkout not-started', 'catalog not-started']],
    ['every app is done', {}, [planned, job('checkout'), job('catalog')], [], ['done', 'checkout done', 'catalog done']],
    ['an app failed', {}, [planned, job('checkout'), bad], [deployed('catalog', 'failed')], ['failed', 'checkout done', 'catalog failed']],
    ['an app failed, and nobody knows how', {}, [planned, job('checkout'), bad], [], ['unknown', 'checkout done', 'catalog unknown']],
    ['a failure in the middle of an order', {}, [planned, job('checkout', { conclusion: 'failure' }), job('catalog', { conclusion: 'cancelled', steps: [] })], [deployed('checkout', 'failed')], ['failed', 'checkout failed', 'catalog not-started']],
    ['nothing started, although it is no trial', {}, [planned, skipped], [], ['unknown', 'checkout unknown', 'catalog unknown']],
    ['every app was skipped, although it is no trial', {}, [planned, job('checkout', { conclusion: 'skipped', steps: [] }), job('catalog', { conclusion: 'skipped', steps: [] })], [], ['unknown', 'checkout not-started', 'catalog not-started']],
    ['nobody knows which apps it had', { display_title: 'Release to production' }, [planned, skipped], [], ['unknown']],
    ['plan was cancelled', {}, [job('plan', { conclusion: 'cancelled' }), skipped], [], ['unknown', 'checkout unknown', 'catalog unknown']],
    ['plan failed in a second try, after an app had begun', {}, [refusedPlan, job('checkout')], [], ['unknown', 'checkout done', 'catalog unknown']],
    ['no jobs at all', {}, [], [], ['unknown', 'checkout unknown', 'catalog unknown']],
    ['the jobs cannot be read', {}, null, [], ['unknown', 'checkout unknown', 'catalog unknown']],
    ['it ended, and its last job does not say so yet', {}, [planned, job('checkout'), job('catalog', { status: 'in_progress', conclusion: null })], [], ['running', 'checkout done', 'catalog running']],
    ['an app was cancelled before a step in a second try, and nobody knows what the first one did', { run_attempt: 2 }, [planned, job('checkout', { conclusion: 'cancelled', steps: [] }), job('catalog')], [], ['unknown', 'checkout unknown', 'catalog done']],
    ['plan refused a second try, and nobody knows what the first one did', { run_attempt: 2 }, [refusedPlan, skipped], [], ['unknown', 'checkout unknown', 'catalog unknown']],
  ] as [string, object, any[] | null, Deployment[], string[]][]) {
    const found = await one({ ...title, ...more }, jobs, deployments);
    assert.deepEqual([found.status, ...states(found)], expected, name);
  }
  const trial = await one({ display_title: `Show checkout@${TWO}` }, [job('plan', { conclusion: 'cancelled' }), skipped]);
  assert.deepEqual([trial.dryRun, trial.status], [true, 'unknown'], 'a trial counts only when the plan succeeded');
});

test('runs, a trial in which the workflow did run an app: never "nothing was deployed", whatever the job says', async () => {
  const notes = ['This was a trial, but the workflow ran the job of this app. Look whether it was deployed.'];
  for (const conclusion of ['success', 'failure', 'cancelled']) {
    const found = await one({ display_title: `Show checkout@${TWO}, catalog@${TWO}` }, [planned, job('checkout', { conclusion, steps: [step(conclusion)] }), job('catalog', { conclusion: 'skipped' })]);
    assert.deepEqual([found.dryRun, found.status, ...states(found)], [true, 'unknown', 'checkout unknown', 'catalog not-started'], conclusion);
    assert.deepEqual(found.items.map((i) => i.notes), [notes, undefined], conclusion);
  }
  const going = await one({ display_title: `Show checkout@${TWO}`, status: 'in_progress', conclusion: null }, [planned, job('checkout', { status: 'in_progress', conclusion: null, steps: [step(null, 'in_progress')] })]);
  assert.deepEqual([going.status, ...states(going), going.items[0]!.notes], ['running', 'checkout running', notes]);
});

test('runs, a refusal: every sentence of the workflow, and nothing else', async () => {
  const note = (message: string, annotation_level = 'failure') => ({ annotation_level, title: '', message, path: '.github' });
  const why = async (notes: any[] | Response, plan = refusedPlan) => { const r = await one({}, [plan, skipped], [], notes); assert.equal(r.status, 'refused'); return [r.refusal, r.url!.replace(`https://github.com/${INFRA}/actions/runs/`, '')]; };
  const [a, b] = ['Refused: checkout: 9f31c2e is blocked', 'Refused: seen: <b>x</b>'];
  assert.deepEqual(await why([note(a), note('Process completed with exit code 1.'), note('Node 20 is old', 'warning'), note(b), note('looked', 'notice')]), [[a, b], '1001']);
  assert.deepEqual((await why(Array.from({ length: 12 }, (_, i) => note(`Refused: ${i}`))))[0]!.length, 10);
  // Without a reason a person has to read it at the job.
  for (const none of [[], [note('Process completed with exit code 1.')], new Response('', { status: 403 }), new Response('<html>'), Response.json({ message: 'x' })]) assert.deepEqual(await why(none), [[], `1001/job/${refusedPlan.id}`]);
});

test('runs, an app that went wrong: what the workflow says about it, and a script that broke leaves it unknown', async () => {
  const note = (message: string, annotation_level = 'failure') => ({ annotation_level, title: '', message, path: '.github' });
  const said = async (message: string, deployments: Deployment[] = [], more: object = {}) => {
    const bad = job('checkout', { conclusion: 'failure', check_run_url: 'https://api.github.com/repos/x/y/check-runs/7008', ...more });
    const [r] = await gitHub([{ run: run(), jobs: [bad], notes: [note('Process completed with exit code 1.'), note('Node 20 is old', 'warning'), note(message)] }]).show(deployments);
    return [r!.status, r!.items[0]!.state, r!.items[0]!.notes];
  };
  const failure = [deployed('checkout', 'failed')];
  const broken = 'BROKEN: KeyError in release, line 912 of release-prod.py. Look at Argo CD: it may be released. The log says more';
  assert.deepEqual(await said(broken), ['unknown', 'unknown', [broken]]);
  assert.deepEqual(await said(broken, failure), ['unknown', 'unknown', [broken]], 'also when Argo CD said something, maybe about an earlier try');
  assert.deepEqual(await said('checkout FAILED: the pods do not start', failure), ['failed', 'failed', ['checkout FAILED: the pods do not start']]);
  assert.deepEqual(await said('checkout is UNKNOWN: no answer in 20 minutes'), ['unknown', 'unknown', ['checkout is UNKNOWN: no answer in 20 minutes']]);
  const [unread] = await gitHub([{ run: run(), jobs: [job('checkout', { conclusion: 'failure' })], notes: new Response('', { status: 403 }) }]).show(failure);
  assert.deepEqual([unread!.status, 'notes' in unread!.items[0]!], ['failed', false]);
  const plan = await one({}, [refusedPlan, skipped], [], [note('BROKEN: TypeError in plan, line 877 of release-prod.py. Nothing was released. The log says more')]);
  assert.deepEqual([plan.status, plan.items[0]!.state, plan.refusal], ['refused', 'not-started', ['BROKEN: TypeError in plan, line 877 of release-prod.py. Nothing was released. The log says more']]);
});

test('runs: what a job says is read once, also while the rest of the run goes on', async () => {
  const bad = job('checkout', { conclusion: 'failure', check_run_url: 'x/7008' });
  const w = gitHub([{ run: run({ display_title: `Release checkout@${TWO}, catalog@${TWO}`, status: 'in_progress', conclusion: null }), jobs: [planned, bad], notes: [{ annotation_level: 'failure', message: 'checkout is UNKNOWN: x' }] }]);
  for (let i = 0; i < 3; i++) await w.show();
  assert.equal(w.asked.filter((x) => x.endsWith('/annotations')).length, 1);
  assert.deepEqual((await w.show())[0]!.items.map((i) => i.notes), [['checkout is UNKNOWN: x'], undefined]);
});

test('runs: what a job says and could not be read is asked for again, for ten minutes after the end', async () => {
  const w = gitHub([{ run: run(), jobs: [planned, job('checkout', { conclusion: 'failure', check_run_url: 'x/7008' })], notes: [{ annotation_level: 'failure', message: 'BROKEN: x' }] }]);
  const failure = [deployed('checkout', 'failed')];
  const asked = () => w.asked.splice(0).filter((x) => x.endsWith('/annotations')).length;
  w.instead = (path) => (path.endsWith('/annotations') ? new Response('', { status: 502 }) : undefined);
  assert.equal((await w.show(failure))[0]!.items[0]!.state, 'failed');
  w.instead = () => undefined;
  asked();
  assert.equal((await w.show(failure))[0]!.items[0]!.state, 'unknown');
  assert.equal(asked(), 1);
  await w.show(failure);
  assert.equal(asked(), 0);
  // What never can be read is not asked for without end.
  const never = gitHub([{ run: run(), jobs: [planned, job('checkout', { conclusion: 'failure', check_run_url: 'x/7008' })], notes: new Response('', { status: 403 }) }]);
  await never.show();
  never.now += 3_600_000;
  never.asked.length = 0;
  await never.show();
  assert.deepEqual(never.asked, ['actions/workflows/promote.yml/runs']);
});

test('runs: one that was seen and then deleted is unknown after a minute of 404, and one good answer starts that minute again', async () => {
  const active = { run: run({ status: 'in_progress', conclusion: null }), jobs: [planned] };
  const w = gitHub([active]);
  await w.show();
  const at = async (all: typeof w.all, more: number) => { w.all = all; w.now += more; const [r] = await w.show(); return [r!.status, r!.missing ?? false]; };
  assert.deepEqual(await at([], 3_600_000), ['running', false]);
  assert.deepEqual(await at([], 60_000), ['running', false]);
  // Its number is found, but its jobs are not: it is there.
  w.instead = (path) => (path.endsWith('.yml/runs') ? Response.json({ workflow_runs: [] }) : path.endsWith('/jobs') ? new Response('', { status: 500 }) : undefined);
  assert.deepEqual(await at([active], 0), ['running', false]);
  w.instead = () => undefined;
  assert.deepEqual(await at([], 60_000), ['running', false]);
  assert.deepEqual(await at([], 60_001), ['unknown', true]);
  assert.deepEqual(await at([active], 0), ['running', false]);
});

test('attack: the address of a check run leads elsewhere, and only its number is used', async () => {
  for (const [check_run_url, expected] of [['https://evil.example/repos/evil/x/check-runs/5011', ['check-runs/5011/annotations']], ['https://api.github.com/repos/evil/x/check-runs/5011?x=/../../user', []], ['', []]] as const) {
    const w = gitHub([{ run: run(), jobs: [{ ...refusedPlan, check_run_url }] }]);
    await w.show();
    assert.deepEqual(w.asked.filter((x) => x.includes('annotations')), expected);
  }
});

test('runs, started elsewhere: the apps come from the name of the run', async () => {
  const items = async (display_title: string, jobs: any[] = []) => { const [r] = await gitHub([{ run: run({ display_title, status: 'in_progress', conclusion: null }), jobs }]).show(); return r && [r.startedBy, r.dryRun, ...r.items.map((i) => [i.app, i.from, i.to, i.mode])]; };
  assert.deepEqual(await items(`Release checkout@${TWO}, catalog@sha-${ONE}`), ['elsewhere', false, ['checkout', null, TWO, null], ['catalog', null, ONE, null]]);
  assert.deepEqual(await items('Release checkout@sha-2222222, catalog@v1.5.0'), ['elsewhere', false, ['checkout', null, TWO, null], ['catalog', null, 'v1.5.0', null]]);
  assert.deepEqual(await items('Release checkout, catalog: the previous prod version (roll back)'), ['elsewhere', false, ['checkout', null, null, null], ['catalog', null, null, null]], 'apps without a version');
  assert.deepEqual(await items(`Show checkout@${TWO}`), ['elsewhere', true, ['checkout', null, TWO, null]]);
  assert.deepEqual(await items(`Release catalog@${TWO}`, [planned, job('catalog'), job('checkout')]), ['elsewhere', false, ['catalog', null, TWO, null], ['checkout', null, null, null]], 'a job says more than the name');
  assert.deepEqual(await items(`Release <img src=x onerror=1> checkout@${TWO}, evil@${ONE}, __proto__@${ONE}`, [planned, job('checkout')]), ['elsewhere', false, ['checkout', null, TWO, null]], 'markup and unknown apps');
  assert.deepEqual(await items(`Release checkout@${TWO}, checkout@${ONE}`), ['elsewhere', false, ['checkout', null, TWO, null]]);
  // Without a list in the name, the jobs say which apps, but not which versions.
  assert.deepEqual(await items('Release to production', [planned, job('checkout'), job('evil'), skipped]), ['elsewhere', false, ['checkout', null, null, null]]);
  for (const nothing of ['Release to production', 'Release prod', '', 'Release my-checkout, x.catalog']) for (const jobs of [[], [planned], [planned, skipped]]) assert.deepEqual(await items(nothing, jobs), ['elsewhere', false], `${nothing}: its apps are not known yet`);
  for (const [title, dryRun] of [['Release something refused', false], ['Show something refused', true]] as const) {
    assert.deepEqual(await items(title), ['elsewhere', dryRun], 'it names no app');
    const [refused] = await gitHub([{ run: run({ display_title: title }), jobs: [refusedPlan, skipped], notes: [{ annotation_level: 'failure', message: 'Refused: x' }] }]).show();
    assert.deepEqual([refused!.status, refused!.items, refused!.refusal], ['refused', [], ['Refused: x']]);
  }
  // A name that is cut, or has an app nobody knows, may hide one of ours until the jobs of the apps are there.
  for (const name of [`Release other@${ONE}`, `Release catalog@${TWO}, che`, `Release catalog@${TWO} and checkout`, `Release catalog@${TWO}, Checkout@${TWO}`]) for (const jobs of [[], [planned]]) assert.deepEqual(await items(name, jobs), ['elsewhere', false], name);
  const planning = { ...planned, status: 'in_progress', conclusion: null };
  assert.deepEqual(await items(`Release catalog@${TWO}, che`, [planning, job('lint')]), ['elsewhere', false], 'another job says nothing while the plan is not done');
  assert.equal(await items(`Release other@${ONE}`, [planned, job('other')]), undefined, 'only apps of somebody else');
  assert.deepEqual(listIn('_checkout@1, a.checkout@2 checkout@3!'), { whole: false, apps: [{ app: 'a.checkout', to: '2' }, { app: 'checkout', to: '3' }] });
});

test('runs: a second attempt is the same run, with its newest jobs', async () => {
  const first = { run: run(), jobs: [planned, job('checkout', { id: 1, conclusion: 'failure' })] };
  const w = gitHub([first]);
  assert.equal((await w.show())[0]!.status, 'unknown');
  w.all = [{ run: run({ status: 'in_progress', conclusion: null, run_attempt: 2 }), jobs: [planned, job('checkout', { id: 9, status: 'in_progress', conclusion: null }), ...first.jobs.slice(1)] }];
  const again = await w.show();
  assert.deepEqual([again.length, again[0]!.status, ...states(again[0]!)], [1, 'running', 'checkout running']);
  w.all = [{ run: run({ run_attempt: 2 }), jobs: [planned, ...first.jobs.slice(1), job('checkout', { id: 9 })] }];
  assert.deepEqual((await w.show()).map((r) => r.status), ['done']);
});

test('runs: an older answer that comes late does not open a run again that has ended, nor its job', async () => {
  const going = { status: 'in_progress', conclusion: null };
  const w = gitHub([{ run: run(), jobs: [planned, job('checkout', going)] }]); // GitHub says so of the run first
  assert.equal((await w.show())[0]!.status, 'running');
  w.all = [{ run: run(going), jobs: [planned, job('checkout')] }];
  assert.equal((await w.show())[0]!.status, 'done');
});

test('runs: a job that GitHub shows only as long as nobody knows its apps does not keep the run open', async () => {
  const w = gitHub([{ run: run({ status: 'in_progress', conclusion: null }), jobs: [planned, job('matrix.release.app', { status: 'queued', conclusion: null, steps: [] })] }]);
  await w.show();
  w.all = [{ run: run(), jobs: [planned, job('checkout')] }];
  assert.equal((await w.show())[0]!.status, 'done');
});

test('runs: a result since the run began counts more than what a read says that has only an older one', async () => {
  const going = { status: 'in_progress', conclusion: null };
  const w = gitHub([{ run: run(going), jobs: [planned, job('checkout', { ...going, completed_at: null })] }]);
  const good = deployed('checkout', 'done', { url: 'x', reportedAt: '2026-12-23T23:06:30Z' });
  assert.deepEqual((await w.show([good])).map((r) => [r.items[0]!.part, r.items[0]!.result]), [[4, 'done']]);
  w.all = [{ run: run(), jobs: [planned, job('checkout')] }];
  assert.deepEqual((await w.show([deployed('checkout', 'failed', { at: '2026-12-01T00:00:00Z' })])).map((r) => [r.status, ...states(r)]), [['done', 'checkout done']]);
  // Without one, an older failure still leaves it open.
  assert.equal((await one({}, [planned, job('checkout')], [deployed('checkout', 'failed', { at: '2026-12-01T00:00:00Z' })])).status, 'unknown');
});

test('runs: only what is active or has just ended is looked up, and what ended once', async () => {
  const old = { run: run({ id: 900, created_at: '2026-12-23T20:00:00Z', updated_at: '2026-12-23T20:05:00Z' }), jobs: [planned, job('checkout')] };
  const w = gitHub([{ run: run(), jobs: [planned, job('checkout')] }, old]);
  assert.deepEqual((await w.show()).map((r) => [r.id, r.status]), [['1001', 'done'], ['900', 'unknown']], 'nobody looked how the old one ended');
  assert.deepEqual(w.asked, ['actions/workflows/promote.yml/runs', 'actions/runs/1001/jobs']);
  w.asked.length = 0;
  await w.show();
  assert.deepEqual(w.asked, ['actions/workflows/promote.yml/runs']);
  assert.equal(await w.runs.watch(config), false);
  assert.equal(w.asked.length, 1, 'and nothing is active');
});

test('runs: watching asks for the active ones, and says when an app or the run ended', async () => {
  const active = (jobs: any[], more = {}) => [{ run: run({ status: 'in_progress', conclusion: null, ...more }), jobs }];
  const w = gitHub(active([planned]));
  await w.show();
  w.asked.length = 0;
  assert.equal(await w.runs.watch(config), false);
  assert.deepEqual(w.asked, ['actions/runs/1001', 'actions/runs/1001/jobs']);
  w.all = active([planned, job('checkout', { status: 'in_progress', conclusion: null })]);
  assert.equal(await w.runs.watch(config), false);
  w.all = active([planned, job('checkout')]);
  assert.equal(await w.runs.watch(config), true, 'an app ended');
  assert.equal(await w.runs.watch(config), false);
  w.instead = () => new Response('', { status: 500 });
  assert.equal(await w.runs.watch(config), false, 'no answer is no end');
  w.instead = () => undefined;
  w.all = active([planned, job('checkout')], { status: 'completed', conclusion: 'success' });
  assert.equal(await w.runs.watch(config), true, 'the run ended');
});

test('runs: a start of this tab is there before GitHub shows it, and one that never shows does not hold its apps for good', async () => {
  const w = gitHub([]);
  w.runs.started({ id: '1001', target: 'cluster', env: 'prod', items: [{ app: 'checkout', from: TWO, to: ONE, mode: 'rollback' }], inOrder: false, dryRun: false, before: new Set() }, INFRA);
  const [first] = await w.show();
  assert.deepEqual([first!.status, first!.startedBy, first!.items[0]], ['running', 'board', { app: 'checkout', from: TWO, to: ONE, mode: 'rollback', state: 'waiting', part: 1, url: null }]);
  // Asked for by its number, GitHub says 404 for a few seconds.
  w.now += 60_000;
  assert.equal(await w.runs.watch(config), false);
  assert.deepEqual((await w.show()).map((r) => [r.status, ...states(r)]), [['running', 'checkout waiting']]);
  w.now += 1;
  assert.deepEqual((await w.show()).map((r) => [r.status, ...states(r)]), [['unknown', 'checkout unknown']]);
  // It is still asked for, so a late answer counts.
  w.asked.length = 0;
  w.all = [{ run: run({ id: 1001, status: 'in_progress', conclusion: null }), jobs: [planned, job('checkout', { status: 'in_progress', conclusion: null })] }];
  w.instead = (path) => (path.endsWith('.yml/runs') ? Response.json({ workflow_runs: [] }) : undefined);
  assert.deepEqual((await w.show()).map((r) => [r.status, ...states(r)]), [['running', 'checkout running']]);
  assert.ok(w.asked.includes('actions/runs/1001'));
  // Its name does not matter, because this tab knows what it started.
  const shown = gitHub([{ run: run({ display_title: 'Release evil@1' }), jobs: [planned, job('checkout')] }]);
  shown.runs.started({ id: '1001', target: 'cluster', env: 'prod', items: [{ app: 'checkout', from: TWO, to: ONE, mode: 'rollback' }], inOrder: false, dryRun: false, before: new Set() }, INFRA);
  assert.deepEqual((await shown.show()).map((r) => [r.status, r.startedBy, r.items[0]!.to]), [['done', 'board', ONE]]);
});

test('runs: a start without an id takes only a new run of the same person with the same list', async () => {
  const mine = { actor: { id: 1, login: 'mona' }, status: 'in_progress', conclusion: null };
  const start = (before: string[] = []) => ({ id: null, target: 'cluster', env: 'prod', items: [{ app: 'checkout', from: ONE, to: TWO, mode: 'deploy' as const }], inOrder: false, dryRun: false, before: new Set(before) });
  const by = async (more: object, before?: string[]) => { const w = gitHub([{ run: run({ ...mine, ...more }), jobs: [] }]); w.runs.started(start(before), INFRA); return (await w.show())[0]?.startedBy; };
  assert.equal(await by({}), 'board');
  assert.equal(await by({ display_title: 'Release checkout@sha-2222222' }), 'board');
  assert.equal(await by({}, ['1001']), 'elsewhere', 'it was there before');
  for (const other of [{ actor: { id: 2 } }, { actor: null }, { display_title: `Release checkout@${ONE}` }, { display_title: `Release checkout@${TWO}, catalog@${TWO}` }, { display_title: `Show checkout@${TWO}` }, { display_title: 'Release to production' }]) assert.equal(await by(other), 'elsewhere', JSON.stringify(other));
  // A run that is known to be of another start of this tab is not taken twice.
  const both = gitHub([{ run: run(mine), jobs: [] }]);
  both.runs.started(start(), INFRA);
  both.runs.started({ ...start(), id: '1001', items: [{ app: 'checkout', from: ONE, to: TWO, mode: 'redeploy' }] }, INFRA);
  assert.deepEqual((await both.show()).map((r) => r.items[0]!.mode), ['redeploy']);
  both.all.unshift({ run: run({ ...mine, id: 1002 }), jobs: [] });
  assert.deepEqual((await both.show()).map((r) => r.items[0]!.mode), ['deploy', 'redeploy']);
  // Two such runs: the first one is ours, and one start takes one run.
  const w = gitHub([1003, 1002].map((id) => ({ run: run({ ...mine, id }), jobs: [] })));
  w.runs.started(start(), INFRA);
  assert.deepEqual((await w.show()).map((r) => [r.id, r.startedBy]), [['1003', 'elsewhere'], ['1002', 'board']]);
});

test('runs: a list that cannot be read is a gap, and what was known stays', async () => {
  const w = gitHub([{ run: run({ status: 'in_progress', conclusion: null }), jobs: [planned] }]);
  await w.show();
  for (const [answer, why] of [[() => new Response('', { status: 404 }), /does not show this/], [() => Response.json({}), /not answer as expected/], [() => Response.json({ workflow_runs: [null] }), /not answer as expected/]] as const) {
    w.instead = (path) => (path.endsWith('.yml/runs') ? answer() : undefined);
    assert.deepEqual((await w.show()).map((r) => r.status), ['running']);
    assert.equal(w.gaps.length, 1);
    assert.match(JSON.stringify(w.gaps[0]), why);
  }
});

// ---- the page asks by itself
async function releasing(t: TestContext) {
  const shop = readyShop();
  const w = tabs(t, shop)();
  await w.signedIn();
  const { now, next } = shop.commits;
  await w.release({ env: 'prod', items: [{ app: 'checkout', from: now, to: next }], inOrder: false, block: null });
  return w;
}

test('polling: an active run every 10 seconds, the rest every minute, and nothing on a hidden page', async (t) => {
  const w = await releasing(t);
  const since = () => w.tab.asked.splice(0).filter((x) => !x.endsWith('/user')).map((x) => x.replace(`GET https://api.github.com/repos/${INFRA}/`, ''));
  since();
  w.github.step(); // plan runs
  await w.pass(9_999);
  assert.deepEqual(since(), []);
  await w.pass(1);
  assert.deepEqual(since(), ['actions/runs/1001', 'actions/runs/1001/jobs?per_page=100']);
  const same = w.source.getSnapshot();
  const { drawn } = w;
  await w.pass(10_000);
  assert.deepEqual([w.source.getSnapshot() === same, w.drawn, w.reads()], [true, drawn, 2], 'nothing new, nothing drawn');
  await w.show(false);
  since();
  await w.pass(600_000);
  assert.deepEqual(since(), []);
  await w.show(true);
  assert.equal(w.reads(), 3);
});

test('polling: with few requests left an active run is asked for every 30 seconds, and a slow read in between does not make it later', async (t) => {
  for (const [left, often] of [[900, 30], [5000, 10]] as const) await t.test(`${left} left`, async (t) => {
    const w = await releasing(t);
    w.github.left.core = left;
    await w.pass(10_000); // the first answer that says it
    w.tab.asked.splice(0);
    let go = () => {};
    const times: number[] = [];
    for (let second = 1; second <= 100; second++) {
      if (second === often + 5) {
        const wait = new Promise<undefined>((done) => { go = () => done(undefined); });
        w.github.instead = (what) => (what.endsWith('Results') ? wait : undefined);
        w.source.refresh(); // it takes 19 seconds, as on a real board
      }
      if (second === often + 24) go();
      await w.pass(1_000);
      if (w.tab.asked.splice(0).some((x) => /\/actions\/(runs\/1001|workflows\/promote\.yml\/runs\?.*)$/.test(x))) times.push(second);
    }
    assert.equal(times[0], often);
    const pauses = times.slice(1).map((s, i) => s - times[i]!);
    assert.ok(pauses.length > 1 && Math.max(...pauses) === often, times.join());
  });
});

test('polling: a clock that is set back does not make the next look later', async (t) => {
  const w = await releasing(t);
  w.clock.now -= 3_600_000;
  await w.show(false);
  await w.show(true);
  w.tab.asked.splice(0);
  await w.pass(10_000);
  assert.ok(w.tab.asked.some((x) => x.includes('/actions/runs/1001')));
});

test('polling: when the runs used up the requests since the last read, the page does not read less often before it says so', async (t) => {
  const w = await releasing(t);
  w.github.left.core = 900;
  await w.pass(10_000);
  await w.show(false);
  await w.show(true);
  await w.pass(49_999);
  assert.equal(w.reads(), 2);
  await w.pass(1);
  assert.deepEqual([w.reads(), w.source.getSnapshot()!.gaps[0]!.what], [3, 'limit']);
});

test('polling: when an app or the run ended, Git is read at once, and then it is quiet', async (t) => {
  const w = await releasing(t);
  assert.equal(w.source.getSnapshot()!.apps.checkout!.prod!.version, w.commits.now);
  w.github.finish();
  await w.pass(10_000);
  const { runs, apps } = w.source.getSnapshot()!;
  assert.deepEqual([w.reads(), runs[0]!.status, apps.checkout!.prod!.version, apps.checkout!.prod!.health], [3, 'done', w.commits.next, 'healthy']);
  w.tab.asked.splice(0);
  await w.pass(59_999);
  assert.equal(w.tab.asked.length, 0);
  await w.pass(1);
  assert.equal(w.tab.asked.filter((x) => x.includes('/actions/')).length, 1, 'only the list');
});

test('polling: when a run ended, Git is read at once, also with few requests left', async (t) => {
  const w = await releasing(t);
  w.github.left.core = 900;
  await w.pass(10_000);
  w.github.finish();
  await w.pass(29_999);
  assert.equal(w.reads(), 2);
  await w.pass(1);
  assert.deepEqual([w.reads(), w.source.getSnapshot()!.runs[0]!.status, w.source.getSnapshot()!.apps.checkout!.prod!.version], [3, 'done', w.commits.next]);
  await w.pass(299_999);
  assert.equal(w.reads(), 3);
  await w.pass(1);
  assert.equal(w.reads(), 4);
});

test('polling: nobody looks any more, or signs out', async (t) => {
  const w = await releasing(t);
  await w.source.signOut!();
  w.tab.asked.splice(0);
  await w.pass(600_000);
  assert.equal(w.tab.asked.length, 0);
});

test('polling: a reload finds the run again, and another tab sees it as started elsewhere', async (t) => {
  const w = await releasing(t);
  w.github.step(3);
  await w.load();
  const [run] = w.source.getSnapshot()!.runs;
  assert.deepEqual([run!.status, run!.startedBy, ...states(run!), run!.items[0]!.to, run!.items[0]!.mode], ['running', 'elsewhere', 'checkout running', w.commits.next, null]);
});
