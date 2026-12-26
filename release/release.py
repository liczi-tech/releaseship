#!/usr/bin/env python3
"""Releases the apps of a ReleaseShip board: checks a list, writes versions into Git, and waits for what Argo CD reports.

  plan      checks the whole list and shows it. One mistake refuses all of it.
  release   one app of that list: waits for its number, writes its version, waits for its result.

What it does and why stands in docs/requirements.md. Everything about apps and environments comes from the file of the board, at
the commit of the click. Python 3.9 or newer, and no packages.
"""
import base64
import http.client
import json
import os
import random
import re
import signal
import subprocess
import sys
import tempfile
import time
import traceback
import unicodedata
import urllib.request

APP = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
TAG = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._-]{0,127}")
COMMIT = re.compile(r"(?:sha-)?([0-9a-f]{40})")
SHORT = re.compile(r"(?:sha-)?([0-9a-f]{7,40})")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
ACTIONS = ("what the environment before runs", "the previous version", "this version")
PUSHES = 12
# The board starts the release at the same moment, and GitHub needs a while to list it. Until then the newest run can be an old one that failed.
LOOKS = 4
# shortcut: so many commits are searched for a result, 100 in a request. Raise it when a version waits longer than that for its release.
RESULTS = 2000


class Refused(Exception):
    """Nothing was written. Each line is a reason that the board shows."""

    def __init__(self, *lines):
        super().__init__(*lines)
        self.lines = lines


class Failed(Exception):
    """Argo CD reported a failure."""


class Unknown(Exception):
    """It was written, and nobody knows what became of it."""


class Unanswered(Exception):
    """GitHub did not answer."""


class Broken(Exception):
    """Something stopped that has to answer."""


# ---- words

def clean(text, most=300):
    """Safe for a log: GitHub's runner obeys lines that start with "::" and "##[" anywhere, and nobody sees control characters."""
    text = "".join(c if unicodedata.category(c) not in ("Cc", "Cf", "Cs", "Zl", "Zp") else " " for c in str(text)).replace("##[", "## [")
    return text if len(text) <= most else text[:most] + "…"


def say(text):
    print("  " + clean(text, 1000), flush=True)


def tell(lines):
    """Errors that the board reads. GitHub keeps 10 of a step."""
    for line in lines:
        say(line)
    if len(lines) > 10:
        lines = [*lines[:9], f"{lines[9].split(':')[0]}: and {len(lines) - 9} more reasons, which are in the log"]
    for line in lines:
        print("::error::" + clean(line, 1000).replace("%", "%25"), flush=True)


def written(tag):
    """A version as people read it."""
    found = COMMIT.fullmatch(tag)
    return f"sha-{found[1][:7]}" if found else clean(tag, 40)


def same(a, b):
    """Whether two versions are one. Both can be a commit that is cut to 7 characters or more."""
    x, y = SHORT.fullmatch(a), SHORT.fullmatch(b)
    return a == b or bool(x and y and (x[1].startswith(y[1]) or y[1].startswith(x[1])))


# ---- Git

def with_token(token):
    """The environment for a call to GitHub. The token is in no command line, no file and no message."""
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    server = os.environ.get("GITHUB_SERVER_URL", "https://github.com")
    if token and server.startswith("https://"):
        secret = base64.b64encode(f"x-access-token:{token}".encode()).decode()
        env.update(GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0=f"http.{server}/.extraheader", GIT_CONFIG_VALUE_0=f"AUTHORIZATION: basic {secret}")
    return env


def run_git(*args, given=None, env=None):
    """How it ended. Without an answer in time it did not work."""
    try:
        return subprocess.run(["git", *args], input=given, capture_output=True, env=env, timeout=300)
    except subprocess.TimeoutExpired:
        return subprocess.CompletedProcess(args, 1, b"", b"")


def git(*args, given=None, env=None, check=True):
    done = run_git(*args, given=given, env=env)
    if check and done.returncode:
        raise Broken(f"git {args[0]} did not work")
    return done.stdout.decode("utf-8", "replace") if done.returncode == 0 else None


def fetch(branch):
    """The commit that the branch is at now."""
    if git("fetch", "--quiet", "origin", f"+refs/heads/{branch}:refs/remotes/origin/{branch}", env=with_token(os.environ.get("TOKEN")), check=False) is None:
        raise Unanswered("GitHub did not give the newest commits")
    return git("rev-parse", f"refs/remotes/origin/{branch}").strip()


def show(commit, path):
    return git("show", f"{commit}:{path}", check=False)


# ---- the two files that are read and written. Only the form of the example is understood, and nothing is guessed.

FIELD = re.compile(r"(\s*)(- )?([A-Za-z]+): *(.*?)\s*")


def scalar(text):
    """A value on one line. None for any other form of YAML."""
    if text.startswith('"'):
        try:
            value, end = json.JSONDecoder().raw_decode(text)
        except ValueError:
            return None
        return value if re.fullmatch(r"\s*(#.*)?", text[end:]) else None
    quoted = re.fullmatch(r"'((?:[^']|'')*)'\s*(?:#.*)?", text)
    if quoted:
        return quoted[1].replace("''", "'")
    plain = re.split(r"\s+#", text)[0].strip()
    return None if plain == "" or plain[0] in "'\"|>&*!{}[]%@`#" or ": " in plain else plain


def entries(text, key, alone=False):
    """The entries of a list of small maps, each value with its line. None when there is no such list, or it is written another way.
    `alone`: nothing else may be in the file."""
    lines = text.split("\n")
    starts = [i for i, line in enumerate(lines) if re.fullmatch(rf"{key}:\s*(\[\s*\]\s*)?(#.*)?", line)]
    if len(starts) != 1:
        return None
    found, inner = [], None
    comment = re.compile(r"\s*(#.*)?")
    if alone and not all(comment.fullmatch(line) for line in lines[:starts[0]]):
        return None
    if "[" in lines[starts[0]].split("#")[0]:
        return found if not alone or all(comment.fullmatch(line) for line in lines[starts[0] + 1:]) else None
    for i in range(starts[0] + 1, len(lines)):
        line = lines[i]
        if comment.fullmatch(line):
            continue
        if re.match(r"[^\s-]", line) or line.startswith("---"):
            if alone:
                return None
            break
        part = FIELD.fullmatch(line)
        value = scalar(part[4]) if part else None
        if value is None:
            return None
        indent = len(part[1]) + len(part[2] or "")
        if part[2]:
            if found and indent != inner:
                return None
            found.append({})
            inner = indent
        if not found or indent != inner or part[3] in found[-1]:
            return None
        found[-1][part[3]] = (value, i)
    return found


def entry_of(text, image):
    mine = [e for e in entries(text or "", "images") or [] if e.get("name", ("",))[0] == image]
    return mine[0] if len(mine) == 1 else None


def pin_in(text, image):
    """What a Kustomization asks for: tag, digest and the other name of the image, if it has one. None when it does not say that clearly."""
    entry = entry_of(text, image)
    if not entry or "newTag" not in entry or "digest" not in entry:
        return None
    tag, digest, name = entry["newTag"][0], entry["digest"][0], entry.get("newName", (image,))[0]
    return (tag, digest, "" if name == image else name) if TAG.fullmatch(tag) and DIGEST.fullmatch(digest) else None


def pinned(text, image, pin, again=None):
    """The file with another version. `again`: a line that changes with each try, because Argo CD tries a revision that failed only once."""
    entry, lines = entry_of(text, image), text.split("\n")
    for field, value in (("newTag", pin[0]), ("digest", pin[1])):
        i = entry[field][1]
        lines[i] = re.match(r"\s*(?:- )?[A-Za-z]+: *", lines[i])[0] + (value if value.startswith("sha") else json.dumps(value))  # 1.10 would be a number
    text = "\n".join(lines)
    if again:
        text = re.sub(r"(?m)^# Asked again: .*\n?", "", text).rstrip("\n") + f"\n# Asked again: {again}\n"
    return text


def blocks_in(text, path):
    found = entries(text, "blocked", alone=True) if text is not None else None
    if found is None:
        raise Refused(f"{path} cannot be read, so nobody knows which versions are blocked. It needs a list \"blocked\" with one value on each line, and nothing else")
    return [{k: v[0] for k, v in e.items()} for e in found]


def with_block(text, block):
    edge = re.search(r"(?m)^( *)- ", text)
    edge = edge[1] if edge else ""
    text = re.sub(r"(?m)^blocked:[ \t]*\[\s*\]", "blocked:", text).rstrip("\n") + "\n"
    return text + "".join(f"{edge}{'  ' if i else '- '}{k}: {json.dumps(v, ensure_ascii=False)}\n" for i, (k, v) in enumerate(block.items()))


# ---- the board

class Board:
    """What the file of the board says about the environment of this run."""

    def __init__(self, commit, environment):
        self.path = os.environ.get("BOARD") or ".github/releaseship.json"
        self.repo = os.environ["GITHUB_REPOSITORY"]
        workflow = os.environ["GITHUB_WORKFLOW_REF"].split("@")[0].rsplit("/", 1)[1]
        try:
            board = json.loads(show(commit, self.path) or "")
            order = [e["id"] for e in board["environments"]]
            mine = {key: t for key, t in board["targets"].items() if t["type"] == "pin" and t["repo"].lower() == self.repo.lower() and t["workflow"] == workflow}
            self.all = {a["id"]: a for a in board["apps"]}
            self.apps = {id: a for id, a in self.all.items() if a.get("target") in mine}
            self.release = board.get("release")
        except (ValueError, KeyError, TypeError, AttributeError) as error:
            raise Refused(f"{self.path} is not there or is no board file") from error
        if not mine:
            raise Refused(f"no target in {self.path} names {workflow} of {self.repo}")
        targets = list(mine.values())
        if len({(t.get("branch", "main"), t.get("blocked"), json.dumps(t.get("environments"))) for t in targets}) != 1:
            raise Refused(f"the targets in {self.path} for {workflow} have to agree on branch, blocked and environments")
        self.order, self.branch, self.blocked = order, targets[0].get("branch", "main"), targets[0].get("blocked")
        allowed = targets[0].get("environments") or [order[-1]]
        if not environment and "environments" in targets[0]:
            raise Refused(f"environment is missing. It has to be one of {', '.join(allowed)}")
        self.env = environment or order[-1]
        if self.env not in allowed:
            raise Refused(f"environment: \"{clean(self.env, 40)}\" is not one that this workflow releases to. It has to be one of {', '.join(allowed)}")
        if os.environ.get("GITHUB_REF") != f"refs/heads/{self.branch}":
            raise Refused(f"start this workflow on the branch {self.branch}, which {self.env} follows")

    def place(self, app, env):
        """The version file of an app on an environment."""
        spot = self.apps[app]["versions"].get(env)
        if spot is None:
            return None
        if spot["repo"].lower() != self.repo.lower() or spot.get("branch", "main") != self.branch:
            raise Refused(f"{app}: its version file for {env} is not on {self.branch} of {self.repo}")
        return Place(app, env, spot["file"], spot["image"])

    def gate(self, app):
        """The environment of this app before the one of this run, or None."""
        mine = [e for e in self.order if e in self.apps[app]["versions"]]
        here = mine.index(self.env)
        return self.place(app, mine[here - 1]) if here else None

    def needs_number(self, app):
        return bool(self.release) and self.apps[app].get("release", 0) is not None and self.order.index(self.env) >= self.order.index(self.release["before"])


class Place:
    """One app on one environment."""

    def __init__(self, app, env, file, image):
        self.app, self.env, self.file, self.image = app, env, file, image
        self.context = f"argocd/{env}/{app}"
        self.known = {}

    def pin(self, commit):
        return pin_in(show(commit, self.file), self.image)

    def along(self, commits):
        """What the file asked for at each of these commits."""
        blobs = git("cat-file", "--batch-check=%(objectname)", given="".join(f"{c}:{self.file}\n" for c in commits).encode()).split("\n")
        for blob in {b for b in blobs if re.fullmatch(r"[0-9a-f]{40,64}", b)} - self.known.keys():
            self.known[blob] = pin_in(git("cat-file", "blob", blob), self.image)
        return [(c, self.known.get(b)) for c, b in zip(commits, blobs)]

    def history(self, tip):
        """Newest first, along the branch itself: what was merged into it counts from the merge on."""
        return self.along(git("rev-list", "--first-parent", tip).split())


def undo(pins):
    """The version of now last, and before it those to go back to: after A, B, back to A, then C, it is A, C and never B."""
    stack = []
    for pin in reversed([p for p in pins if p]):
        if pin in stack:
            del stack[stack.index(pin) + 1:]
        else:
            stack.append(pin)
    return stack


# ---- GitHub

def ask(url, token, body=None):
    request = urllib.request.Request(url, data=json.dumps(body).encode() if body else None, headers={"Accept": "application/vnd.github+json", "User-Agent": "releaseship", **({"Authorization": f"Bearer {token}"} if token else {})})
    try:
        with urllib.request.urlopen(request, timeout=30) as answer:
            return json.load(answer)
    except (OSError, ValueError, http.client.HTTPException) as error:
        raise Unanswered("GitHub did not answer") from error


def results(commits, context):
    """What was reported for a context on these commits: (when, state)."""
    owner, name = os.environ["GITHUB_REPOSITORY"].split("/")
    parts = " ".join(f"c{i}: object(oid: {json.dumps(c)}) {{ ... on Commit {{ status {{ context(name: {json.dumps(context)}) {{ state createdAt }} }} }} }}" for i, c in enumerate(commits))
    query = f"query($owner: String!, $name: String!) {{ repository(owner: $owner, name: $name) {{ {parts} }} }}"
    answer = ask(os.environ.get("GITHUB_GRAPHQL_URL", "https://api.github.com/graphql"), os.environ.get("TOKEN"), {"query": query, "variables": {"owner": owner, "name": name}})
    if answer.get("errors") or not (answer.get("data") or {}).get("repository"):
        raise Unanswered("GitHub did not give the results")
    said = [((c or {}).get("status") or {}).get("context") for c in answer["data"]["repository"].values()]
    return [(s["createdAt"], s["state"]) for s in said if s]


def newest(said):
    """The newest state. Of two in the same second it is the one that does not let a version out."""
    return max(said, key=lambda s: (s[0], s[1] != "SUCCESS"))[1] if said else None


def in_hundreds(commits):
    return (commits[i:i + 100] for i in range(0, min(len(commits), RESULTS), 100))


def newest_result(place, pin, history):
    """The newest result of all the times when the environment asked for exactly this image. None: there is none."""
    for some in in_hundreds([c for c, p in history if p == pin]):
        said = results(some, place.context)
        if said:
            return newest(said)
    return None


def ran(place, pin, history):
    return any(state == "SUCCESS" for some in in_hundreds([c for c, p in history if p == pin]) for _, state in results(some, place.context))


# ---- the rules

def own_check(board, place, now, to, back):
    """Asks the program of the project. It can only refuse."""
    path = os.environ.get("OWN_CHECK")
    if not path:
        return
    root = os.environ.get("GITHUB_WORKSPACE") or os.getcwd()
    program = os.path.realpath(os.path.join(root, path))
    if not program.startswith(os.path.realpath(root) + os.sep) or not os.access(program, os.X_OK) or os.path.isdir(program):
        raise Refused(f"the own check {clean(path, 80)} is not there, or is no program")
    name = lambda pin: {"version": pin[0], "image": f"{pin[2] or place.image}:{pin[0]}@{pin[1]}"}
    asked = {"app": place.app, "environment": place.env, "now": name(now), "to": name(to), "back": back, "trial": os.environ.get("DRY_RUN") == "true"}
    env = {k: os.environ[k] for k in ("PATH", "HOME", "LANG", "TMPDIR", "RUNNER_TEMP") if k in os.environ}
    seconds = float(os.environ.get("OWN_CHECK_SECONDS") or 300)
    with subprocess.Popen([program], cwd=root, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, start_new_session=True) as run:
        try:
            out, _ = run.communicate(json.dumps(asked).encode(), timeout=seconds)
        except subprocess.TimeoutExpired:
            os.killpg(run.pid, signal.SIGKILL)
            raise Broken(f"the own check gave no answer for {place.app} in {seconds:g} seconds") from None
    reasons = [line[len("Refused: "):].strip() for line in out.decode("utf-8", "replace").splitlines() if line.startswith("Refused: ")]
    if run.returncode == 1 and reasons:
        raise Refused(*reasons)
    if run.returncode != 0:
        raise Broken(f"the own check ended with {run.returncode} for {place.app}{' and no reason' if run.returncode == 1 else ''}")


def rules(board, place, now, to, way, tip):
    """What has to hold for a version when the list is checked, and again right before it is written."""
    app, version = place.app, written(to[0])
    if board.blocked:
        for block in blocks_in(show(tip, board.blocked), board.blocked):
            if block.get("app") == app and same(block.get("version", ""), to[0]):
                raise Refused(f"{app}: {version} is blocked: {clean(block.get('reason', 'no reason was given'), 120)}")
    if way == "forward":
        gate = board.gate(app)
        if board.apps[app].get("gate") != "none":
            state = newest_result(gate, to, gate.history(tip))
            if state != "SUCCESS":
                raise Refused(f"{app}: {version} " + {None: f"has no result on {gate.env}", "PENDING": f"is still deploying on {gate.env}"}.get(state, f"is not healthy on {gate.env}"))
    elif way == "back" and not ran(place, to, place.history(tip)):
        raise Refused(f"{app}: {version} did not run on {place.env}")
    if to[2] != now[2]:
        raise Refused(f"{app}: {version} has another image name than {place.env} runs")
    own_check(board, place, now, to, way == "back")


def choose(board, place, action, version, now, click):
    """The image of a version, and which way it goes: "same", "back" to one that ran here, or "forward" from the environment before."""
    app = place.app
    gate = board.gate(app)
    history = place.history(click)
    stack = undo([p for _, p in history])
    if action == ACTIONS[1]:
        if len(stack) < 2:
            raise Refused(f"{app}: there is no version before the one that {place.env} runs")
        return stack[-2], "back"
    if action == ACTIONS[0]:
        to = gate and gate.pin(click)
        if not to:
            raise Refused(f"{app}: " + (f"{gate.env} has no version with a tag and a digest" if gate else f"it has no environment before {place.env}"))
        version = to[0]
    if same(version, now[0]):
        before = gate and gate.pin(click)
        if before and before[0] == now[0] and before != now:
            raise Refused(f"{app}: {written(now[0])} on {gate.env} is another image than {written(now[0])} on {place.env}: the same tag, and another digest. Build a version of its own")
        return now, "same"
    find = lambda pins: list(dict.fromkeys(p for _, p in pins if p and same(version, p[0])))
    here, there = find(history), find(gate.history(click)) if gate else []
    if len({p[0] for p in here + there}) > 1:
        raise Refused(f"{app}: {clean(version, 50)} is not one version. Write more of the commit")
    for pin in here:
        # One that was taken back since is new again, so the environment before has to confirm it.
        if (pin in stack or not there) and ran(place, pin, history):
            return pin, "back"
    if there:
        return there[0], "forward"
    if here:
        raise Refused(f"{app}: {written(here[0][0])} did not run on {place.env}")
    raise Refused(f"{app}: {written(version)} was never on {gate.env if gate else place.env}, so its image is not known")


# ---- plan

def listed(text, field):
    """The entries of "app@version, app@version"."""
    found, wrong = {}, []
    for entry in text.split(","):
        app, _, version = entry.strip().partition("@")
        if not APP.fullmatch(app) or not TAG.fullmatch(version):
            wrong.append(f"{field}: \"{clean(entry.strip(), 60)}\" is not app@version")
        elif app in found:
            wrong.append(f"{field}: {app} is there twice")
        found[app] = version
    if wrong:
        raise Refused(*wrong)
    return found


def asked_for():
    """What the inputs ask for: apps with a version or an action, and what the person saw."""
    given = lambda name: os.environ.get(name, "").strip()
    seen = listed(given("SEEN"), "seen") if given("SEEN") else None
    if given("SEVERAL"):
        return {app: (ACTIONS[2], version) for app, version in listed(given("SEVERAL"), "several").items()}, seen
    app, action, version = given("APP"), given("ACTION"), given("VERSION")
    if not APP.fullmatch(app):
        raise Refused("app: choose one, or fill in several")
    if action not in ACTIONS:
        raise Refused(f"action: \"{clean(action, 60)}\" is not one of: {', '.join(ACTIONS)}")
    if action == ACTIONS[2] and not TAG.fullmatch(version):
        raise Refused("version: write the commit of the version, at least 7 characters")
    return {app: (action, version)}, seen


def plan():
    click = os.environ["GITHUB_SHA"]
    if git("rev-parse", "--is-shallow-repository").strip() != "false":
        raise Broken("the checkout has no history. Give actions/checkout \"fetch-depth: 0\"")
    board = Board(click, os.environ.get("ENVIRONMENT", "").strip())
    wanted, seen = asked_for()
    block = os.environ.get("BLOCK", "").strip()
    if seen is not None and seen.keys() != wanted.keys():
        raise Refused("seen: it needs every app of the list exactly once, and no other")
    if block and len(wanted) > 1:
        raise Refused("block: only with one app")
    if block and not board.blocked:
        raise Refused(f"block: {board.path} names no file for blocked versions")
    if len(block) > 200 or any(unicodedata.category(c) in ("Cc", "Cs", "Zl", "Zp") for c in block):
        raise Refused("block: write the reason on one line, with 200 characters at most")
    try:
        tip = fetch(board.branch)
        items, reasons = [], []
        for app, (action, version) in wanted.items():
            try:
                items.append(checked(board, app, action, version, (seen or {}).get(app), block, click, tip))
            except Refused as no:
                reasons += no.lines
    except Unanswered as error:
        raise Refused(f"{error}, so nobody can tell whether this may go out. Start it again") from error
    if reasons:
        raise Refused(*reasons)
    trial = os.environ.get("DRY_RUN") == "true"
    for item in items:
        way = {"same": "is there already, and only its result is looked up", "back": "goes back", "forward": "goes out"}[item["way"]]
        say(f"{item['app']} on {board.env}: {written(item['from'][0])} -> {written(item['to'][0])}, {way}{', and waits for its number' if item['number'] else ''}")
    say("A trial: nothing is released." if trial else "The list is fine.")
    put("GITHUB_OUTPUT", f"apps={json.dumps([i['app'] for i in items])}\nlist={json.dumps(items)}\n")
    put("GITHUB_STEP_SUMMARY", f"### {'Trial for' if trial else 'To'} {board.env}\n\n| App | From | To |\n| --- | --- | --- |\n" + "".join(f"| {i['app']} | `{written(i['from'][0])}` | `{written(i['to'][0])}` |\n" for i in items))


def checked(board, app, action, version, saw, block, click, tip):
    if app not in board.apps:
        raise Refused(f"{clean(app, 60)} is not an app of this workflow")
    place = board.place(app, board.env)
    if not place:
        raise Refused(f"{app} does not go to {board.env}")
    then, now = place.pin(click), place.pin(tip)
    if not then or not now:
        raise Refused(f"{app}: {place.file} has no entry for {place.image} with newTag and digest, each on its own line")
    to, way = choose(board, place, action, version, then, click)
    if now == to:
        way = "same"  # somebody was faster, and it is what was asked for
    elif saw and not same(saw, then[0]):
        raise Refused(f"{app} changed on {board.env} since you looked: you saw {written(saw)}, {board.env} now runs {written(then[0])}. Look again")
    elif then != now:
        raise Refused(f"{app} changed on {board.env} since this run started: it runs {written(now[0])}. Look again")
    if block and way == "same":
        raise Refused(f"block: {board.env} runs {written(to[0])} already, so there is no version of {app} that it leaves")
    rules(board, place, now, to, way, tip)
    return {"app": app, "way": way, "from": then, "to": to, "number": way == "forward" and board.needs_number(app)}


def put(name, text):
    if os.environ.get(name):
        with open(os.environ[name], "a", encoding="utf-8") as file:
            file.write(text)


# ---- release

def poll():
    time.sleep(float(os.environ.get("POLL_SECONDS") or 15))


def wait_for_number(board, app, tag):
    """Until a Git tag with a number is on exactly this commit. This makes no tag and starts no release."""
    commit = COMMIT.fullmatch(tag)
    entry = board.apps[app]
    prefix, code = entry.get("tagPrefix", "v"), entry["repo"]
    if not commit:
        raise Refused(f"{app}: {written(tag)} names no commit, so it cannot have a number")
    # The same code in another place shares the number, and either of them may have started its release.
    names = {a["id"] for a in board.all.values() if a["repo"].lower() == code.lower() and a.get("tagPrefix", "v") == prefix}
    minutes = float(os.environ.get("NUMBER_MINUTES") or 15)
    end = time.monotonic() + minutes * 60
    say(f"{app}: waiting for the number of {written(tag)}")
    looks = 0
    while True:
        looks += 1
        # The run first: one that ended before the tags were read has made its tag by then, or never will.
        over = release_ended(board, code, names, commit[1])
        found = numbers(code, prefix, commit[1])
        if found:
            say(f"{app}: {written(tag)} is v{found[0]}")
            return
        if found is not None and over and looks >= LOOKS:
            raise Refused(f"{app}: the release of {written(tag)} ended without a number, so nothing was deployed. Look at it in {code}, and release it again")
        if time.monotonic() >= end:
            raise Refused(f"{app}: " + (f"the tags of {code} cannot be read" if found is None else f"{written(tag)} got no number in {minutes:g} minutes") + ", so nothing was deployed")
        poll()


def numbers(code, prefix, commit):
    """The numbers on a commit. None: nobody can tell."""
    out = git("ls-remote", "--tags", f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/{code}", f"refs/tags/{prefix}*", env=with_token(os.environ.get("CODE_TOKEN")), check=False)
    if out is None:
        return None
    # A tag with a message has a second line, "^{}", with the commit that it is on.
    on = {ref[:-3] if ref.endswith("^{}") else ref: oid for oid, ref in (line.split("\t") for line in out.splitlines())}
    form = re.compile(rf"refs/tags/{re.escape(prefix)}((?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){{2}})")
    return [form.fullmatch(ref)[1] for ref, oid in on.items() if oid == commit and form.fullmatch(ref)]


def release_ended(board, code, names, commit):
    """Whether every release run of this commit is over. False also when it cannot be read: then only the time ends the waiting."""
    url = f"{os.environ.get('GITHUB_API_URL', 'https://api.github.com')}/repos/{code}/actions/workflows/{board.release['workflow']}/runs?event=workflow_dispatch&per_page=50"
    try:
        runs = ask(url, os.environ.get("CODE_TOKEN"))["workflow_runs"]
        mine = [r for r in runs if r["display_title"] in {f"Release {name}@{commit}" for name in names}]
        return bool(mine) and all(r["status"] == "completed" for r in mine)
    except (Unanswered, KeyError, TypeError):
        return False


def holds(tip, commit):
    return git("merge-base", "--is-ancestor", commit, tip, check=False) is not None


def commit_on(tip, files, message):
    """A commit with these files changed, made beside the checkout."""
    with tempfile.TemporaryDirectory() as folder:
        who = {f"GIT_{role}_{what}": value for role in ("AUTHOR", "COMMITTER") for what, value in (("NAME", "github-actions[bot]"), ("EMAIL", "41898282+github-actions[bot]@users.noreply.github.com"))}
        env = {**os.environ, **who, "GIT_INDEX_FILE": os.path.join(folder, "index")}
        git("read-tree", tip, env=env)
        for path, text in files.items():
            blob = git("hash-object", "-w", "--stdin", given=text.encode()).strip()
            git("update-index", "--cacheinfo", f"100644,{blob},{path}", env=env)
        return git("commit-tree", git("write-tree", env=env).strip(), "-p", tip, given=message.encode(), env=env).strip()


def write(board, place, item):
    """Puts the version into Git and gives the commit whose result counts. Every try begins with what the branch says now."""
    app, env = place.app, place.env
    then, to = tuple(item["from"]), tuple(item["to"])
    actor, block = os.environ.get("GITHUB_ACTOR", ""), os.environ.get("BLOCK", "").strip()
    run = f"{os.environ.get('GITHUB_SERVER_URL')}/{board.repo}/actions/runs/{os.environ.get('GITHUB_RUN_ID')}"
    for _ in range(PUSHES):
        tip = fetch(board.branch)
        now, again, way, since = place.pin(tip), None, item["way"], None
        files = {}
        if block:
            text = show(tip, board.blocked)
            if not any(b.get("app") == app and same(b.get("version", ""), then[0]) for b in blocks_in(text, board.blocked)):
                files[board.blocked] = with_block(text, {"app": app, "version": then[0], "reason": block, "by": actor})
        if now == to:
            asked = []  # since when the branch asks for it without a break
            for commit, pin in place.history(tip):
                if pin != to:
                    break
                asked.append(commit)
            if newest_result(place, to, [(c, to) for c in asked]) not in ("FAILURE", "ERROR"):
                say(f"{app}: {env} asks for {written(to[0])} already")
                since = asked[-1]
                if not files:
                    return since
            else:
                again = f"{run}/attempts/{os.environ.get('GITHUB_RUN_ATTEMPT', '1')}"
            way = "same"
        elif now != then:
            raise Refused(f"{app} changed on {env} since this run started: it runs {written(now[0]) if now else 'an unreadable version'}. Look again")
        elif any(pin != then for _, pin in place.along(git("rev-list", "--ancestry-path", f"{os.environ['GITHUB_SHA']}..{tip}").split())):
            raise Refused(f"{app} changed on {env} since this run started, and went back. Look again")
        if not since:
            rules(board, place, now, to, way, tip)
            files[place.file] = pinned(show(tip, place.file), place.image, to, again)
        does = "Block" if since else "Deploy again" if again else "Go back" if way == "back" else "Release"
        commit = commit_on(tip, files, f"{does}: {app} {written((then if since else to)[0])} on {env}\n\nReleased-by: {actor}\nRun: {run}\n")
        # No answer is not a "no", so what the branch says afterwards counts.
        done = run_git("push", "--quiet", "origin", f"{commit}:refs/heads/{board.branch}", env=with_token(os.environ.get("PUSH_TOKEN")))
        after = fetch(board.branch) if done.returncode else commit
        if holds(after, commit):
            say(f"{app}: written for {env} in {commit[:7]}")
            return since or commit
        if after == tip:
            raise Refused(f"{app}: GitHub did not take the commit. The identity that writes may not push to {board.branch}")
        time.sleep(random.random() * float(os.environ.get("POLL_SECONDS") or 3))
    raise Refused(f"{app}: {board.branch} moved {PUSHES} times while this was written, so nothing was released. Start it again")


def wait(board, place, to, commit):
    """Only a result or the end of the time ends this: the version is written, whatever the network does."""
    app, env, version = place.app, place.env, written(to[0])
    minutes = float(os.environ.get("RESULT_MINUTES") or 20)
    end, state = time.monotonic() + minutes * 60, None
    while True:
        try:
            # A result can sit on a later commit, as long as the environment asks for this version there.
            later = git("rev-list", "--first-parent", "--ancestry-path", "--reverse", f"{commit}..{fetch(board.branch)}").split()
            ours, replaced = [commit], False
            for oid, pin in place.along(later) if later else []:
                if pin != to:
                    replaced = True
                    break
                ours.append(oid)
            said = results([commit, *ours[1:][-99:]], place.context)
            new = newest(said)
            if new != state:
                state = new
                say(f"{app}: {(state or 'no result').lower()}")
            if state == "SUCCESS":
                return
            if state in ("FAILURE", "ERROR"):
                raise Failed(f"Argo CD reports a failure for {version} on {env}. Git asks for it, and the version before may still run: go back, or fix it and release again")
            if replaced:
                raise Unknown(f"another version was written for {env} before Argo CD reported {version}")
        except (Unanswered, Broken):
            say(f"{app}: GitHub did not answer, trying again")
        if time.monotonic() >= end:
            if state == "PENDING":
                raise Unknown(f"Argo CD still syncs {version} on {env} after {minutes:g} minutes. It does one sync of an app at a time: wait, or press Terminate there")
            raise Unknown(f"Argo CD reported nothing about {version} on {env} in {minutes:g} minutes. Look there")
        poll()


def release(app, progress):
    if os.environ.get("DRY_RUN") == "true":
        raise Refused("this is a trial, so nothing is released")
    item = next(i for i in json.loads(os.environ["LIST"]) if i["app"] == app)
    board = Board(os.environ["GITHUB_SHA"], os.environ.get("ENVIRONMENT", "").strip())
    place = board.place(app, board.env)
    if item["number"]:
        wait_for_number(board, app, item["to"][0])
    progress["written"] = True  # from here on nobody can say for sure that nothing went out
    try:
        commit = write(board, place, item)
    except Unanswered as error:
        raise Broken(str(error)) from error
    wait(board, place, tuple(item["to"]), commit)
    say(f"{app}: {written(item['to'][0])} runs on {board.env}")


def main(mode):
    app, progress = os.environ.get("RELEASE_APP", ""), {"written": False}
    try:
        if mode == "plan":
            plan()
        elif mode == "release":
            release(app, progress)
        else:
            raise Broken("mode has to be plan or release")
        return 0
    except Refused as no:
        tell([f"Refused: {line}" for line in no.lines])
    except Failed as bad:
        tell([f"{app} FAILED: {bad}"])
    except Unknown as nobody:
        tell([f"{app} is UNKNOWN: {nobody}"])
    except Exception as error:  # noqa: BLE001: whatever it is, the board has to hear of it
        traceback.print_exc()
        last = traceback.extract_tb(error.__traceback__)[-1]
        what = str(error) if isinstance(error, Broken) else f"{type(error).__name__} in {last.name}, line {last.lineno} of release.py"
        tell([f"BROKEN: {what}. " + ("Look at Argo CD: it may be released." if progress["written"] else "Nothing was released.")])
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else ""))
