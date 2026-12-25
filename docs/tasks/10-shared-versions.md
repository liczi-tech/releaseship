# 10 One version in several places, and several images in one place

Asked for by the owner on 25 December 2026, while an existing project with about a dozen apps is prepared for [22](22-released-versions.md). It has everything
that the board does not know yet. This task says what the next steps have to take into account. **Part 1 is about the rules of 22 and comes with 22a.** Part 2 comes after 22b.

## Goal

```text
                       test                 production
shop, image A    ->  shop (once)   ->   north   v1.5.0     released on Monday
                                   ->   south   v1.5.0     the same image and number, released on Thursday
payments, image B ->  shop (the same Argo CD application as A)   ->   north, south
```

- One image runs in several places. Each place is released apart, and the version has **one** number everywhere.
- Several images, each from its own repository, run in one Argo CD application. Each has its own versions and its own numbers.
- An app that had numbers before it came to the board keeps them, and its old versions can still be read.

## What the board assumes today

| Assumption | Where | Why it does not hold |
| --- | --- | --- |
| The result of an app is `argocd/<environment>/<id of the app>` | `src/github/read.ts`, `src/github/progress.ts` | `north` has no test of its own: what counts is `argocd/test/shop`. And two images share one Argo CD application |
| Two apps with the same `repo` need different prefixes | 22, "The file" | `north` and `south` are the same code, and a number belongs to the code |
| The tag of the image names a commit (`COMMIT` in `src/github/read.ts`) | `pinOf` in the same file | An older pin says `0.1.0`. It becomes a version without a commit: no changes, and no number of a Git tag fits it |
| A version gets its number with a release that nobody made before | 22, "The rules" | `south` releases on Thursday what `north` gave a number on Monday |

## Part 1: rules, with 22a

1. **Same `repo` and same `tagPrefix` are allowed when the apps are the same code:** the same `paths` and the same name of the image in every environment that both have. Otherwise it stays a mistake in the file, and the
   message names the field that differs. With different `paths` the two would propose different numbers for one commit.
2. **The second place asks for no number.** The version has one, so the button says "Promote v1.5.0 to Production", and `numbers` is empty for it.
3. **Both places in one list, version without a number:** the number is asked once, at the first of them. The other rows show it and say so. `numbers` names the same tag for each:
   `north@shop-v1.5.0, south@shop-v1.5.0`. The first turn makes the tag, the second finds it on the same commit.
4. **Two versions of the same code in one list,** both without a number: two proposals, and the second counts on from the first. The same number twice is refused at once.
5. **Several numbers for one place stay apart:** the image of `payments` has its own prefix. The page never shows a number for the Argo CD application as a whole.
6. **A rollback of one place** changes nothing for the other, and a block counts for the place where it was made. The dialog offers to block the version for the other places too, and nothing is ticked beforehand.

## Part 2: the live board, after 22b

1. **`result` in an entry of `versions`:** the name that Argo CD reports under, when it is not the id of the app.

   ```json
   { "id": "south", "repo": "harbor-shop/shop", "tagPrefix": "shop-v", "target": "cluster",
     "versions": {
       "test": { "repo": "harbor-shop/infra", "file": "k8s/test/shop/kustomization.yaml", "image": "ghcr.io/harbor-shop/shop", "result": "shop" },
       "prod": { "repo": "harbor-shop/infra", "file": "k8s/prod/south/kustomization.yaml", "image": "ghcr.io/harbor-shop/shop" } } }
   ```

   Missing: the id, as today. The name of the app for the workflow stays the id. The gate and the workflow have to read the same result, so it goes into [requirements](../requirements.md) too.
2. **Two images behind one result.** The result says how the whole application is. A red one after a release of A may come from B. The page says "Shop reports: failed", with the name from `result`, and does not say that this image
   is broken. A result counts for a version by the file, as today: a release of B does not make the result of A void when the entry of A did not change.
   Two releases to the same Argo CD application at the same time: the page warns before the second one, because nobody can tell their results apart.
3. **Older pins with a number.** When a tag of the image is not a commit, and prefix and tag together are a Git tag (`shop-v` + `0.1.0`), the version is the commit of that Git tag. No such tag: as today, the text of the pin.
   So "the version before" works across the change from one form to the other. **Same digest, other text of the tag:** the board shows the same version and offers no release.
4. **A release that takes longer than its workflow.** A database migration may run for hours, and the workflow stops waiting earlier. That is "not known yet" and never "failed". The page goes on reading Argo CD's result and says since when it waits.
5. **An app without a test environment** and with numbers: `"gate": "none"`, one environment. The button says "Release as v1.5.0 to Production", and the row says that nothing was checked before.

## What the project has to bring

For [requirements](../requirements.md), and later for the check of [21](21-setup-skill.md):

- **An app joins alone.** The others keep `"target": null` and stay visible without a button. With `numbersFrom`, every app that has the target gets numbers, so an app joins the target only when its workflow can take `numbers`.
- **One place gives out numbers.** An older workflow that makes the same tags has to stop for an app when it joins. Tags that it made count. What it did besides, such as release notes or a scan of the image, needs a new home or a decision to drop it.
- **The proposal of the workflow follows `test/fixtures/numbers.json`.** Differences that were found in a real one: what a breaking change raises, below and above 1.0.0, and what the first number is. Whoever starts in GitHub would get
  another number than the board proposes.
- **Images that a rollback needs must not be cleaned up.** When only the commit stands in the registry as the tag, a cleanup by age or by "has no number" can delete what production runs.
- **Automatic sync applies everything that waits.** Before an app joins, nothing else may be waiting for production.

## Not in this task

One click that releases to all places at once with one result. A list does that already, one row for each place. Also no numbers for an Argo CD application, and no second page for places.

## Open for the owner

1. In a list with both places, may the second go out when the first failed? Proposed: as for every list, only without "in order".
2. Blocking a version for the other places: only offered (proposed), or always?

## Tests

- By name: same code in two places with one number; the second place asks for nothing; both in one list; two versions of one code in one list; other `paths` with the same prefix is refused.
- A result under another name lets a version out, and a missing one does not. A failure of the neighbour image is told with the name of the application.
- A pin `0.1.0` with and without its Git tag; from `0.1.0` to the commit with the same digest; "the version before" across that change.
- A workflow that stopped waiting, then a success an hour later.
- **A board without `result`, and with one place for each app, reads and sends exactly what it does today.** The recorded answers stay equal.
- On the demo: one app of Harbor Shop with two places, to look at.
