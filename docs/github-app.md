# The GitHub App that reports results

Argo CD writes every result to GitHub as a commit status ([requirements](requirements.md)). It signs in as a GitHub
App of its own that can write commit statuses and nothing else.

Most of the setup runs in a terminal. GitHub keeps three clicks for a person: registering the App, installing it,
and creating a second private key.

You need `gh`, signed in as an owner of the organization, and `jq`, `curl` and `openssl`. The commands are for bash.
Run them in one terminal, because later steps use the variables of earlier ones.

## 1. Register the App

```bash
ORG=harbor-shop
REPO=infrastructure                 # the repository Argo CD deploys from
APP=harbor-shop-argocd-status       # unique on all of GitHub, 34 characters at most
KEYS=~/.config/$APP                 # outside every repository

mkdir -p "$KEYS" && chmod 700 "$KEYS"
STATE=$(openssl rand -hex 16)
jq -nr --arg org "$ORG" --arg repo "$REPO" --arg app "$APP" --arg state "$STATE" '
  { name: $app,
    url: "https://github.com/\($org)/\($repo)",
    redirect_url: "http://127.0.0.1:8799/created",
    public: false,
    default_permissions: { statuses: "write" },
    default_events: [] } | tojson | @html
  "<form method=\"post\" action=\"https://github.com/organizations/\($org)/settings/apps/new?state=\($state)\"><input type=\"hidden\" name=\"manifest\" value=\"\(.)\"><button>Register \($app)</button></form>"
' > "$KEYS/register.html"
open "$KEYS/register.html"          # Linux: xdg-open
```

Press the button, then **Create GitHub App** on GitHub. The browser ends on an address that does not load. That is
expected: nothing listens there, and the address holds the code for the next step. The code works once, for one hour.

```bash
read -r -p "Paste the whole address: " URL
[[ $URL == *"state=$STATE"* ]] || echo "STOP: this address is not from your registration"
CODE=$(sed -E 's/.*[?&]code=([A-Za-z0-9]+).*/\1/' <<<"$URL")

ANSWER=$(gh api -X POST "app-manifests/$CODE/conversions")
(umask 077; printf '%s' "$ANSWER" | jq -r .pem > "$KEYS/production.pem")
APP_ID=$(printf '%s' "$ANSWER" | jq -r .id)
printf '%s' "$ANSWER" | jq '{id, slug, permissions, events}'
unset ANSWER CODE URL; rm "$KEYS/register.html"
```

The answer holds the private key, and GitHub shows it only this once. Do not print it. The permissions must be
exactly `statuses: write` and `metadata: read`, which GitHub always adds.

## 2. Install it on one repository

```bash
ORG_ID=$(gh api "orgs/$ORG" --jq .id)
REPO_ID=$(gh api "repos/$ORG/$REPO" --jq .id)
open "https://github.com/apps/$APP/installations/new/permissions?suggested_target_id=$ORG_ID&repository_ids%5B%5D=$REPO_ID"
```

Check that the page says **Only select repositories** with your one repository, then install.

```bash
INSTALLATION_ID=$(gh api "orgs/$ORG/installations" --paginate --jq ".installations[] | select(.app_id == $APP_ID) | .id")
echo "$APP_ID $INSTALLATION_ID"
```

## 3. A second key for the test cluster

Give each cluster its own key, so that one can be revoked without the other. GitHub has no API for this:

```bash
open "https://github.com/organizations/$ORG/settings/apps/$APP"
```

Under **Credentials**, press **Generate a private key**, then move the file out of the downloads folder:

```bash
mv ~/Downloads/"$APP".*.private-key.pem "$KEYS/test.pem" && chmod 600 "$KEYS/test.pem"
```

Two keys are not two sets of rights. Either key can write any status on the repository, so somebody who takes over
the test cluster can also report a "healthy" for production. If that matters to you, take care who can reach the
Argo CD namespace on test. A second App would not change it, because GitHub does not limit an App to some statuses.

## 4. Check a key

This signs in as the App, lists the repositories it can reach, and gives the token back. It prints no secret.

```bash
check_key() (  # check_key <app id> <installation id> <key file>
  set -euo pipefail
  b64() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
  call() { curl -fsS -H @<(printf 'Authorization: Bearer %s' "$1") -H 'Accept: application/vnd.github+json' "${@:2}"; }
  now=$(date +%s)
  head=$(printf '{"alg":"RS256","typ":"JWT"}' | b64)
  body=$(printf '{"iat":%d,"exp":%d,"iss":"%s"}' $((now - 60)) $((now + 300)) "$1" | b64)
  sign=$(printf '%s.%s' "$head" "$body" | openssl dgst -sha256 -sign "$3" -binary | b64)
  jwt="$head.$body.$sign"
  call "$jwt" https://api.github.com/app | jq -c '{slug, permissions, events}'
  token=$(call "$jwt" -X POST "https://api.github.com/app/installations/$2/access_tokens" | jq -r .token)
  call "$token" https://api.github.com/installation/repositories | jq -c '[.repositories[].full_name]'
  call "$token" -X DELETE https://api.github.com/installation/token && echo "token given back"
)

check_key "$APP_ID" "$INSTALLATION_ID" "$KEYS/production.pem"
check_key "$APP_ID" "$INSTALLATION_ID" "$KEYS/test.pem"
```

Both must print one repository and the two permissions.

## 5. Hand the keys over

Argo CD Notifications needs the App id, the installation id and the key of its cluster
([requirements](requirements.md)). Put the keys into the secret store that your clusters read from, check that a
status arrives, and delete the files in `$KEYS`. A key never belongs in Git, a chat or a ticket.

**To replace a key:** create a new one (step 3), check it, hand it over, and only then delete the old one on the same
page. **If a key leaks,** delete it there first. Tokens already made from it can live for up to an hour, so also
suspend the installation if you have to stop them at once.
