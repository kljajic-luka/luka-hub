"""Disposable Mac benchmark for ADR 0058. Run from a built checkout. No input paths."""
import hashlib
import json
import math
import multiprocessing
import os
from pathlib import Path
import resource
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[3]
MIB = 1024 * 1024
RUNS = 30
FLAGS = ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--diff-algorithm=myers",
         "--find-renames=50%", "--no-relative", "--ignore-submodules=dirty", "--no-abbrev"]
ENV = dict(PATH=os.environ["PATH"], LC_ALL="C", GIT_CONFIG_GLOBAL="/dev/null", GIT_CONFIG_NOSYSTEM="1",
           GIT_OPTIONAL_LOCKS="0", GIT_LITERAL_PATHSPECS="1", GIT_AUTHOR_NAME="QA", GIT_COMMITTER_NAME="QA",
           GIT_AUTHOR_EMAIL="qa@example.invalid", GIT_COMMITTER_EMAIL="qa@example.invalid")


def git(cwd, *args, env=ENV, data=None):
    return subprocess.check_output(["git", *args], cwd=cwd, env=env, input=data)


def hub(repo, script):
    return subprocess.check_output(["node", "--no-warnings", "--input-type=module", "-e", script, repo],
                                   cwd=ROOT, env=ENV, text=True).strip()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def content(i, revision, size):
    # Unique, incompressible-ish ASCII lines, deterministic across arms. 80 bytes per line.
    return b"".join(hashlib.shake_256(f"{i}/{revision}/{line}".encode()).hexdigest(40)[:79].encode() + b"\n"
                    for line in range(size // 80))


def seed(root):
    # Export only the approved tracked tree. No clone, local config, live state or history.
    repo = root / "repo"
    repo.mkdir()
    archive = git(ROOT, "archive", "HEAD", "--", ".", ":(exclude,glob)**/.env*",
                  ":(exclude,glob)**/private/**", env={**ENV, "GIT_LITERAL_PATHSPECS": "0"})
    subprocess.run(["tar", "-xf", "-", "-C", repo], input=archive, check=True)
    git(repo, "init", "-q", "-b", "main")
    fixtures = repo / "measure"
    fixtures.mkdir()
    for i in range(1000):
        (fixtures / str(i)).write_bytes(content(i, -1, 40960 if i < 25 else 1040))
    (fixtures / ".gitignore").write_text("ignored\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "test: seed")
    return Path(hub(repo, """
      import { ensureThreadWorktree } from './apps/server/dist/git.js';
      const w = await ensureThreadWorktree({repoPath:process.argv[1], threadId:'measure', threadTitle:'Changes QA'});
      console.log(w.worktreePath);
    """))


def handoff(cwd):
    return json.loads(hub(cwd, """
      import { captureGitHandoff, readHandoffHead } from './apps/server/dist/handoff/capture.js';
      const head = await readHandoffHead(process.argv[1]);
      const {truth,complete} = await captureGitHandoff(process.argv[1], head);
      console.log(JSON.stringify([head,complete,truth.files.length]));
    """))


def rows(raw):
    # --raw -z followed by --numstat -z. Reject a missing pair or a divergent path.
    parts = iter(raw.split(b"\0"))
    item = next(parts)
    changes = []
    while item.startswith(b":"):
        old, new, _, _, status = item[1:].decode().split()
        origin = next(parts).decode()
        target = next(parts).decode() if status.startswith("R") else origin
        changes.append([origin, target, status, old, new])
        item = next(parts)
    for row in changes:
        plus, minus, name = item.split(b"\t", 2)
        paths = [name, name] if name else [next(parts), next(parts)]
        assert row[:2] == [p.decode() for p in paths]
        row.extend([None, None] if plus == minus == b"-" else [int(plus), int(minus)])
        item = next(parts)
    assert not item and not list(parts)
    return changes


class Probe:
    def __init__(self, cwd, private, frozen):
        self.cwd, self.private, self.frozen = cwd, private, frozen
        self.index = Path(git(cwd, "rev-parse", "--path-format=absolute", "--git-path", "index").decode().strip())
        common = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir").decode().strip()
        self.user_objects = Path(common) / "objects"
        self.objects = private / "objects"
        self.objects.mkdir(parents=True, mode=0o700)
        self.tmp = private / "index"
        self.env = dict(ENV, GIT_OBJECT_DIRECTORY=str(self.objects),
                        GIT_ALTERNATE_OBJECT_DIRECTORIES=str(self.user_objects),
                        GIT_INDEX_FILE=str(self.tmp))
        self.calls = self.transfer = 0

    def run(self, *args, real=False, data=None):
        self.calls += 1
        out = git(self.cwd, *args, env=ENV if real else self.env, data=data)
        self.transfer += len(out) + len(data or b"")
        return out

    def version(self):
        head = self.run("rev-parse", "HEAD", real=True).decode().strip()
        index = digest(self.index.read_bytes())
        status = self.run("status", "--porcelain=v1", "--no-renames", "-z", "-uall", real=True)
        files = {}
        staged = []
        total = 0
        for line in status.split(b"\0")[:-1]:
            name = line[3:].decode()
            # Only synthetic fixtures may be read. Refuse unsafe or unexpected inputs.
            path = self.cwd / name
            if (not name.startswith("measure/") or ".." in path.parts or
                    any(p.startswith(".") or p == "private" or p.endswith((".pem", ".key"))
                        for p in Path(name).parts) or path.is_symlink() or path.parent.resolve() != path.parent):
                raise ValueError("excluded")
            if line[:1] not in (b" ", b"?"):
                staged.append(name)
            if not path.exists():
                # A staged addition deleted on disk is absent from HEAD too.
                # Keep the index notice, but git add on the scratch index
                # would fail because there is no matching path on either side.
                if line[:2] != b"AD":
                    files[name] = None
                continue
            info = path.stat()
            total += info.st_size
            if not path.is_file() or info.st_size > 10*MIB or total > 32*MIB:
                raise ValueError("limit")
            files[name] = [info.st_mode, info.st_size, info.st_ctime_ns, digest(path.read_bytes())]
        return head, index, files, staged

    def capture(self, base=None, interfere=None, boundary=False):
        for attempt in range(2):
            version = self.version()
            head, index, files, staged = version
            start = base or head
            self.run("read-tree", "--reset", head)
            frozen = self.frozen or boundary
            paths = [name for name, info in files.items() if frozen or info is not None]
            if paths:
                names = b"".join(n.encode() + b"\0" for n in paths)
                self.run("add", "-A" if frozen else "-N", "--pathspec-from-file=-", "--pathspec-file-nul", data=names)
            target = self.run("write-tree").decode().strip() if frozen else None
            sides = [start, target] if frozen else [start]
            result = rows(self.run(*FLAGS, "--raw", "--numstat", "-z", *sides, "--"))
            if interfere and attempt == 0:
                interfere()
            if self.version() != version:
                continue
            stamp = digest(json.dumps(version).encode())
            for row in result:
                info = files.get(row[1])
                row.insert(5, info[1] if info else None)
            summary = dict(base=start, head=head, target=target or stamp, index=index, staged=staged,
                           rows=result, totals=[len(result), sum(r[-2] or 0 for r in result), sum(r[-1] or 0 for r in result)])
            return sides, stamp, summary, attempt
        raise ValueError("unstable")

    def body(self, snapshot, row):
        sides, stamp, _, _ = snapshot

        def valid():
            return len(sides) == 2 or digest(json.dumps(self.version()).encode()) == stamp

        if not valid():
            return "stale"
        if (row[5] or 0) > MIB:
            return "oversized"
        patch = self.run(*FLAGS, *sides, "--", *dict.fromkeys(row[:2]))
        if not valid():
            return "stale"
        if len(patch) > MIB:
            return "oversized"
        if row[-1] is not None:
            lines = patch.split(b"\n")
            hunks = lines[next((i for i, line in enumerate(lines) if line.startswith(b"@@ ")), len(lines)):]
            assert [sum(line.startswith(sign) for line in hunks) for sign in (b"+", b"-")] == row[-2:]
        return digest(patch)

    def size(self):
        return sum(p.stat().st_size for p in self.private.rglob("*") if p.is_file())

    def collect(self, pins):
        # Only our fresh loose-object directory, only while quiescent.
        keep = set(self.run("rev-list", "--objects", "--no-object-names", *pins).decode().split()) if pins else set()
        self.tmp.unlink(missing_ok=True)
        for p in self.objects.glob("??/*"):
            if p.parent.name + p.name not in keep:
                p.unlink()


def cpu():
    return sum(sum(resource.getrusage(who)[:2]) for who in (resource.RUSAGE_SELF, resource.RUSAGE_CHILDREN)) * 1000


def quantiles(values):
    return [round(sorted(values)[math.ceil(q * len(values))-1], 2) for q in (.5, .95)]


def integrity(probe):
    return (digest(probe.index.read_bytes()), git(probe.cwd, "show-ref", "--head"),
            {p.relative_to(probe.user_objects) for p in probe.user_objects.rglob("*") if p.is_file()},
            probe.version())


def trial(args):
    cwd, folder, name, frozen, runs = args
    ENV["HOME"] = str(folder.parent)
    p = Probe(cwd, folder, frozen)
    work = cwd / "measure"
    new = name == "new"
    huge = name == "huge"
    race = name == "race"
    count = int(name) if name.isdigit() else 1000 if new else 1 if huge else 25
    paths = [work / ("nested" if new else "") / ("huge" if huge else str(i)) for i in range(count)]
    paths[0].parent.mkdir(exist_ok=True)
    sizes = [8*MIB if huge else 1040 if new or i >= 25 else 40960 for i in range(count)]
    for i, path in enumerate(paths):
        path.write_bytes(content(i, 0, sizes[i]))
    base = None
    if name == "dirty":
        (work / "prior").write_text("prior\n")
        base = p.capture(boundary=True)[2]["target"]
    before = integrity(p)
    samples, times, bodies, pins = [], [], [], []
    first = None
    for n in range(runs + 1):
        if not huge:
            paths[0].write_bytes(content(0, 2*n+1, sizes[0]))
        rewrite = content(0, 2*n+2, sizes[0]) if race else None
        p.calls = p.transfer = 0
        used = cpu()
        started = time.perf_counter()
        snapshot = p.capture(base, (lambda: paths[0].write_bytes(rewrite)) if race else None)
        _, _, summary, retries = snapshot
        wire = len(json.dumps(summary, separators=(",", ":")).encode())
        times.append((time.perf_counter() - started)*1000)
        samples.append([cpu()-used, p.calls, p.transfer, wire])
        assert retries == int(race)
        expected = 1 if base else count
        assert summary["totals"] == [expected, sum(sizes[:expected])//80, 0 if huge or new else sum(sizes[:expected])//80], (name, n, summary["totals"], len(p.version()[2]))
        assert {r[1] for r in summary["rows"]} == {str(path.relative_to(cwd)) for path in paths[:expected]}
        assert all(r[2] == ("A" if huge or new else "M") for r in summary["rows"])
        if frozen and n in (0, runs):
            pins.append(summary["target"])
        row = next(r for r in summary["rows"] if r[1] == str(paths[0].relative_to(cwd)))
        started = time.perf_counter()
        body = p.body(snapshot, row)
        bodies.append((time.perf_counter() - started)*1000)
        if race:
            # Check the bytes, not just counts: the injected edit has identical dimensions.
            if frozen:
                assert p.run("show", summary["target"] + ":" + row[1]) == rewrite
            else:
                assert digest(json.dumps(p.version()).encode()) == snapshot[1]
        assert (body == "oversized") if huge else (len(body) == 64)
        if n == 0:
            first = snapshot, row, body
            cold_bytes = p.size()
    if not huge:
        assert p.body(*first[:2]) == (first[2] if frozen else "stale")
    if base:
        pins.append(base)
    peak_bytes = p.size()
    assert peak_bytes < 64*MIB
    p.collect(pins)
    retained = p.size()
    if frozen and not huge:
        assert p.body(*first[:2]) == first[2]
    p.collect([])
    assert p.size() == 0
    after = integrity(p)
    assert before[:3] == after[:3]
    assert before[3][2].keys() == after[3][2].keys()
    for key, value in before[3][2].items():
        if key != str(paths[0].relative_to(cwd)):
            assert value == after[3][2][key]
    assert paths[0].read_bytes() == content(0, 0 if huge else 2*runs+1+int(race), sizes[0])
    rss = [round(resource.getrusage(k).ru_maxrss / (MIB if sys.platform == "darwin" else 1024), 1)
           for k in (resource.RUSAGE_SELF, resource.RUSAGE_CHILDREN)]
    return dict(case=name, arm="frozen" if frozen else "live", cold=round(times[0], 2), ms=quantiles(times[1:]),
                cpu=quantiles([s[0] for s in samples[1:]]), git=samples[-1][1], gitBytes=samples[-1][2],
                jsonBytes=samples[-1][3], rss=rss, body=None if huge else quantiles(bodies[1:]),
                storage=[cold_bytes, peak_bytes, retained, p.size()])


def main():
    if not __debug__:
        raise RuntimeError("Run with assertions enabled")
    runs = 2 if "--smoke" in sys.argv else RUNS
    with tempfile.TemporaryDirectory(prefix="changes-") as temp:
        root = Path(temp).resolve()
        ENV["HOME"] = str(root)
        cwd = seed(root)
        assert cwd.is_relative_to(root) and (cwd / ".git").is_file()
        print("tracked", len(git(cwd, "ls-files", "-z").split(b"\0"))-1, "warm", runs, flush=True)
        for i, name in enumerate(["1", "25", "250", "1000", "new", "huge", "dirty", "race"]):
            for frozen in [i % 2 == 0, i % 2 != 0]:
                git(cwd, "restore", "--", "measure")
                git(cwd, "clean", "-fdq", "--", "measure")
                folder = root / (name + str(frozen))
                # Fresh process per arm so peak RSS does not carry over from fixture setup.
                with multiprocessing.get_context("spawn").Pool(1) as pool:
                    result = pool.apply(trial, ((cwd, folder, name, frozen, runs),))
                print(json.dumps(result), flush=True)
                shutil.rmtree(folder)


if __name__ == "__main__":
    main()
