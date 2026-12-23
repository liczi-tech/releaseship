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

| Field | `pin` | `tag` |
| --- | --- | --- |
| `repo` | where the workflow lives | where the tag is pushed |
| `workflow` | file name of a workflow with `workflow_dispatch`; it writes the version into `versions.<production>.file` of the app and takes the inputs in [requirements.md](requirements.md#2-the-workflow) | |
| `prefix` | | tag prefix, for example `v` |

Apps can share a target. Each deployment still changes one app. Apps released in an order must share one.

## Apps

| Field | Meaning |
| --- | --- |
| `id`, `name` | the key, which is also the name the workflow knows, and the label |
| `group` | heading on the dashboard |
| `repo` | where the code lives, for the list of changes |
| `paths` | folders or files of this app; in a monorepo, only commits that touch them are in its changelog. Include shared code |
| `versions` | per environment: `repo`, `file` and `image` of the Kustomize image entry |
| `target` | key in `targets`; leave it out for an app that never goes to production |
| `gate` | `healthy` (default): only a version that is healthy on the previous environment can ship. `none`: no check |

An app with no test environment must say `"gate": "none"`. The board then marks it as going straight
to production.
