# 27 The projects we have move to the one script

Depends on: [08](08-template.md), step H of the [plan](../plan.md), and one good release in each project with the script it has today. Asked for by the owner on 25 December 2026.

## Goal

No project keeps a release script of its own. It has a board file, a short workflow that uses our action, and code only for what is really special about it.

## Why

Two projects have a script each, about 900 and 1,700 lines with what belongs to them. Both choose a version, check it, write it, push again when `main` moved, wait for Argo CD, go back and block.
Every mistake has to be found and repaired twice, and a third project would start with a third script.

## Before any code: the comparison

Read both scripts and write down each rule they have, as a table in the pull request. This repository is public: no name, host, path or number of a project, neither there nor in a test.

| The rule is | Then |
| --- | --- |
| in the script of 08 already | nothing |
| useful for any project | it goes into the script, with a test |
| special for one project | it becomes an [own check](08-template.md#own-checks) in that project |
| needed by nobody any more | it is dropped, and the table says why |

What is known to be missing or special today:

- **Several images in one place, released apart:** [10](10-shared-versions.md) has the rules. The project that needs it waits for 10.
- **A step in the database that a person does by hand:** an own check, which refuses until the step is noted.
- **Tests that have to pass for this version before production:** an own check, which looks up their result. If it has to wait, it says for how long at most.
- **A folder of another form than the example:** first ask whether the folder can change. Only if it cannot, the script learns the form.

If a rule fits none of the lines, stop and ask the owner. A switch in the script that only one project sets is an own check in disguise.

## The move, one project at a time

The smaller project first. In each:

1. The new workflow is added under another name, only as a trial (`dry_run`), beside the old one. The board still starts the old one.
2. Both show their plan for the same cases: a new version, the previous one, a blocked one, one that is not healthy before, `main` moved. They have to agree, or the pull request says why not.
3. The owner lets the board start the new one, releases once and goes back once.
4. Then the old script and workflow are deleted. Going back to them is one revert until then.

Changes in those repositories are pull requests there, and the owner merges and releases. Nothing about them is written here.

## Acceptance criteria

- The table covers every function of both scripts.
- Each rule that came into the script has a test that fails without it.
- In both projects: a release and a rollback from the board with the new workflow, and the old script is gone.
- What a project still has of its own is its board file, its workflow and its own checks. The pull request says how many lines that is.
- A repair in the script reaches a project by changing one line, the commit of the action.
