// examples/harbor-shop is there to be copied, so its files have to say the same as each other and as the board. Nothing here runs a workflow.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, parseAllDocuments } from 'yaml';
import type { BoardConfig } from '../src/contract.ts';
import type { GitHub as GitHubLike } from '../src/github/client.ts';
import { startRelease, startWorkflow } from '../src/github/start.ts';
import { versionOf } from '../src/github/read.ts';
import { listIn } from '../src/github/runs.ts';
import { isPin, validateFoundConfig } from '../src/model.ts';

const ROOT = new URL('../', import.meta.url);
const text = (path: string) => readFileSync(new URL(path, ROOT), 'utf8');
const SHOP = 'examples/harbor-shop/';
const INFRA = 'harbor-shop/infra';
const config: BoardConfig = JSON.parse(text(`${SHOP}.github/releaseship.json`));
const target = Object.values(config.targets).find(isPin)!;
const workflow = parse(text(`${SHOP}.github/workflows/${target.workflow}`));
const release = parse(text(`${SHOP}for-the-code-repository/${config.release!.workflow}`));
const action = parse(text('release/action.yml'));
/** Every place of an app whose file is in this folder. */
const places = config.apps.flatMap((app) => Object.entries(app.versions).filter(([, v]) => v.repo === INFRA).map(([env, v]) => ({ app, env, ...v })));

/** What the page sends for a start. */
async function sent(start: (github: GitHubLike) => Promise<unknown>): Promise<Record<string, string>> {
  let inputs = {};
  await start({ rest: async () => ({ full_name: 'harbor-shop/shop', default_branch: 'main' }), start: async (_path: string[], body: any) => { inputs = body.inputs; return { status: 200, content: { workflow_run_id: 1 } }; } } as unknown as GitHubLike);
  return inputs;
}
/** The name that GitHub gives a run, for the few expressions that are in it. */
const named = (name: string, inputs: Record<string, string | boolean>) => name.replace(/\$\{\{ (.+?) \}\}/g, (_, e: string) => {
  const either = /^inputs\.(\w+) && '(\w+)' \|\| '(\w+)'$/.exec(e);
  return either ? (inputs[either[1]!] ? either[2]! : either[3]!) : String(e.split(' || ').map((x) => inputs[x.replace('inputs.', '')]).find(Boolean) ?? '');
});

test('the board file is valid where it stands', () => assert.deepEqual(validateFoundConfig(config, INFRA), []));

test('every file that the board names is there, with its image, a commit and a digest', () => {
  assert.ok(places.length > 30);
  for (const { file, image, app } of places) {
    const kustomization = text(SHOP + file);
    assert.match(versionOf(kustomization, image) ?? '', /^[0-9a-f]{40}$/, file);
    assert.match(parse(kustomization).images[0].digest, /^sha256:[0-9a-f]{64}$/, file);
    assert.deepEqual(parse(kustomization).resources, [`../../base/${app.id}`]);
    for (const part of parse(text(`${SHOP}k8s/base/${app.id}/kustomization.yaml`)).resources) assert.ok(text(`${SHOP}k8s/base/${app.id}/${part}`).includes(`image: ${image}\n`), `${app.id}/${part}`);
  }
  assert.deepEqual(globSync(`${SHOP}k8s/{dev,test,stage,prod}/**/*.yaml`, { cwd: ROOT.pathname }).sort(), places.map((p) => SHOP + p.file).sort(), 'and no other');
  assert.deepEqual(parse(text(SHOP + target.blocked)), { blocked: [] });
});

test('Argo CD has one Application for each place, and it syncs, reports and never repeats', () => {
  const all = config.environments.flatMap(({ id }) => parseAllDocuments(text(`${SHOP}argocd/applications/${id}.yaml`)).map((d) => d.toJS()));
  assert.deepEqual(all.map((a) => a.metadata.name).sort(), places.map((p) => `${p.env}-${p.app.id}`).sort());
  for (const { metadata, spec } of all) {
    const { environment, app } = metadata.labels;
    assert.equal(metadata.name, `${environment}-${app}`);
    assert.equal(`${spec.source.path}/kustomization.yaml`, places.find((p) => p.env === environment && p.app.id === app)!.file);
    assert.deepEqual({ automated: spec.syncPolicy.automated, retry: spec.syncPolicy.retry }, { automated: {}, retry: { limit: 0 } });
    assert.equal(metadata.annotations['argocd.argoproj.io/manifest-generate-paths'], `.;../../base/${app}`);
    const told = Object.keys(metadata.annotations).flatMap((a) => /subscribe\.(.+)\.github$/.exec(a)?.[1] ?? []);
    const { data } = parse(text(`${SHOP}argocd/notifications.yaml`));
    assert.deepEqual(told.sort(), Object.keys(data).flatMap((k) => /^trigger\.(.+)$/.exec(k)?.[1] ?? []).sort());
  }
});

test('the workflow takes what the board sends, and its lists are those of the board file', async () => {
  const { inputs } = workflow.on.workflow_dispatch;
  const board = await sent((github) => startWorkflow(github, target, { env: 'stage', items: [{ app: 'checkout', from: 'a', to: 'b', mode: 'deploy' }] } as any, { inOrder: true, block: null, dryRun: false }));
  assert.deepEqual(Object.keys(inputs).sort(), [...Object.keys(board), 'action', 'version'].sort(), 'the two are for a person in GitHub');
  for (const [name, input] of Object.entries<any>(inputs)) if (input.required) assert.ok(board[name], `the board always sends ${name}`);
  assert.deepEqual(inputs.environment.options, target.environments);
  assert.deepEqual(inputs.app.options, config.apps.filter((a) => a.target && config.targets[a.target] === target).map((a) => a.id));
  assert.deepEqual(inputs.action.options.join(), /ACTIONS = \((.+)\)/.exec(text('release/release.py'))![1]!.replaceAll('"', '').split(', ').join());
});

test('the board understands the names of the runs and of the jobs', () => {
  const several = `checkout@${'a'.repeat(40)}, catalog@${'b'.repeat(40)}`;
  const run = (more: object) => named(workflow['run-name'], { environment: 'stage', app: 'kafka', ...more });
  assert.equal(run({ several, dry_run: true }), `Show ${several}: stage`);
  assert.equal(run({}), 'Release kafka: stage');
  assert.deepEqual(listIn(run({ several })), { whole: true, apps: [{ app: 'checkout', to: 'a'.repeat(40) }, { app: 'catalog', to: 'b'.repeat(40) }] });
  assert.deepEqual(Object.entries<any>(workflow.jobs).map(([id, job]) => job.name ?? id), ['plan', '${{ matrix.app }}']);
  const { strategy, ...job } = workflow.jobs.release;
  assert.deepEqual(strategy, { matrix: { app: '${{ fromJSON(needs.plan.outputs.apps) }}' }, 'max-parallel': '${{ inputs.in_order && 1 || 20 }}', 'fail-fast': '${{ inputs.in_order }}' });
  assert.equal(job.if, '${{ !inputs.dry_run }}');
  assert.equal(workflow.concurrency, undefined, 'a waiting release would be cancelled');
});

test('the release workflow of the code takes what the board sends, and is found by its name', async () => {
  const { inputs } = release.on.workflow_dispatch;
  const board = await sent((github) => startRelease(github, { repo: 'harbor-shop/shop', workflow: 'release.yml' }, { app: 'checkout', version: 'c'.repeat(40) }));
  assert.deepEqual(Object.keys(inputs).sort(), Object.keys(board).sort());
  assert.equal(named(release['run-name'], board), `Release checkout@${'c'.repeat(40)}`);
  const shop = config.apps.filter((a) => a.repo === 'harbor-shop/shop' && a.versions.dev && a.release !== null).map((a) => a.id);
  assert.deepEqual(inputs.app.options, shop);
  const built = parse(text(`${SHOP}for-the-code-repository/build.yml`)).jobs.build.strategy.matrix.include;
  assert.deepEqual(built.flatMap((b: any) => b.places.split(' ')).sort(), [...shop].sort(), 'and each of them is built');
});

test('the action: the workflow passes only inputs that it has, all that it needs, and names it by a full commit', () => {
  const steps = Object.values<any>(workflow.jobs).flatMap((job) => job.steps);
  const uses = steps.filter((s) => s.uses.startsWith('liczi-tech/releaseship/release@'));
  assert.deepEqual(uses.map((s) => s.with.mode), ['plan', 'release']);
  for (const { with: given } of uses) {
    for (const name of Object.keys(given)) assert.ok(name in action.inputs, name);
    for (const [name, input] of Object.entries<any>(action.inputs)) if (input.required) assert.ok(name in given, name);
  }
  const typed = Object.keys(workflow.on.workflow_dispatch.inputs).filter((i) => i !== 'in_order').map((i) => i.replace('_', '-'));
  for (const name of typed) assert.equal(uses[0].with[name], `\${{ inputs.${name.replace('-', '_')} }}`, name);
  // Everything else that is used is pinned too, here and in the workflows for the code.
  const files = [`${SHOP}.github/workflows/promote.yml`, ...globSync(`${SHOP}for-the-code-repository/*.yml`, { cwd: ROOT.pathname })];
  for (const file of files) for (const [, name] of text(file).matchAll(/^ *(?:- )?uses: (.+)/gm)) assert.match(name!, /^[\w./-]+@[0-9a-f]{40} # \S/, file);
  for (const file of globSync('{docs,examples}/**/*.md', { cwd: ROOT.pathname })) assert.doesNotMatch(text(file), /releaseship\/release@(?!<|[0-9a-f]{40}|`)/, file);
});

test('the action hands its inputs over as variables, never as code, and the script reads each of them', () => {
  const [step, ...more] = action.runs.steps;
  assert.equal(more.length, 0);
  assert.doesNotMatch(step.run, /\$\{\{/);
  assert.deepEqual(Object.values(step.env).sort(), Object.keys(action.inputs).map((i) => `\${{ inputs.${i} }}`).sort());
  const script = text('release/release.py');
  for (const name of Object.keys(step.env)) if (name !== 'MODE') assert.match(script, new RegExp(`(environ(\\.get\\(|\\[)|given\\()"${name}"`), name);
});

test('no workflow of the example pastes an input into a script, and none keeps the key of the checkout', () => {
  for (const flow of [workflow, release, parse(text(`${SHOP}for-the-code-repository/build.yml`))]) {
    assert.deepEqual(flow.permissions, {});
    for (const step of Object.values<any>(flow.jobs).flatMap((job) => job.steps)) {
      assert.doesNotMatch(step.run ?? '', /\$\{\{/);
      if (step.uses?.startsWith('actions/checkout@')) assert.equal(step.with['persist-credentials'], false);
    }
  }
});

test('the links in its README lead somewhere', () => {
  for (const [, link] of text(`${SHOP}README.md`).matchAll(/\]\((\.\.?\/[^)#]+)/g)) assert.ok(existsSync(new URL(link!, new URL(SHOP, ROOT))), link);
});

test('a build that took longer does not bring an older version back to Dev', (t) => {
  const { steps } = parse(text(`${SHOP}for-the-code-repository/build.yml`)).jobs.build;
  const dir = mkdtempSync(join(tmpdir(), 'build-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { PATH: `${dir}/bin:${process.env.PATH}`, HOME: dir, GIT_CONFIG_GLOBAL: `${dir}/gitconfig`, GIT_CONFIG_NOSYSTEM: '1' };
  const run = (cwd: string, command: string, more = {}) => {
    const done = spawnSync('bash', ['-euo', 'pipefail', '-c', command], { cwd, encoding: 'utf8', env: { ...env, ...more } });
    assert.equal(done.status, 0, done.stderr);
    return done.stdout.trim();
  };
  // Git finds the two repositories here in place of GitHub, and the two other programs do only what the step needs of them.
  for (const folder of ['bin', 'tmp', 'harbor-shop']) mkdirSync(join(dir, folder));
  writeFileSync(join(dir, 'gitconfig'), `[url "${dir}/harbor-shop/"]\n  insteadOf = https://github.com/harbor-shop/\n[user]\n  name = Ada\n  email = ada@example.com\n[init]\n  defaultBranch = main\n`);
  writeFileSync(join(dir, 'bin/gh'), '#!/bin/sh\n', { mode: 0o755 });
  writeFileSync(join(dir, 'bin/kustomize'), '#!/bin/sh\ntag=${4#*:}\nprintf "images:\\n- name: x\\n  newTag: ${tag%%@*}\\n" > kustomization.yaml\n', { mode: 0o755 });
  run(dir, `git init -q --bare harbor-shop/shop && git init -q --bare harbor-shop/infra
    git clone -q https://github.com/harbor-shop/infra seed && cd seed && mkdir -p k8s/dev/checkout
    printf 'images:\\n- name: x\\n  newTag: sha-%040d\\n' 7 > k8s/dev/checkout/kustomization.yaml && git add -A && git commit -qm first && git push -q origin main`);
  run(dir, 'git clone -q https://github.com/harbor-shop/shop code && cd code && git commit -q --allow-empty -m one && git push -q origin main');
  const one = run(`${dir}/code`, 'git rev-parse HEAD');
  run(dir, 'git clone -q https://github.com/harbor-shop/shop slow'); // it began before the second commit
  run(`${dir}/code`, 'git commit -q --allow-empty -m two && git push -q origin main');
  const two = run(`${dir}/code`, 'git rev-parse HEAD');
  const write = (cwd: string, sha: string) => run(`${dir}/${cwd}`, steps.at(-1).run, { GITHUB_SHA: sha, GITHUB_WORKSPACE: `${dir}/${cwd}`, RUNNER_TEMP: `${dir}/tmp`, DIGEST: `sha256:${'a'.repeat(64)}`, GITHUB_REPOSITORY: 'harbor-shop/shop', INFRA: 'harbor-shop/infra', IMAGE: 'x', PLACES: 'checkout', CODE_TOKEN: 'x', GH_TOKEN: 'x' });
  const dev = () => /sha-(\w+)/.exec(run(`${dir}/harbor-shop/infra`, 'git show main:k8s/dev/checkout/kustomization.yaml'))![1];
  write('code', two);
  assert.equal(dev(), two, 'the invented version of the example is no commit of the code');
  write('slow', one);
  assert.equal(dev(), two);
});
