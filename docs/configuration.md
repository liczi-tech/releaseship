# Configuration

One JSON file, **`.github/releaseship.json` in the repository with the release workflow**. One file is one board, and
its address is `https://<address>/?board=owner/name`. The page also lists it after the sign-in, when it is on the default branch. The board of Liczi Tech is at `https://releaseship.dev/`.

The page reads the file from the default branch. To try a board before anything is merged, name another branch:
`/?board=owner/name&branch=trial/release-demo`. It has to be a branch of this repository, because GitHub also finds
the commits of forks and pull requests there, which strangers can write. A commit, a pull request or an expression
such as `HEAD~1` is refused. The page always shows which repository it reads, and the branch when the address names
one. The branches **inside** the file are not changed by this: say there where versions are read and where the workflow
runs.

Because anybody can send a link to a board, the file has limits:

- a `target` can only name a workflow in the same repository;
- all other repositories belong to the same owner;
- at most 64 kB, 50 apps, 5 environments, 20 `paths`, `migrations` and `configuration` folders per app, and 200 in the file;
- the `id` of every app has only letters, digits, `.`, `_` and `-`, and starts with a letter or a digit.

If the file breaks a rule, the page lists the mistakes and reads nothing else.

Everybody who can read the repository can read the file. Do not put secrets into it.

Add `"$schema"` and your editor checks it while you type:
[schema/releaseship.schema.json](../schema/releaseship.schema.json). The format may change until 1.0.

## Top level

| Field | Meaning |
| --- | --- |
| `version` | `1` |
| `title` | shown in the header |
| `environments` | in promotion order; the last one is production. The first one is deployed by the pipeline |
| `targets` | how things get to production, by name; `{}` when no app needs one |
| `apps` | one entry per row of the board |
| `dryRun` | optional. `true` is a trial: every start sends `dry_run`, so the workflow only shows its plan, and every page says "Trial: nothing is deployed" |
| `release` | optional: the workflow that gives a version its number, and where it stands. See [versions with a number](#versions-with-a-number) |

Any other field here is an error. Otherwise a typing mistake such as `"dryrun"` would turn a trial into a release.

## Targets

| Field | `pin` | `tag` |
| --- | --- | --- |
| `repo` | where the workflow lives | where the tag is pushed |
| `workflow` | file name of a workflow with `workflow_dispatch`; it writes the version into `versions.<production>.file` of the app and takes the inputs in [requirements.md](requirements.md#2-the-workflow) | |
| `branch` | optional, `main` when missing: where the workflow runs and writes | |
| `blocked` | optional: path of the file with blocked versions, in the same repository | |
| `environments` | optional: the ids of the environments that the workflow releases to. Missing: only the last one | |
| `prefix` | | tag prefix, for example `v` |

`repo` is `owner/name`. The owner starts with a letter or a digit, and the name is not `.` or `..`. `workflow` is only the name of a file that ends with `.yml` or
`.yaml`: letters, digits, `.`, `_` and `-`, no folder. A `branch` has no `..`, `:`, space or control character. These
names become addresses at GitHub, and must not lead out of the repository. The same holds for `repo` and `branch` of an
app.

Apps can share a target. Each deployment still changes one app. Apps released in an order must share one.

A `pin` target and the production files it writes must name the same branch. Otherwise the board would read a file
that no release changes, so this is an error.

### More than one environment

```json
"cluster": { "type": "pin", "repo": "harbor-shop/infra", "workflow": "release.yml", "environments": ["test", "stage", "prod"] }
```

This field alone decides where a person can release to. More entries in the `environments` of the board only show more columns.

- The workflow gets the input `environment` and has to know what to do with it: [requirements](requirements.md#more-than-one-environment).
- It names at least two environments of the board: the last one, and not the first, which the pipeline deploys. The first environment
  *of an app* is the pipeline's too, whatever the target names.
- Each id has only letters, digits, `.`, `_` and `-`, and starts with a letter or a digit.
- The rule about the branch holds for each of them.
- A version goes to an environment when it is healthy on the environment of the app before it. A blocked version is blocked for all of them.

Give the field only together with a workflow that takes the input. One that does not know it refuses each start, and nothing is deployed.

### The way of a version

The file says it, and each project can choose another one:

| The way | In the file |
| --- | --- |
| the commit goes to production, without a release and without a number | no `release` |
| a release before Stage | `"release": { "workflow": "release.yml", "before": "stage" }` |
| the commit on Stage, a release before production | the same with `"before": "prod"` |
| all apps with a release, and one without | the same, and `"release": null` in that app |
| which environments there are, and in which order | `environments` of the board |
| on which of them a person deploys | `environments` of the target |

### Versions with a number

```json
"release": { "workflow": "release.yml", "before": "stage" },
"apps": [ { "id": "checkout", "repo": "harbor-shop/shop", "tagPrefix": "checkout-v", "target": "cluster" } ]
```

A version is its commit until the release workflow of its app gives it a number. A small tile "Release" stands before the environment `before`, and from there on only versions with a number go out. A deployment of a version without one starts its release too, and waits for it.

- `workflow` is a file in the `repo` of each app. It takes the inputs `sha` and `app`. What it does and how it counts is up to you.
- **It ends with a Git tag on exactly this commit:** `tagPrefix`, then three whole numbers, such as `checkout-v1.5.0`. Other tags, such as `v2` or `v2.0.0-rc1`, are ignored. It can put the same number as a second tag at the image.
- Argo CD still gets the commit and the digest, and nothing is built again.
- `before` is an environment that the board releases to.
- Apps that share a `repo` need different prefixes. Only the same code in several places can share one: the same `repo`, `paths` and images. Then one release counts for all of them.
- A version that fails keeps its number. Going back starts no release.
- **What your workflows have to do for it:** [requirements](requirements.md#when-versions-get-a-number). Without that check in the workflow that deploys, a version can go out while its release still runs, or after it failed.
- With `"dryRun": true` no release is started, because its tag would be a real one.

### Blocked versions

The file with blocked versions is YAML. `version` is 7 to 40 characters of the commit, with or without `sha-`:

```yaml
blocked:
- app: checkout
  version: sha-9f31c2e
  reason: Refunds are paid twice
  by: tom
```

If the board cannot read the file, it says so instead of showing nothing as blocked. An entry that can block nothing is
named with its place and its text: a commit has 6 characters or capital letters, the app or the version is missing, or the
app is written another way than on the board. Whether a tag such as `1.9` was meant so, the board cannot tell. **Such an
entry does not stop a release on the board.** The workflow reads the file itself and decides.

## Apps

| Field | Meaning |
| --- | --- |
| `id`, `name` | the key, which is also the name the workflow knows, and the label. It may only have letters, digits, `.`, `_` and `-`, and starts with a letter or a digit |
| `group` | heading on the dashboard |
| `tagPrefix` | optional, `v` when missing: what stands before the number in the name of the Git tag. Letters, digits, `.`, `_`, `-` and `/`, at most 60, and no digit at the end. Only with `release` |
| `release` | optional, only `null`: this app has no release workflow and goes on without a number |
| `repo` | where the code lives, for the list of changes. For an app without code of its own, name the repository with its version files |
| `paths` | folders or files of this app; in a monorepo, only commits that touch them are in its changelog. Include shared code |
| `migrations` | optional: folders with database migrations; a commit that touches one has a migration. Without it the board says that migrations are not checked |
| `configuration` | optional, needs `paths`: folders with nothing but configuration, for example `["proxy/routes"]`. They stand beside `paths` and not inside one. Their commits belong to the changes of the app, and a release with nothing else says "Configuration only". When that cannot be told, nothing is said |
| `versions` | per environment: `repo`, `file` and `image` of the Kustomize image entry, and optionally `branch`, `main` when missing |
| `target` | key in `targets`. `null`: the board shows the app but cannot release it, because it goes to production another way. Leave it out only for an app that never goes to production |
| `gate` | `healthy` (default): only a version that is healthy on the previous environment can ship. `none`: no check |

An app with no test environment must say `"gate": "none"`. The board then marks it as going straight
to production.

### An app that is only shown

Most apps of a team may still go to production another way. With `"target": null` such an app has its versions, results
and changes on the board, and no button:

```json
{
  "id": "website",
  "name": "Website",
  "repo": "harbor-shop/website",
  "target": null,
  "versions": {
    "test": { "repo": "harbor-shop/infra", "file": "k8s/test/website/kustomization.yaml", "image": "ghcr.io/harbor-shop/website" },
    "prod": { "repo": "harbor-shop/infra", "file": "k8s/prod/website/kustomization.yaml", "image": "ghcr.io/harbor-shop/website" }
  }
}
```

A board where every app is like this needs no release workflow, only `"targets": {}`.
