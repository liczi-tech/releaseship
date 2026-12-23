# Configuration

One JSON file. Add `"$schema"` and your editor checks it while you type:
[schema/releaseship.schema.json](../schema/releaseship.schema.json). The format may change until 1.0.

## Top level

| Field | Meaning |
| --- | --- |
| `version` | `1` |
| `title` | shown in the header |
| `environments` | in promotion order; the last one is production |
| `targets` | how things get to production, by name |
| `apps` | one entry per row of the board |

## Targets

| Field | `release-file` | `tag` |
| --- | --- | --- |
| `repo` | where the workflow and the release file live | where the tag is pushed |
| `workflow` | file name of a workflow with `workflow_dispatch` | |
| `file` | the release file that workflow commits | |
| `prefix` | | tag prefix, for example `v` |

Steps order apps **inside one `release-file` target**. A `tag` target ships at once, next to the
steps, so an app that has to wait for another one cannot use a tag.

## Apps

| Field | Meaning |
| --- | --- |
| `id`, `name` | the key and the label |
| `repo` | where the code lives, for the list of changes |
| `paths` | folders or files of this app; in a monorepo, only commits that touch them are in its changelog. Include shared code |
| `versions` | per environment: `repo`, `file` and `image` of the Kustomize image entry |
| `target` | key in `targets`; leave it out for an app that never goes to production |
| `step` | position in a `release-file` target, from 1; apps with the same step ship together |
| `gate` | `healthy` (default): only a version that is healthy on the previous environment can ship. `none`: no check |

An app with no test environment must say `"gate": "none"`. The board then marks it as going straight
to production.
