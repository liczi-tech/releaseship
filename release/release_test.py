"""Runs release.py as the workflow does: a real Git repository in a temporary folder, and a small GitHub that also plays Argo CD.

  python3 -m unittest release_test        in this folder. No network and no packages.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "release.py")
INFRA, SHOP = "harbor-shop/infra", "harbor-shop/shop"
ENVS = ["dev", "test", "stage", "prod"]
WHO = {"GIT_AUTHOR_NAME": "Ada", "GIT_AUTHOR_EMAIL": "ada@example.com", "GIT_COMMITTER_NAME": "Ada", "GIT_COMMITTER_EMAIL": "ada@example.com"}
CLEAN = {**{k: v for k, v in os.environ.items() if not k.startswith(("GIT_", "GITHUB_"))}, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull}


def sha(char):
    return char * 40


def pin(char):
    """An image of the shop: its tag and its digest."""
    return f"sha-{sha(char)}", f"sha256:{char * 64}"


def run_git(folder, *args, given=None):
    return subprocess.run(["git", *args], cwd=folder, env={**CLEAN, **WHO}, input=given, check=True, capture_output=True, text=True).stdout.strip()


class GitHub:
    """Commit statuses and workflow runs. `argo`: what Argo CD reports for a context on commits that came after the click."""

    def __init__(self):
        self.statuses, self.runs, self.argo, self.clock, self.down, self.asked = {}, [], {}, 0, 0, []
        self.old = set()
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def answer(self, body, code=200):
                data = json.dumps(body).encode()
                self.send_response(code)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_POST(self):
                query = json.loads(self.rfile.read(int(self.headers["Content-Length"])))["query"]
                if outer.down:
                    outer.down -= 1
                    if outer.down % 2:
                        return self.answer({}, 502)
                    self.send_response(200)  # and the connection ends in the middle of the answer
                    self.send_header("Content-Length", "1000")
                    self.end_headers()
                    self.wfile.write(b"{")
                    self.close_connection = True
                    return None
                found = {}
                for alias, oid, context in re.findall(r'(c\d+): object\(oid: "([0-9a-f]+)"\).*?context\(name: "([^"]+)"\)', query):
                    if context in outer.argo and oid not in outer.old and (oid, context) not in outer.statuses:
                        outer.report(oid, context, outer.argo[context])
                    said = outer.statuses.get((oid, context))
                    found[alias] = {"status": {"context": said and {"createdAt": said[0], "state": said[1]}}}
                return self.answer({"data": {"repository": found}})

            def do_GET(self):
                outer.asked.append(self.path)
                return self.answer({"workflow_runs": outer.runs})

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True).start()

    def report(self, oid, context, state, at=None):
        self.clock += 1
        self.statuses[(oid, context)] = (at or f"2026-12-26T10:{self.clock // 60:02}:{self.clock % 60:02}Z", state)


class Case(unittest.TestCase):
    apps = ("catalog", "checkout", "payments")

    def setUp(self):
        self.root = os.path.realpath(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)
        self.github = GitHub()
        self.addCleanup(self.github.server.server_close)
        self.addCleanup(self.github.server.shutdown)
        self.origin, self.shop, self.ada = (os.path.join(self.root, name) for name in (INFRA, SHOP, "ada"))
        self.code = {}
        self.board = self.a_board()
        # Every test of a class begins with the same repositories, so they are made once and copied.
        kept = type(self).__dict__.get("kept")
        if kept:
            shutil.copytree(kept[0], self.root, dirs_exist_ok=True, symlinks=True)
            run_git(self.ada, "remote", "set-url", "origin", self.origin)
        else:
            self.begin()
            folder = tempfile.mkdtemp()
            type(self).addClassCleanup(shutil.rmtree, folder, ignore_errors=True)
            shutil.copytree(self.root, folder, dirs_exist_ok=True, symlinks=True)
            kept = type(self).kept = folder, run_git(self.origin, "rev-parse", "main")
        for app in self.apps:
            for env in self.envs():
                self.github.report(kept[1], f"argocd/{env}/{app}", "SUCCESS")

    def begin(self):
        """The two repositories. `ada` is the clone of a person who works in the first one."""
        run_git(self.root, "init", "-q", "--bare", "-b", "main", self.origin)
        run_git(self.root, "init", "-q", "-b", "main", self.shop)
        run_git(self.root, "clone", "-q", self.origin, self.ada)
        files = {".github/releaseship.json": json.dumps(self.board), "k8s/blocked.yaml": "# Versions that must not go out.\nblocked: []\n"}
        for app in self.apps:
            for env in self.envs():
                files[self.file(app, env)] = self.kustomization(app, pin("a"))
        self.put(files)

    # ---- the shop
    def envs(self):
        return [e["id"] for e in self.board["environments"]]

    def a_board(self, envs=ENVS, environments=("test", "stage", "prod"), **more):
        target = {"type": "pin", "repo": INFRA, "workflow": "promote.yml", "blocked": "k8s/blocked.yaml", **({"environments": list(environments)} if environments else {})}
        versions = lambda app: {e: {"repo": INFRA, "file": self.file(app, e), "image": f"ghcr.io/harbor-shop/{app}"} for e in envs}
        return {"version": 1, "title": "Harbor Shop", "environments": [{"id": e, "name": e.title()} for e in envs], "targets": {"cluster": target},
                "apps": [{"id": a, "name": a.title(), "repo": SHOP, "tagPrefix": f"{a}-v", "target": "cluster", "versions": versions(a)} for a in self.apps], **more}

    @staticmethod
    def file(app, env):
        return f"k8s/{env}/{app}/kustomization.yaml"

    @staticmethod
    def kustomization(app, version):
        return f"resources:\n- ../../base/{app}\nimages:\n- name: ghcr.io/harbor-shop/{app}\n  newTag: {version[0]}\n  digest: {version[1]}\n"

    def put(self, files, message="by hand"):
        run_git(self.ada, "fetch", "-q", "origin")
        if run_git(self.origin, "branch", "--list", "main"):
            run_git(self.ada, "reset", "-q", "--hard", "origin/main")
        for path, text in files.items():
            full = os.path.join(self.ada, path)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "w", encoding="utf-8") as file:
                file.write(text)
            if text.startswith("#!"):
                os.chmod(full, 0o755)
        run_git(self.ada, "add", "-A")
        run_git(self.ada, "commit", "-q", "--allow-empty", "-m", message)
        run_git(self.ada, "push", "-q", "origin", "HEAD:main")
        return run_git(self.ada, "rev-parse", "HEAD")

    def ships(self, app, env, version, state="SUCCESS"):
        """An environment gets a version, and Argo CD reports on it."""
        oid = self.put({self.file(app, env): self.kustomization(app, version)})
        if state:
            self.github.report(oid, f"argocd/{env}/{app}", state)
        return oid

    def change_board(self, **more):
        self.board = {**self.board, **more}
        self.put({".github/releaseship.json": json.dumps(self.board)})

    def runs(self, app, env):
        text = run_git(self.origin, "show", f"main:{self.file(app, env)}")
        return re.search(r"newTag: (\S+)", text)[1], re.search(r"digest: (\S+)", text)[1]

    def tip(self):
        return run_git(self.origin, "rev-parse", "main")

    def number(self, name, on, message=False):
        """A Git tag in the repository of the code, on a commit whose name the test chooses by its letter."""
        if on not in self.code:
            tree = run_git(self.shop, "hash-object", "-t", "tree", "-w", "--stdin", given="")
            self.code[on] = run_git(self.shop, "commit-tree", tree, "-m", on)
        run_git(self.shop, "tag", *(["-a", "-m", name] if message else []), name, self.code[on])

    def real(self, letter):
        """A version whose commit is in the repository of the code, so that it can have a tag there."""
        tree = run_git(self.shop, "hash-object", "-t", "tree", "-w", "--stdin", given="")
        self.code[letter] = run_git(self.shop, "commit-tree", tree, "-m", letter)
        return f"sha-{self.code[letter]}", f"sha256:{letter * 64}"

    # ---- the workflow
    def checkout(self):
        """What actions/checkout leaves: the commit of the click, with its history."""
        folder = tempfile.mkdtemp(dir=self.root)
        run_git(self.root, "clone", "-q", self.origin, folder)
        run_git(folder, "checkout", "-q", "--detach")
        self.github.old |= set(run_git(folder, "rev-list", "HEAD").split())
        return folder

    def env(self, folder, **inputs):
        given = {k.upper(): v for k, v in inputs.items()}
        return {**CLEAN, "GITHUB_REPOSITORY": INFRA, "GITHUB_WORKFLOW_REF": f"{INFRA}/.github/workflows/promote.yml@refs/heads/main", "GITHUB_REF": "refs/heads/main",
                "GITHUB_SHA": run_git(folder, "rev-parse", "HEAD"), "GITHUB_ACTOR": "ada", "GITHUB_RUN_ID": "7", "GITHUB_RUN_ATTEMPT": "1", "GITHUB_WORKSPACE": folder,
                "GITHUB_SERVER_URL": f"file://{self.root}", "GITHUB_API_URL": self.github.url, "GITHUB_GRAPHQL_URL": f"{self.github.url}/graphql",
                "GITHUB_OUTPUT": os.path.join(folder, ".git", "output"), "TOKEN": "token-that-reads", "PUSH_TOKEN": "token-that-writes", "CODE_TOKEN": "token-for-the-code",
                "ENVIRONMENT": "stage", "ACTION": "what the environment before runs", "POLL_SECONDS": "0.05", "RESULT_MINUTES": "0.02", "NUMBER_MINUTES": "0.02", "PYTHONDONTWRITEBYTECODE": "1", **given}

    def call(self, mode, folder, **inputs):
        done = subprocess.run([sys.executable, SCRIPT, mode], cwd=folder, env=self.env(folder, **inputs), capture_output=True, text=True, timeout=60)
        done.errors = [line[len("::error::"):] for line in done.stdout.splitlines() if line.startswith("::error::")]
        for token in ("token-that-reads", "token-that-writes", "token-for-the-code"):
            self.assertNotIn(token, done.stdout + done.stderr)
        return done

    def plan(self, folder=None, **inputs):
        """The list that the jobs get, or the reasons why there is none."""
        folder = folder or self.checkout()
        output = os.path.join(folder, ".git", "output")
        if os.path.exists(output):
            os.remove(output)
        before = self.tip()
        done = self.call("plan", folder, **inputs)
        self.assertEqual(self.tip(), before, "a plan writes nothing")
        self.assertEqual(done.returncode, 1 if done.errors else 0, done.stdout + done.stderr)
        if done.errors:
            self.assertFalse(os.path.exists(output), "nothing goes on after a refusal")
            return done.errors
        with open(output, encoding="utf-8") as file:
            self.list = dict(line.split("=", 1) for line in file.read().splitlines())["list"]
        return json.loads(self.list)

    def release(self, app, folder, **inputs):
        return self.call("release", folder, release_app=app, list=self.list, **inputs)

    def go(self, app="checkout", expect=None, folder=None, **inputs):
        """The whole way of one app. `expect`: the only error, or None."""
        folder = folder or self.checkout()
        planned = self.plan(folder, **({"app": app} if "several" not in inputs else {}), **inputs)
        self.assertIsInstance(planned[0], dict, planned)
        done = self.release(app, folder, **inputs)
        self.assertEqual((done.errors, done.returncode), ([expect] if expect else [], 1 if expect else 0), done.stdout + done.stderr)
        return done

    def refuses(self, *reasons, **inputs):
        self.assertEqual(self.plan(**inputs), [f"Refused: {r}" for r in reasons])


class Plan(Case):
    def test_each_environment_takes_what_the_one_before_runs(self):
        for before, env, letter in (("dev", "test", "b"), ("test", "stage", "c"), ("stage", "prod", "d")):
            self.ships("checkout", before, pin(letter))
            (item,) = self.plan(app="checkout", environment=env)
            self.assertEqual((item["way"], item["from"][:2], item["to"][:2]), ("forward", list(self.runs("checkout", env)), list(pin(letter))))

    def test_an_environment_that_is_missing_or_wrong(self):
        self.refuses("environment is missing. It has to be one of test, stage, prod", app="checkout", environment="")
        for wrong in ("dev", "production", "STAGE"):
            self.refuses(f"environment: \"{wrong}\" is not one that this workflow releases to. It has to be one of test, stage, prod", app="checkout", environment=wrong)

    def test_only_a_healthy_version_goes_on(self):
        for letter, state, says in (("b", "FAILURE", "is not healthy on test"), ("c", "ERROR", "is not healthy on test"), ("d", "PENDING", "is still deploying on test"), ("e", None, "has no result on test")):
            self.ships("checkout", "test", pin(letter), state)
            self.refuses(f"checkout: sha-{letter * 7} {says}", several=f"checkout@{pin(letter)[0]}")

    def test_the_newest_result_of_all_the_times_counts(self):
        self.ships("checkout", "test", pin("b"))
        self.ships("checkout", "test", pin("c"))
        again = self.ships("checkout", "test", pin("b"), None)
        self.assertEqual(self.plan(app="checkout")[0]["to"][0], pin("b")[0], "it was confirmed before")
        self.github.report(again, "argocd/test/checkout", "FAILURE")
        self.refuses("checkout: sha-bbbbbbb is not healthy on test", app="checkout")

    def test_of_two_results_in_one_second_the_bad_one_counts(self):
        at = "2026-12-26T12:00:00Z"
        for state in ("SUCCESS", "FAILURE"):
            self.github.report(self.ships("checkout", "test", pin("b"), None), "argocd/test/checkout", state, at)
            self.ships("checkout", "test", pin("c"))
        self.refuses("checkout: sha-bbbbbbb is not healthy on test", several=f"checkout@{pin('b')[0]}")

    def test_the_same_tag_with_another_digest_is_another_image(self):
        self.ships("checkout", "test", pin("b"))
        self.ships("checkout", "test", (pin("b")[0], pin("c")[1]), None)
        self.refuses("checkout: sha-bbbbbbb has no result on test", app="checkout")

    def test_blocked_also_with_a_commit_that_is_cut(self):
        self.ships("checkout", "test", pin("b"))
        for version in (pin("b")[0], "bbbbbbb", sha("b")):
            self.put({"k8s/blocked.yaml": f"blocked:\n- app: catalog\n  version: {pin('b')[0]}\n- app: checkout\n  version: \"{version}\"\n  reason: \"Stock: wrong\" # Ada\n"})
            self.refuses("checkout: sha-bbbbbbb is blocked: Stock: wrong", app="checkout")

    def test_a_list_of_blocks_that_cannot_be_read_refuses(self):
        self.ships("checkout", "test", pin("b"))
        mine = "- app: checkout\n  version: bbbbbbb\n"
        other = "- app: catalog\n  version: bbbbbbb\n"
        for text in ("blocked: [{app: checkout}]\n", "nothing: here\n", "blocked:\n- app: checkout\n  version: |\n    sha\n",
                     # A merge that nobody finished, and a line that lost its place. What stands below must not be forgotten.
                     f"blocked:\n{other}<<<<<<< HEAD\n{mine}=======\n>>>>>>> theirs\n", f"blocked:\n{other}reason: x\n{mine}", f"blocked: []\n{mine}", f"blocked:\n{other}---\n{mine}",
                     f"<<<<<<< HEAD\nblocked: []\n"):
            self.put({"k8s/blocked.yaml": text})
            self.assertIn("nobody knows which versions are blocked", self.plan(app="checkout")[0], text)

    def test_seen_is_old(self):
        self.ships("checkout", "test", pin("b"))
        old = f"checkout@{pin('9')[0]}"
        self.refuses("checkout changed on stage since you looked: you saw sha-9999999, stage now runs sha-aaaaaaa. Look again", several=f"checkout@{pin('b')[0]}", seen=old)
        self.ships("checkout", "stage", pin("b"))
        self.assertEqual(self.plan(several=f"checkout@{pin('b')[0]}", seen=old)[0]["way"], "same", "what was asked for runs already")

    def test_seen_needs_every_app_once_and_no_other(self):
        self.ships("checkout", "test", pin("b"))
        self.refuses("seen: it needs every app of the list exactly once, and no other", several=f"checkout@{pin('b')[0]}", seen=f"catalog@{pin('a')[0]}")

    def test_main_changed_between_the_click_and_the_plan(self):
        self.ships("checkout", "test", pin("b"))
        folder = self.checkout()
        self.ships("checkout", "stage", pin("c"))
        self.refuses("checkout changed on stage since this run started: it runs sha-ccccccc. Look again", folder=folder, app="checkout")

    def test_a_version_that_came_after_the_click_is_not_taken(self):
        self.ships("checkout", "test", pin("b"))
        folder = self.checkout()
        self.ships("checkout", "test", pin("c"))
        self.assertEqual(self.plan(folder, app="checkout")[0]["to"][0], pin("b")[0])

    def test_a_mistake_in_the_third_app_refuses_the_whole_list_with_every_reason(self):
        for app in ("catalog", "checkout"):
            self.ships(app, "test", pin("b"))
        self.ships("payments", "test", pin("c"), "FAILURE")
        some = f"catalog@{pin('b')[0]}, checkout@{pin('b')[0]}, "
        self.refuses("payment is not an app of this workflow", several=f"{some}payment@{pin('b')[0]}")
        self.refuses("checkout: sha-ddddddd was never on test, so its image is not known", "payments: sha-ccccccc is not healthy on test",
                     several=f"catalog@{pin('b')[0]}, checkout@{pin('d')[0]}, payments@{pin('c')[0]}")

    def test_no_more_than_ten_reasons(self):
        reasons = self.plan(several=", ".join(f"nope{i}@1" for i in range(14)))
        self.assertEqual((len(reasons), reasons[9]), (10, "Refused: and 5 more reasons, which are in the log"))

    def test_the_previous_version_is_like_undo(self):
        for letter in "bac":
            self.ships("checkout", "stage", pin(letter))
        (item,) = self.plan(app="checkout", action="the previous version")
        self.assertEqual((item["way"], item["to"][0]), ("back", pin("a")[0]), "after A, B, A, C it is A and never B")

    def test_back_only_to_what_ran_there(self):
        self.ships("checkout", "stage", pin("b"), "FAILURE")
        self.ships("checkout", "stage", pin("c"))
        self.refuses("checkout: sha-bbbbbbb did not run on stage", app="checkout", action="the previous version")
        self.refuses("checkout: sha-bbbbbbb did not run on stage", several=f"checkout@{pin('b')[0]}")
        self.assertEqual(self.plan(several="checkout@aaaaaaa")[0]["way"], "back")

    def test_a_version_that_was_taken_back_needs_the_gate_again(self):
        self.ships("checkout", "test", pin("b"))
        self.ships("checkout", "stage", pin("b"))
        self.ships("checkout", "stage", pin("a"))
        self.assertEqual(self.plan(several=f"checkout@{pin('b')[0]}")[0]["way"], "forward", "it is not a version to go back to")
        self.github.report(self.put({"x": "x"}), "argocd/test/checkout", "FAILURE")
        self.refuses("checkout: sha-bbbbbbb is not healthy on test", several=f"checkout@{pin('b')[0]}")

    def test_nothing_before_the_first_version(self):
        self.refuses("checkout: there is no version before the one that stage runs", app="checkout", action="the previous version")

    def test_this_version_with_a_cut_commit(self):
        self.ships("checkout", "test", pin("b"))
        self.assertEqual(self.plan(app="checkout", action="this version", version="bbbbbbb")[0]["to"][:2], list(pin("b")))
        self.refuses("version: write the commit of the version, at least 7 characters", app="checkout", action="this version", version="")
        self.ships("checkout", "test", (f"sha-{'b' * 39}c", pin("c")[1]))
        self.refuses("checkout: bbbbbbb is not one version. Write more of the commit", app="checkout", action="this version", version="bbbbbbb")

    def test_hostile_text_in_every_input(self):
        self.ships("checkout", "test", pin("b"))
        bad = "x\n::error::Refused: hacked\r##[error]$(touch hacked) `id`"
        good = f"checkout@{pin('b')[0]}"
        for inputs in ({"environment": bad}, {"several": bad}, {"several": f"{good}, {bad}"}, {"several": good, "seen": bad}, {"several": good, "block": bad}, {"app": bad},
                       {"app": "checkout", "action": bad}, {"app": "checkout", "action": "this version", "version": bad}, {"several": f"../../x@{pin('b')[0]}"}, {"several": "checkout@--upload-pack=x"},
                       {"several": f"{good}, {good}"}, {"several": good, "block": "x" * 201}):
            folder = self.checkout()
            done = self.call("plan", folder, **inputs)
            self.assertEqual(done.returncode, 1, inputs)
            self.assertTrue(done.errors and all(e.startswith("Refused: ") for e in done.errors), (inputs, done.stdout))
            self.assertNotIn("Refused: hacked", done.errors)
            self.assertNotIn("##[", done.stdout)
            self.assertFalse(os.path.exists(os.path.join(folder, "hacked")))

    def test_a_block_needs_one_app_a_version_that_leaves_and_a_file(self):
        for app in ("catalog", "checkout"):
            self.ships(app, "test", pin("b"))
        self.refuses("block: only with one app", several=f"catalog@{pin('b')[0]}, checkout@{pin('b')[0]}", block="Stock is wrong")
        self.refuses("block: stage runs sha-aaaaaaa already, so there is no version of checkout that it leaves", several=f"checkout@{pin('a')[0]}", block="Stock is wrong")
        del self.board["targets"]["cluster"]["blocked"]
        self.change_board()
        self.refuses("block: .github/releaseship.json names no file for blocked versions", app="checkout", block="Stock is wrong")

    def test_an_entry_in_another_form_is_never_guessed(self):
        for entry in (f"images: [{{name: ghcr.io/harbor-shop/checkout, newTag: {pin('b')[0]}}}]", f"images:\n- name: ghcr.io/harbor-shop/checkout\n  newTag: {pin('b')[0]}", "images:\n- name: ghcr.io/harbor-shop/checkout\n  newTag: latest\n  digest: none",
                      self.kustomization("checkout", pin("a")) + self.kustomization("checkout", pin("b")).split("images:\n")[1].rstrip()):
            self.put({self.file("checkout", "stage"): entry + "\n"})
            self.refuses("checkout: k8s/stage/checkout/kustomization.yaml has no entry for ghcr.io/harbor-shop/checkout with newTag and digest, each on its own line", app="checkout")

    def test_another_image_name_is_refused(self):
        self.put({self.file("checkout", "test"): self.kustomization("checkout", pin("b")) + "  newName: ghcr.io/elsewhere/checkout\n"})
        self.github.report(self.tip(), "argocd/test/checkout", "SUCCESS")
        self.refuses("checkout: sha-bbbbbbb has another image name than stage runs", app="checkout")

    def test_the_same_name_written_out_is_no_other_image(self):
        """`kustomize edit set image` adds it."""
        self.put({self.file("checkout", "test"): self.kustomization("checkout", pin("b")) + "  newName: ghcr.io/harbor-shop/checkout\n"})
        self.github.report(self.tip(), "argocd/test/checkout", "SUCCESS")
        self.assertEqual(self.plan(app="checkout")[0]["to"], [*pin("b"), ""])

    def test_the_same_tag_with_another_digest_is_not_already_there(self):
        self.ships("checkout", "stage", pin("b"))
        self.ships("checkout", "test", (pin("b")[0], pin("c")[1]))
        self.refuses("checkout: sha-bbbbbbb on test is another image than sha-bbbbbbb on stage: the same tag, and another digest. Build a version of its own", app="checkout")

    def test_an_app_without_a_gate_needs_no_result(self):
        self.ships("checkout", "test", pin("b"), None)
        self.board["apps"][1]["gate"] = "none"
        self.change_board()
        self.assertEqual(self.plan(app="checkout")[0]["way"], "forward")

    def test_github_does_not_answer(self):
        self.ships("checkout", "test", pin("b"))
        self.github.down = 99
        self.refuses("GitHub did not answer, so nobody can tell whether this may go out. Start it again", app="checkout")

    def test_the_branch_the_file_and_the_workflow(self):
        self.refuses("start this workflow on the branch main, which stage follows", app="checkout", github_ref="refs/heads/mine")
        self.refuses(f"no target in .github/releaseship.json names other.yml of {INFRA}", app="checkout", github_workflow_ref=f"{INFRA}/.github/workflows/other.yml@refs/heads/main")
        self.refuses("nowhere.json is not there or is no board file", app="checkout", board="nowhere.json")

    def test_a_checkout_without_history_is_broken_and_not_refused(self):
        folder = os.path.join(self.root, "shallow")
        self.put({})
        run_git(self.root, "clone", "-q", "--depth", "1", f"file://{self.origin}", folder)
        self.assertEqual(self.plan(folder, app="checkout"), ['BROKEN: the checkout has no history. Give actions/checkout "fetch-depth: 0". Nothing was released.'])

    def test_a_dry_run_shows_the_list_and_releases_nothing(self):
        self.ships("checkout", "test", pin("b"))
        folder = self.checkout()
        done = self.call("plan", folder, app="checkout", dry_run="true")
        self.assertIn("checkout on stage: sha-aaaaaaa -> sha-bbbbbbb, goes out", done.stdout)
        self.assertIn("A trial: nothing is released.", done.stdout)
        self.plan(folder, app="checkout", dry_run="true")
        before = self.tip()
        self.assertEqual(self.release("checkout", folder, dry_run="true").errors, ["Refused: this is a trial, so nothing is released"])
        self.assertEqual(self.tip(), before)


class Release(Case):
    def setUp(self):
        super().setUp()
        self.ships("checkout", "test", pin("b"))
        self.github.argo = {f"argocd/{env}/{app}": "SUCCESS" for env in ENVS for app in self.apps}

    def test_only_the_file_of_this_app_on_this_environment_changes(self):
        before = self.tip()
        done = self.go()
        self.assertIn("checkout: sha-bbbbbbb runs on stage", done.stdout)
        self.assertEqual(self.runs("checkout", "stage"), pin("b"), "tag and digest move together")
        self.assertEqual(run_git(self.origin, "diff", "--name-only", before, "main"), self.file("checkout", "stage"))
        self.assertEqual(run_git(self.origin, "rev-list", "--count", f"{before}..main"), "1")
        message = run_git(self.origin, "log", "-1", "--format=%an%n%B", "main")
        self.assertEqual(message, f"github-actions[bot]\nRelease: checkout sha-bbbbbbb on stage\n\nReleased-by: ada\nRun: file://{self.root}/{INFRA}/actions/runs/7")

    def test_the_rest_of_the_file_stays_as_it_was(self):
        text = f"# Ours\nimages:\n  - name: ghcr.io/harbor-shop/sidecar\n    newTag: v1\n  - name: \"ghcr.io/harbor-shop/checkout\"\n    digest: {pin('a')[1]} # both together\n    newTag: '{pin('a')[0]}'\npatches:\n- path: x.yaml\n"
        self.github.report(self.put({self.file("checkout", "stage"): text}), "argocd/stage/checkout", "SUCCESS")
        self.go()
        after = run_git(self.origin, "show", f"main:{self.file('checkout', 'stage')}")
        self.assertEqual(after + "\n", text.replace(f"{pin('a')[1]} # both together", pin("b")[1]).replace(f"'{pin('a')[0]}'", pin("b")[0]))

    def test_argo_reports_a_failure(self):
        self.github.argo["argocd/stage/checkout"] = "FAILURE"
        self.go(expect="checkout FAILED: Argo CD reports a failure for sha-bbbbbbb on stage. Git asks for it, and the version before may still run: go back, or fix it and release again")

    def test_no_answer_from_argo_is_unknown(self):
        self.github.argo = {}
        self.go(expect="checkout is UNKNOWN: Argo CD reported nothing about sha-bbbbbbb on stage in 0.02 minutes. Look there")

    def test_a_sync_that_hangs_says_what_to_do(self):
        self.github.argo["argocd/stage/checkout"] = "PENDING"
        self.go(expect="checkout is UNKNOWN: Argo CD still syncs sha-bbbbbbb on stage after 0.02 minutes. It does one sync of an app at a time: wait, or press Terminate there")

    def test_github_is_away_for_a_moment_while_it_waits(self):
        folder = self.checkout()
        self.plan(folder, app="checkout")
        self.github.argo = {}
        run = subprocess.Popen([sys.executable, SCRIPT, "release"], cwd=folder, env=self.env(folder, release_app="checkout", list=self.list, result_minutes="0.5"), stdout=subprocess.PIPE, text=True)
        self.until(lambda: self.runs("checkout", "stage") == pin("b"))
        self.github.down = 3
        self.until(lambda: self.github.down == 0)
        self.github.argo["argocd/stage/checkout"] = "SUCCESS"
        out, _ = run.communicate(timeout=30)
        self.assertEqual(run.returncode, 0, out)
        self.assertIn("GitHub did not answer, trying again", out)

    def until(self, true):
        for _ in range(400):
            if true():
                return
            threading.Event().wait(0.02)
        self.fail("it never came")

    def test_a_result_on_a_later_commit_counts_while_the_version_stays(self):
        self.github.argo = {}
        self.after_push(lambda: self.github.report(self.put({"README.md": "x"}), "argocd/stage/checkout", "SUCCESS"))

    def test_another_version_before_the_result_is_unknown(self):
        self.github.argo = {}
        self.after_push(lambda: self.ships("checkout", "stage", pin("c")), "checkout is UNKNOWN: another version was written for stage before Argo CD reported sha-bbbbbbb")

    def after_push(self, then, expect=None):
        folder = self.checkout()
        self.plan(folder, app="checkout")
        run = subprocess.Popen([sys.executable, SCRIPT, "release"], cwd=folder, env=self.env(folder, release_app="checkout", list=self.list, result_minutes="0.3"), stdout=subprocess.PIPE, text=True)
        self.until(lambda: self.runs("checkout", "stage") == pin("b"))
        then()
        out, _ = run.communicate(timeout=30)
        self.assertEqual([line[9:] for line in out.splitlines() if line.startswith("::error::")], [expect] if expect else [], out)

    def race(self, folder, files):
        """Somebody pushes right before our push arrives, once."""
        run_git(self.ada, "fetch", "-q", "origin")
        run_git(self.ada, "reset", "-q", "--hard", "origin/main")
        for path, text in files.items():
            os.makedirs(os.path.dirname(os.path.join(self.ada, path)) or ".", exist_ok=True)
            with open(os.path.join(self.ada, path), "w", encoding="utf-8") as file:
                file.write(text)
        run_git(self.ada, "add", "-A")
        run_git(self.ada, "commit", "-q", "-m", "faster")
        hook = os.path.join(folder, ".git", "hooks", "pre-push")
        os.makedirs(os.path.dirname(hook), exist_ok=True)
        with open(hook, "w", encoding="utf-8") as file:
            file.write(f"#!/bin/sh\n[ -e '{folder}/.git/raced' ] && exit 0\ntouch '{folder}/.git/raced'\nunset GIT_DIR\ngit -C '{self.ada}' push -q origin HEAD:main\n")
        os.chmod(hook, 0o755)

    def test_main_moves_during_the_push(self):
        folder = self.checkout()
        self.race(folder, {"README.md": "x"})
        self.go(folder=folder)
        self.assertEqual(self.runs("checkout", "stage"), pin("b"))
        self.assertEqual(run_git(self.origin, "show", "main:README.md"), "x", "nothing of somebody else is lost")

    def test_the_app_changes_during_the_push(self):
        folder = self.checkout()
        self.race(folder, {self.file("checkout", "stage"): self.kustomization("checkout", pin("c"))})
        self.go(folder=folder, expect="Refused: checkout changed on stage since this run started: it runs sha-ccccccc. Look again")
        self.assertEqual(self.runs("checkout", "stage"), pin("c"))

    def test_the_version_is_blocked_during_the_push(self):
        folder = self.checkout()
        self.race(folder, {"k8s/blocked.yaml": "blocked:\n- app: checkout\n  version: bbbbbbb\n  reason: Stock is wrong\n"})
        self.go(folder=folder, expect="Refused: checkout: sha-bbbbbbb is blocked: Stock is wrong")
        self.assertEqual(self.runs("checkout", "stage"), pin("a"))

    def test_it_went_out_and_was_taken_back_since_the_click(self):
        """Such as a job that waited for an approval, or "Re-run failed jobs" after a rollback."""
        folder = self.checkout()
        self.plan(folder, app="checkout")
        self.ships("checkout", "stage", pin("b"), "FAILURE")
        self.ships("checkout", "stage", pin("a"))
        before = self.tip()
        self.assertEqual(self.release("checkout", folder).errors, ["Refused: checkout changed on stage since this run started, and went back. Look again"])
        self.assertEqual(self.tip(), before)

    def test_a_rollback_during_the_push_of_a_second_try(self):
        folder = self.checkout()
        self.plan(folder, app="checkout")
        self.ships("checkout", "stage", pin("b"), "FAILURE")
        self.race(folder, {self.file("checkout", "stage"): self.kustomization("checkout", pin("a"))})
        self.assertEqual(self.release("checkout", folder).errors, ["Refused: checkout changed on stage since this run started, and went back. Look again"])
        self.assertEqual(self.runs("checkout", "stage"), pin("a"))

    def test_it_stops_being_healthy_before_its_turn(self):
        folder = self.checkout()
        self.plan(folder, app="checkout")
        self.github.report(self.put({"x": "x"}), "argocd/test/checkout", "FAILURE")
        self.assertEqual(self.release("checkout", folder).errors, ["Refused: checkout: sha-bbbbbbb is not healthy on test"])
        self.assertEqual(self.runs("checkout", "stage"), pin("a"))

    def test_github_does_not_take_the_commit(self):
        hook = os.path.join(self.origin, "hooks", "pre-receive")
        os.makedirs(os.path.dirname(hook), exist_ok=True)
        folder = self.checkout()
        self.plan(folder, app="checkout")
        with open(hook, "w", encoding="utf-8") as file:
            file.write("#!/bin/sh\necho 'protected branch' >&2\nexit 1\n")
        os.chmod(hook, 0o755)
        self.assertEqual(self.release("checkout", folder).errors, ["Refused: checkout: GitHub did not take the commit. The identity that writes may not push to main"])

    def test_two_starts_at_once(self):
        self.ships("catalog", "test", pin("b"))
        self.ships("checkout", "test", pin("c"))
        folders, lists = [self.checkout() for _ in range(3)], []
        for folder, wanted in zip(folders, (f"checkout@{pin('b')[0]}", f"checkout@{pin('c')[0]}", f"catalog@{pin('b')[0]}")):
            self.plan(folder, several=wanted)
            lists.append((folder, wanted.split("@")[0], self.list))
        runs = [subprocess.Popen([sys.executable, SCRIPT, "release"], cwd=f, env=self.env(f, release_app=app, list=given, result_minutes="0.3"), stdout=subprocess.PIPE, text=True) for f, app, given in lists]
        out = [run.communicate(timeout=60)[0] for run in runs]
        self.assertEqual(runs[2].returncode, 0, out[2])
        self.assertEqual(sorted(run.returncode for run in runs[:2]), [0, 1], out)
        lost = next(o for run, o in zip(runs, out) if run.returncode)
        self.assertRegex(lost, r"::error::Refused: checkout changed on stage since this run started")
        self.assertEqual(run_git(self.origin, "log", "--format=%s", "main").count("Release: checkout"), 1)
        self.assertEqual(self.runs("catalog", "stage"), pin("b"))

    def test_the_same_version_after_a_failure_gets_a_new_commit(self):
        failed = self.ships("checkout", "stage", pin("b"), "FAILURE")
        self.go()
        self.assertNotEqual(self.tip(), failed)
        self.assertEqual(self.runs("checkout", "stage"), pin("b"))
        self.assertIn("# Asked again: ", run_git(self.origin, "show", f"main:{self.file('checkout', 'stage')}"))
        self.assertTrue(run_git(self.origin, "log", "-1", "--format=%s", "main").startswith("Deploy again: checkout sha-bbbbbbb"))

    def test_the_same_version_that_runs_writes_nothing_and_looks_up_its_result(self):
        self.ships("checkout", "stage", pin("b"))
        before = self.tip()
        self.go()
        self.assertEqual(self.tip(), before)

    def test_a_job_that_is_run_again_finds_its_own_commit(self):
        folder = self.checkout()
        self.go(folder=folder)
        before = self.tip()
        self.assertEqual(self.release("checkout", folder, github_run_attempt="2").errors, [])
        self.assertEqual(self.tip(), before)

    def test_back_with_a_block(self):
        self.ships("checkout", "stage", pin("b"))
        for text, start in (("# Ours\nblocked: []\n", "# Ours\nblocked:\n"), ("blocked:\n  - app: catalog\n    version: \"1\"\n", "blocked:\n  - app: catalog\n")):
            with self.subTest(text):
                self.put({"k8s/blocked.yaml": text})
                self.ships("checkout", "stage", pin("b"))
                self.go(action="the previous version", block="Wrong \"stock\": 1 # 2")
                self.assertEqual(self.runs("checkout", "stage"), pin("a"))
                after = run_git(self.origin, "show", "main:k8s/blocked.yaml")
                self.assertTrue(after.startswith(start), after)
                self.refuses("checkout: sha-bbbbbbb is blocked: Wrong \"stock\": 1 # 2", app="checkout")

    def test_a_block_is_written_although_somebody_else_went_back_first(self):
        self.ships("checkout", "stage", pin("b"))
        folder = self.checkout()
        self.plan(folder, app="checkout", action="the previous version", block="Stock 👩‍💻")
        self.ships("checkout", "stage", pin("a"))
        self.assertEqual(self.release("checkout", folder, block="Stock 👩‍💻").errors, [])
        self.assertTrue(run_git(self.origin, "log", "-1", "--format=%s", "main").startswith("Block: checkout sha-bbbbbbb on stage"))
        self.refuses("checkout: sha-bbbbbbb is blocked: Stock 👩 💻", app="checkout")

    def test_a_tag_that_looks_like_a_number_stays_text(self):
        for tag in ("1234567", "12345e6", "1.10"):
            with self.subTest(tag):
                self.put({self.file("checkout", "test"): self.kustomization("checkout", (f'"{tag}"', pin("c")[1]))})
                self.github.report(self.tip(), "argocd/test/checkout", "SUCCESS")
                self.go()
                self.assertIn(f'newTag: "{tag}"\n', run_git(self.origin, "show", f"main:{self.file('checkout', 'stage')}"))

    def test_somebody_merges_with_a_pull_while_it_waits(self):
        """Then the first parent of the new commit is the work of that person, which does not have ours."""
        self.github.argo = {}
        old = self.tip()
        def merge():
            run_git(self.ada, "fetch", "-q", "origin")
            run_git(self.ada, "reset", "-q", "--hard", old)
            run_git(self.ada, "commit", "-q", "--allow-empty", "-m", "mine")
            run_git(self.ada, "merge", "-q", "origin/main", "-m", "pull")
            run_git(self.ada, "push", "-q", "origin", "HEAD:main")
            self.github.report(self.tip(), "argocd/stage/checkout", "SUCCESS")
        self.after_push(merge)

    def test_the_script_breaks(self):
        folder = self.checkout()
        self.plan(folder, app="checkout")
        self.list = "[]"
        self.assertEqual(self.release("checkout", folder).errors[0].split(":")[0], "BROKEN")
        self.assertTrue(self.call("nonsense", folder).errors[0].startswith("BROKEN: mode has to be plan or release"))


class Numbers(Case):
    def setUp(self):
        super().setUp()
        self.change_board(release={"workflow": "release.yml", "before": "stage"})
        self.version = self.real("b")
        self.commit = self.version[0][4:]
        self.ships("checkout", "test", self.version)
        self.github.argo = {f"argocd/{env}/checkout": "SUCCESS" for env in ENVS}

    def test_the_number_is_there(self):
        self.number("checkout-v1.5.0", "b")
        self.assertIn("is v1.5.0", self.go().stdout)

    def test_the_number_is_a_tag_with_a_message(self):
        self.number("checkout-v1.5.0", "b", message=True)
        self.assertIn("is v1.5.0", self.go().stdout)

    def test_the_tag_comes_while_it_waits(self):
        folder = self.checkout()
        self.plan(folder, app="checkout")
        run = subprocess.Popen([sys.executable, SCRIPT, "release"], cwd=folder, env=self.env(folder, release_app="checkout", list=self.list, number_minutes="0.5"), stdout=subprocess.PIPE, text=True)
        for _ in range(400):
            if len(self.github.asked) > 2:
                break
            threading.Event().wait(0.02)
        self.assertEqual(self.runs("checkout", "stage"), pin("a"), "nothing is written before the number is there")
        self.number("checkout-v1.5.0", "b")
        out, _ = run.communicate(timeout=30)
        self.assertEqual((run.returncode, self.runs("checkout", "stage")), (0, self.version), out)

    def refused(self, says, **inputs):
        before = self.tip()
        self.go(expect=f"Refused: checkout: {says}", **inputs)
        self.assertEqual(self.tip(), before)

    def test_the_tag_never_comes(self):
        self.refused(f"sha-{self.commit[:7]} got no number in 0.02 minutes, so nothing was deployed")

    def test_a_tag_on_another_commit_or_of_another_form(self):
        self.real("c")
        self.number("checkout-v1.5.0", "c")
        for name in ("checkout-v1.5", "checkout-v1.05.0", "checkout-v1.5.1-rc1", "old-checkout-v1.5.0", "catalog-v1.5.0"):
            self.number(name, "b")
        self.refused(f"sha-{self.commit[:7]} got no number in 0.02 minutes, so nothing was deployed")

    def test_the_release_ends_without_a_tag(self):
        self.github.runs = [{"id": 5, "display_title": f"Release checkout@{self.commit}", "status": "completed"}, {"id": 6, "display_title": "Release catalog@x", "status": "queued"}]
        self.refused(f"the release of sha-{self.commit[:7]} ended without a number, so nothing was deployed. Look at it in {SHOP}, and release it again", number_minutes="1")

    def test_the_release_of_the_same_code_in_another_place_still_runs(self):
        self.board["apps"][0]["tagPrefix"] = "checkout-v"
        self.change_board()
        self.github.runs = [{"id": 5, "display_title": f"Release checkout@{self.commit}", "status": "in_progress"}, {"id": 6, "display_title": f"Release catalog@{self.commit}", "status": "completed"}]
        self.refused(f"sha-{self.commit[:7]} got no number in 0.02 minutes, so nothing was deployed")

    def test_the_release_that_failed_before_is_not_the_one_of_now(self):
        """The board starts both at the same moment, and GitHub needs a while to list the new run."""
        self.github.runs = [{"id": 5, "display_title": f"Release checkout@{self.commit}", "status": "completed"}]
        folder = self.checkout()
        self.plan(folder, app="checkout")
        run = subprocess.Popen([sys.executable, SCRIPT, "release"], cwd=folder, env=self.env(folder, release_app="checkout", list=self.list, number_minutes="0.5", poll_seconds="0.4"), stdout=subprocess.PIPE, text=True)
        threading.Event().wait(0.6)
        self.github.runs = [{"id": 6, "display_title": f"Release checkout@{self.commit}", "status": "in_progress"}, *self.github.runs]
        threading.Event().wait(1.2)
        self.number("checkout-v1.5.0", "b")
        out, _ = run.communicate(timeout=30)
        self.assertEqual(run.returncode, 0, out)

    def test_the_tags_cannot_be_read(self):
        shutil.rmtree(self.shop)
        self.refused(f"the tags of {SHOP} cannot be read, so nothing was deployed")

    def test_no_number_is_needed(self):
        self.ships("checkout", "dev", self.real("e"))
        (item,) = self.plan(app="checkout", environment="test")
        self.assertEqual((item["way"], item["number"]), ("forward", False), "before the environment that needs one")
        self.ships("checkout", "stage", self.version)
        self.assertFalse(self.plan(app="checkout", action="the previous version")[0]["number"], "it ran there before")
        self.board["apps"][1]["release"] = None
        self.change_board()
        self.ships("checkout", "stage", pin("a"))
        self.ships("checkout", "test", self.real("d"))
        self.assertFalse(self.plan(app="checkout")[0]["number"], "an app without a release")

    def test_a_version_that_names_no_commit(self):
        self.ships("checkout", "test", ("v7", pin("7")[1]))
        self.refused("v7 names no commit, so it cannot have a number")


class TwoEnvironments(Case):
    def a_board(self, **more):
        return super().a_board(envs=["test", "prod"], environments=None, **more)

    def test_without_the_input_it_is_the_last_one(self):
        self.ships("checkout", "test", pin("b"))
        self.github.argo = {"argocd/prod/checkout": "SUCCESS"}
        self.go(environment="")
        self.assertEqual(self.runs("checkout", "prod"), pin("b"))
        self.refuses("environment: \"test\" is not one that this workflow releases to. It has to be one of prod", app="checkout", environment="test")


class OwnCheck(Case):
    def setUp(self):
        super().setUp()
        self.ships("checkout", "test", pin("b"))
        self.github.argo = {"argocd/stage/checkout": "SUCCESS"}

    def check(self, text, name="scripts/our-check"):
        self.put({name: "#!/bin/sh\n" + text})
        return {"app": "checkout", "own_check": "scripts/our-check"}

    def test_lets_out_and_gets_what_it_needs(self):
        seen = os.path.join(self.root, "seen")
        self.go(**{k: v for k, v in self.check(f"cat >> {seen}; echo >> {seen}\n").items() if k != "app"})
        with open(seen, encoding="utf-8") as file:
            asked = [json.loads(line) for line in file]
        name = lambda letter: {"version": pin(letter)[0], "image": f"ghcr.io/harbor-shop/checkout:{pin(letter)[0]}@{pin(letter)[1]}"}
        self.assertEqual(asked, [{"app": "checkout", "environment": "stage", "now": name("a"), "to": name("b"), "back": False, "trial": False}] * 2, "in the plan, and before the write")

    def test_refuses_with_two_reasons(self):
        self.refuses("first the step in the database", "it is Friday", **self.check("echo 'Refused: first the step in the database'\necho 'just words'\necho 'Refused: it is Friday'\nexit 1\n"))

    def test_ends_in_another_way(self):
        for text, says in (("exit 3", "ended with 3 for checkout"), ("exit 1", "ended with 1 for checkout and no reason"), ("echo 'Refused: x'\nexit 2", "ended with 2 for checkout")):
            self.assertEqual(self.plan(**self.check(text + "\n")), [f"BROKEN: the own check {says}. Nothing was released."])

    def test_never_answers(self):
        self.assertEqual(self.plan(**self.check("sleep 60 &\nwait\n"), own_check_seconds="0.3"), ["BROKEN: the own check gave no answer for checkout in 0.3 seconds. Nothing was released."])

    def test_is_named_and_not_there(self):
        self.refuses("the own check scripts/our-check is not there, or is no program", app="checkout", own_check="scripts/our-check")
        self.assertTrue(os.access("/bin/sh", os.X_OK))
        self.refuses("the own check /bin/sh is not there, or is no program", app="checkout", own_check="/bin/sh")

    def test_main_moves_before_the_push_and_nothing_is_lost(self):
        """The own check of the job runs between the fetch and the push."""
        count = os.path.join(self.root, "count")
        inputs = self.check(f"echo >> {count}\n[ $(wc -l < {count}) = 2 ] || exit 0\ncd {self.ada} && git commit -q --allow-empty -m faster && git push -q origin HEAD:main\n")
        for name, value in (("user.name", "Ada"), ("user.email", "ada@example.com")):
            run_git(self.ada, "config", name, value)
        self.go(**{k: v for k, v in inputs.items() if k != "app"})
        self.assertEqual(run_git(self.origin, "log", "-2", "--format=%s", "main"), "Release: checkout sha-bbbbbbb on stage\nfaster")

    def test_lets_out_in_the_plan_and_refuses_before_the_write(self):
        once = os.path.join(self.root, "once")
        inputs = self.check(f"[ -e {once} ] && echo 'Refused: too late' && exit 1\ntouch {once}\n")
        before = self.tip()
        self.go(expect="Refused: too late", **{k: v for k, v in inputs.items() if k != "app"})
        self.assertEqual(self.tip(), before)

    def test_finds_no_token(self):
        found = os.path.join(self.root, "found")
        self.plan(**self.check(f"env > {found}; git config --list >> {found}; cat .git/config >> {found}\n"))
        with open(found, encoding="utf-8") as file:
            text = file.read()
        self.assertIn("PATH=", text)
        self.assertNotIn("token", text.lower())


if __name__ == "__main__":
    unittest.main()
