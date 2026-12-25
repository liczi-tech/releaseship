# Host the page

The board is a static page with one small function, on [Cloudflare Pages](https://developers.cloudflare.com/pages/).
Liczi Tech will run one for everybody at `https://releaseship.dev/`. You can run the same build with an App of your
own, if you do not want to trust ours. The steps are the same.

**If you change the code,** the [license](../LICENSE) (AGPL-3.0, section 13) asks you to offer everybody who uses
your page the source of your version, for example with a link to your public fork.

Cloudflare [recommends Workers](https://developers.cloudflare.com/pages/) for new projects. We stay with Pages by
the owner's decision (28); the function uses nothing that exists only there.

## 1. The App

Register it as in [github-app.md](github-app.md#the-app-people-sign-in-with), with `https://<address>/` as its only
callback. The address is your own domain, or `https://<project>.pages.dev/`.

## 2. The project

Fork the repository, then in Cloudflare: **Workers & Pages → Create → Pages → Connect to Git**. Give Cloudflare's
GitHub App access to this one repository only.

| Setting | Value | Because |
| --- | --- | --- |
| Production branch | `main` | |
| Build command | `npm ci --ignore-scripts && npm run build` | no package may run a script of its own while it is installed |
| Build output | `dist/app` | |
| Compatibility date | `2026-12-22` or later | before that, the function's `redirect: 'error'` [does not exist](https://developers.cloudflare.com/workers/runtime-apis/request/#redirect-handling) |
| Preview branches | **None** ([how](https://developers.cloudflare.com/pages/configuration/branch-build-controls/)) | a preview is another address with our name and code that nobody approved |

**Variables and secrets,** for *Production* only. Leave *Preview* empty:

| Name | Value |
| --- | --- |
| `GITHUB_CLIENT_ID` | from the App's page. Public |
| `GITHUB_APP_SLUG` | the last part of `https://github.com/apps/…`. Public |
| `GITHUB_CLIENT_SECRET` | choose **Encrypt** |
| `SKIP_DEPENDENCY_INSTALL` | `1`, so that only the build command above installs |

They count
[from the next deployment](https://developers.cloudflare.com/pages/configuration/build-configuration/#environment-variables),
and the build can read them too. So a bad package that runs during the build gets the client secret, and can put a
script into the page as well. Together that is [the worst case](../SECURITY.md#the-client-secret).

## 3. One address

- Add your [domain](https://developers.cloudflare.com/pages/configuration/custom-domains/) to the project.
- Every deployment keeps an address of its own, such as `373f31e2.<project>.pages.dev`, with the function and the
  secret of that day. Send `<project>.pages.dev` and everything below it to your domain
  ([how](https://developers.cloudflare.com/pages/how-to/redirect-to-custom-domain/), with *Include subdomains*).
  Nobody can sign in on such an address, because GitHub knows only one callback, but it should not answer at all.

Without a domain, `<project>.pages.dev` is the address, and the old deployments stay reachable.

## 4. Nothing added by Cloudflare

Off for this address: Web Analytics, Zaraz, Rocket Loader, Email Address Obfuscation, and Bot Fight Mode, which
[always adds a script](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/).
Our headers refuse most of it, and `no-transform` asks Cloudflare not to try. Zaraz
[changes the policy itself](https://developers.cloudflare.com/fundamentals/reference/policies-compliances/content-security-policies/),
so it must be off.

Check it after the first deployment, and after every change of settings:

```bash
curl -s https://<address>/ | diff - dist/app/index.html && echo "the page is the one that was built"
curl -sI https://<address>/ | grep -i content-security-policy
curl -s https://<address>/api/app
```

## 5. A limit for the function

Without a limit, one stranger can stop everybody from signing in. GitHub accepts at most
[2,000 token requests an hour](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api#secondary-rate-limits)
for one App, and invented codes probably count too. The free plan of Cloudflare also ends at
[100,000 function requests a day](https://developers.cloudflare.com/pages/functions/pricing/), for the whole account
and until midnight UTC. So add a [rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/):
paths that start with `/api/`, 5 requests in 10 seconds per IP address, then block. One such rule is part of the
free plan. It needs your own domain on Cloudflare.

It stops an accident, not an attack: two addresses that stay just below it are enough for GitHub's limit. For the
public board also take the paid Workers plan, which has no daily end.

Who is signed in is not affected, and everybody can still release in GitHub.

## Who can deploy

Everybody who can put a script into this page can take the token of every person who opens it. These can:

- who can push to `main`, or merge into it. Protect the branch: only by pull request, with the checks, and a second
  person where there is one. The checks run on GitHub only while the repository is public. Until then run
  `npm run check` yourself before every merge;
- members of the Cloudflare account who may change Pages, and every API token with that right;
- who knows a [deploy hook](https://developers.cloudflare.com/pages/configuration/deploy-hooks/). It needs no login: do not make one;
- owners of the GitHub organization and of the domain;
- the packages the page is built from ([what holds against that](../SECURITY.md#the-token-is-in-the-page)).

Use passkeys or security keys for both accounts.

## What is kept

| Where | What |
| --- | --- |
| Our function | nothing. It has no storage and writes no log |
| Cloudflare | IP addresses and requests pass through it. [Logs of functions are not stored](https://developers.cloudflare.com/pages/functions/debugging-and-logging/); who may see the project can watch them live, with address and headers but without the bodies that hold code and token |
| The code of a sign-in | it is in the address of the page once, so Cloudflare sees it. It works once, and only with a verifier that is not in the address, [with one exception](../SECURITY.md#the-function) |
| Your browser | the token in `sessionStorage` until the tab is closed or you sign out, and the choice of light or dark. What was read from GitHub is only in memory, except [the list of your boards](../SECURITY.md#the-list-of-boards-stays-in-the-browser): names, titles and times in `localStorage`, until you sign out, somebody else signs in, or the page opens after 7 days |

Versions, code changes and names of repositories go from GitHub to your browser. **They never pass through a server
of Liczi Tech.**

## Replace the client secret

Make a second one on the App's page, put it into Cloudflare, deploy again, sign in once, then delete the old one at
GitHub. Do it after a leak, and when somebody leaves who could read it. Nobody is signed out.

## The brake

If the page, the function or a package was taken over, in this order:

1. Take *Actions: write* out of the App's settings. GitHub
   [applies it at once](https://docs.github.com/en/apps/maintaining-github-apps/modifying-a-github-app-registration#changing-the-permissions-of-a-github-app),
   for everybody. Nothing can be started any more. Later every customer has to approve it again.
2. Delete the client secret, all of them if there are two. Nobody can sign in, and no refresh token can be used.
   Without this step, somebody who had both a script in the page and the secret keeps access.
3. Go back to a [good deployment](https://developers.cloudflare.com/pages/configuration/rollbacks/), or put Access in front. Make a new secret only when the page is clean.
4. Tell every customer to look at their workflows: is one switched off, did one run that nobody started, are runs or
   logs missing? The audit log of their organization knows more than we do.

Tokens that got out can still read until their 8 hours are over. We cannot suspend one customer's installation,
because that takes the private key, which nobody has. The customer can.

## Before strangers may come

Only for the public board: nobody announces the address until
[the security test](tasks/07-hosted.md#the-security-test) is passed. The limit for the function and the redirect of
`*.pages.dev` are there before the client secret.

The page is not hidden behind Cloudflare Access ([decision 29](decisions.md)). Whoever wants that for a copy of their
own adds [Access](https://developers.cloudflare.com/pages/platform/known-issues/#enable-access-on-your-pagesdev-domain)
in front of the domain and of `*.pages.dev`, after the domain: the other way round
[does not work](https://developers.cloudflare.com/pages/platform/known-issues/#custom-domains).

## What the operator takes on

Facts for a lawyer, without conclusions:

- Personal data that passes through the function: a code and a token of the person who signs in. Cloudflare also
  sees IP addresses. The person's name and the names in commits go only to their browser.
- After an incident we cannot tell who was affected: there is no log and no list of users. GitHub's audit log can
  tell the customer. We have no email addresses, so a notice has to be public.
- Deadlines: 72 hours in [GDPR, article 33](https://gdprinfo.eu/en-article-33), and 24 hours in the [Cyber Resilience Act](https://digital-strategy.ec.europa.eu/en/policies/cra-reporting).

## Your own copy, later

Update your fork when you want to; nothing updates by itself. Read [CHANGELOG.md](../CHANGELOG.md) first. A preview
for a branch of yours needs an App of its own.
