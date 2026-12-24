# 11 The page finds your boards

Depends on: 05, 06. It was a part of [07](07-hosted.md). The owner asked for it on 24 December 2026, before C.
"Set up" (07, P2) and the work on text from strangers (07, P1) are not part of this.

## Goal

After the sign-in, without `?board=`, a person sees the accounts and repositories they can reach, and opens a board
with one click, without typing. The next time the list is there at once.

## What the page asks

`src/live/boards.ts`:

1. `GET /user/installations?per_page=100`, all pages
2. for each installation that is not paused, `GET /user/installations/{id}/repositories?per_page=100`, all pages up to
   1,000 repositories in total
3. GraphQL `nodes(ids: …)`, 50 repositories per request, two requests at a time:
   `object(expression: "HEAD:.github/releaseship.json") { ... on Blob { text isTruncated } }`

100 repositories of one account cost at most 4 requests, plus the installations. A deleted or hidden repository is a
`null` node and an error, next to good ones. The name of the App for "Install on GitHub" comes from our own `/api/app`.
**Nothing else is new at GitHub,** and `server/`, `functions/` and `public/_headers` stay as they are.

## What the page shows

| Situation | The page shows |
| --- | --- |
| boards | under each account first its boards, with title and name, then the other repositories, folded, as "no board file" |
| only one board | the same list. **It is not opened by itself**, so that the person can reach the list |
| more than 10 repositories | a search field |
| no installation | what the App may do, "Install on GitHub", who can do that, and "Already asked? GitHub has sent the owner an email. Look again when it is approved" |
| installed, no file anywhere | a sentence, and the repositories |
| the file has mistakes | the repository says so, and its page lists them |
| a paused installation | the account says so |
| a repository whose file could not be read | "not known", with a link to try. Never "no board file" |
| an account that was not read to the end | the account says so |
| more than 1,000 repositories | how far the search went, and that any other board opens by its address |
| the read failed | why. An older list stays, with its age |

Always there: that the list has **only what the App is installed on and the person has access to**, the link
`https://github.com/apps/<slug>/installations/new`, the hint about single sign-on, and a small field for an address.
Every board has a link "All boards". Leaving a board forgets its list and a start without an answer, so the link asks
first when there is one.

**Recent boards.** The search does not find a board on another branch. So the page remembers the last 10 boards that
this person opened, with repository, branch and title, and shows them on top. Only after the file was read and is
valid. The branch is always shown.

## The cache

Decided by the owner. It is the one exception to "nothing from GitHub is written to the browser's storage"
([decision 35](../decisions.md)):

- `localStorage`, one entry, with the id of the signed-in person. In it only: names of accounts and repositories,
  whether there is a board, or that this is not known, its title, the recent boards, and times. **Never** the token, a
  file, a commit, a version, a person's name or an answer of GitHub as it came.
- It is shown at once, with its age, while the page asks again. The fresh answer replaces it. "Look again" asks at
  once. If that fails, the old list stays and says so.
- **Nothing is decided from it.** It is a list of links. Opening a board reads its file and the rights again, and no
  start uses it.
- Signing out deletes it, and so does the sign-in of another person. What is older than 7 days is deleted too, when the
  page is opened. Another person never sees it. When GitHub ends the sign-in (401) it stays, for the same person only.
- **Only a sign-in begins an entry, and a page writes only into the entry of its own person.** So an answer that is late,
  in this tab or in another one, does not bring back what a sign-out deleted.
- What is read from the storage is checked like text from a stranger. A wrong shape, too long or too many: deleted and
  ignored. A storage that is off or full only means no cache.

## Back

A page that Back brings out of the browser's memory signs the person out ([design](../design.md#signing-in)). So the way
from the list to a board and back stays in one document (Navigation API). The board that was left is closed: it reads, keeps
and starts nothing any more.

## Attacks it must refuse

| Attack | Test |
| --- | --- |
| The next person at the same browser | two people one after the other; Back after a sign-out |
| A late answer | two tabs, one signs out while the other still reads |
| Hostile text | markup, direction signs and very long text in a title, and in the storage |
| A link that leads elsewhere | the address is made only from the names that are shown |

## Acceptance criteria

- `npm run check` passes, and `npm test` and the browser tests have every line above by name.
- `git diff <merge of 05> --stat -- server functions public/_headers` has nothing from this task.
- 100 repositories of one account cost the fake at most 4 requests, plus the installations.
- Keyboard, focus, 360 px, light and dark.
