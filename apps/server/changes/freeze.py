"""ADR 0058. One short-lived, read-only capture. No user Git commands write objects.

One frozen checkout can be reduced against several baselines (slice 3): HEAD and
the index for Uncommitted, a private start boundary for This thread and Last
turn, a merge base for Branch. Every comparison shares the same captured files,
so one capture never mixes two moments. A baseline that fails stays its own error.

Use directory-relative opens (not available in node:fs) and a sparse in-memory
index of the union of dirty paths. Unchanged paths cancel in all three trees.
Write loose objects ourselves so admission precedes *every* temporary write.
"""
import hashlib
from contextlib import contextmanager, ExitStack
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import zlib
from threading import Thread
from concurrent.futures import ThreadPoolExecutor

MIB = 1024 ** 2
ROOT = Path.cwd()
STORE = Path(sys.argv[1])
ENV = dict(PATH=os.environ["PATH"], LC_ALL="C", GIT_OPTIONAL_LOCKS="0",
           GIT_NO_LAZY_FETCH="1", GIT_NO_REPLACE_OBJECTS="1", GIT_TERMINAL_PROMPT="0",
           GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL="/dev/null")
POLICY = "uncommitted-myers-50-v1"
LIMIT = "Changes exceed the private review limit."
UNSAFE = "Excluded or unsupported file, index or Git configuration."
CEILING = 40*MIB          # Uncommitted alone. Comparisons below may use EXTENDED.
EXTENDED = 64*MIB
PROTECTED = re.compile(r"(^|/)(\.env[^/]*|\.git|\.hub|private|\.ssh|\.aws|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials[^/]*|secrets?[^/]*|[^/]*\.(pem|key|p12|pfx))(/|$)", re.I)
used = 0
allocated = 0


class Unavailable(Exception):
    pass


def require(ok, message=UNSAFE):
    if not ok:
        raise Unavailable(message)


def digest(*items):
    return hashlib.sha256(json.dumps(items, sort_keys=True).encode()).hexdigest()


def git(*args, cwd=ROOT, data=None, limit=4*MIB, codes=(0,)):
    with subprocess.Popen(["git", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false",
                           *args], cwd=cwd, env=ENV, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL) as p:
        def feed():
            p.stdin.write(data or b"")
            p.stdin.close()
        if data:
            Thread(target=feed).start()
        else:
            p.stdin.close()
        out = p.stdout.read(limit + 1)
        if len(out) > limit:
            p.kill()
            raise Unavailable(LIMIT)
        require(p.wait() in codes)
        return out


def records(data):
    require(not data or data.endswith(b"\0"))
    return data.decode().split("\0")[:-1]


@contextmanager
def anchored(name, directory=False):
    # Anchor every component. Never follow a swapped parent or block on a FIFO.
    fd = os.open(".", os.O_RDONLY)
    try:
        parts = name.split("/")
        for i, part in enumerate(parts):
            require(part not in ("", ".", ".."))
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            if directory or i < len(parts)-1:
                flags |= os.O_DIRECTORY
            child = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = child
        yield fd
    finally:
        os.close(fd)


def regular(name, maximum):
    with anchored(name) as fd:
        s = os.fstat(fd)
        require(stat.S_ISREG(s.st_mode))
        require(s.st_size <= maximum, LIMIT)
        with os.fdopen(fd, "rb", closefd=False) as stream:
            raw = stream.read(s.st_size+1)
        require(len(raw) == s.st_size)
        return raw, (s.st_dev, s.st_ino, s.st_ctime_ns, s.st_mode)


def identity(anybranch=False):
    top, directory, common, head, branch = git(
        "rev-parse", "--path-format=absolute", "--show-toplevel", "--absolute-git-dir",
        "--git-common-dir", "HEAD", "--abbrev-ref", "HEAD").decode().splitlines()
    require(Path(top) == ROOT and re.fullmatch("[0-9a-f]{40}", head))
    def stamp(p):
        s = os.lstat(p)
        require(not stat.S_ISLNK(s.st_mode))
        return [str(s.st_dev), str(s.st_ino), getattr(s, "st_birthtime", 0)]
    workspace, expected = sys.argv[2:4]
    if expected:
        # A history capture follows the checkout through branch renames. Only an
        # exact live review is also bound to the recorded branch name.
        require((anybranch or branch == expected) and directory != common)
        require((Path(directory)/"gitdir").read_text().rstrip("\n") == str(ROOT/".git"))
        require(Path(workspace).resolve() != ROOT and str(ROOT) == sys.argv[4])
        require(git("rev-parse", "--path-format=absolute", "--git-common-dir",
                    cwd=workspace).decode().rstrip("\n") == common)
    else:
        require(Path(workspace).resolve() == ROOT)
    nodes = [stamp(p) for p in [top, directory, ROOT/".git", common]]
    return dict(checkout=digest(top, directory, common, nodes), nodes=nodes,
                common=common, branch=branch, head=head, directory=directory)


def inventory():
    raw = git("ls-files", "-v", "-z", "--stage", "--others", "--exclude-standard")
    tracked = []
    fingerprint = hashlib.sha256(raw)
    # Reuse a previously verified dirty path set only if the entire index,
    # eligible path set and every other file's identity and metadata agree.
    # Always re-read the bytes of the candidate paths, including canceled edits.
    stats = {}
    # Git groups paths by directory. Hold a bounded prefix of open parents
    # for this pass only, so the metadata scan also never follows a symlink.
    with ExitStack() as stack:
        dirs = {}
        for entry in records(raw):
            if entry.startswith("? "):
                continue
            require(re.match(r"H (100644|100755|120000) [a-f0-9]+ 0\t", entry))
            tracked.append(entry)
            name = entry.split("\t", 1)[1]
            try:
                parent, _, leaf = name.rpartition("/")
                if parent and parent not in dirs:
                    if len(dirs) >= 64:
                        stack.close()
                        dirs.clear()
                    dirs[parent] = stack.enter_context(anchored(parent, directory=True))
                info = os.stat(leaf, dir_fd=dirs.get(parent), follow_symlinks=False)
                stats[name] = (info.st_dev, info.st_ino, info.st_mode, info.st_size,
                               info.st_mtime_ns, info.st_ctime_ns)
            except FileNotFoundError:
                stats[name] = None
    return tracked, fingerprint.hexdigest(), stats


def version(hint=None, anybranch=False):
    with ThreadPoolExecutor(2) as pool:
        listing = pool.submit(inventory)
        info = identity(anybranch)
        index = Path(info["directory"])/"index"
        require(index.is_file() and not index.is_symlink() and index.stat().st_size <= 16*MIB)
        with index.open("rb") as stream:
            info["index"] = hashlib.sha256(stream.read(16*MIB+1)).hexdigest()
        flags, paths_hash, stats = listing.result()

    def manifest(candidates):
        excluded = {s[3:] for s in candidates}
        return digest(info, paths_hash, {k: v for k, v in stats.items() if k not in excluded})

    if hint and hint["manifest"] == manifest(hint["status"]):
        status = hint["status"]
    else:
        status = records(git("status", "--porcelain=v1", "--no-renames", "-z", "-uall",
                             "--ignore-submodules=none"))
    hint = dict(manifest=manifest(status), status=status)
    require(len(status) <= 2048, LIMIT)
    # Include the reverted path even if the reverse patch made it clean.
    names = sorted({s[3:] for s in status} | set(sys.argv[5:]))
    if names:
        for name in names:
            require(not PROTECTED.search(name))
        paths = ("\0".join(names)+"\0").encode()
        require(len(paths) <= 60000, LIMIT)
        require(not git("check-ignore", "--no-index", "-z", "--stdin", data=paths, codes=(0, 1)))
        attrs = records(git("check-attr", "-z", "--stdin", "filter", "working-tree-encoding", "ident", data=paths))
        require(all(v in ("unspecified", "unset") for v in attrs[2::3]))
    disk, stamps = {}, {}
    remaining = 32*MIB
    for name in names:
        try:
            data, meta = regular(name, min(10*MIB, remaining))
        except FileNotFoundError:
            continue
        remaining -= len(data)
        mode = "100755" if meta[-1] & 0o100 else "100644"
        disk[name] = (mode, data)
        stamps[name] = (meta, hashlib.sha256(data).hexdigest())
    info["stamp"] = digest(info, status, stamps)
    if sys.argv[5:]:
        info["postImage"] = stamps.get(sys.argv[5], [None, None])[1]
    return info, names, disk, flags, status, hint


def admit(size):
    # Allocated blocks are what retention pays for. The ceiling stays in bytes.
    global used, allocated
    used += size
    allocated += (size + 4095) // 4096 * 4096
    require(used <= CEILING, LIMIT)


def write(name, data):
    if name.exists():
        return
    admit(len(data))
    name.parent.mkdir(exist_ok=True)
    name.write_bytes(data)


def obj(kind, raw):
    data = ("%s %d\0" % (kind, len(raw))).encode() + raw
    oid = hashlib.sha1(data).hexdigest()
    write(STORE/"objects"/oid[:2]/oid[2:], zlib.compress(data, 1))
    return oid


def tree(entries):
    dirs = {}
    for name, value in entries.items():
        d = dirs
        *parents, leaf = name.split("/")
        for part in parents:
            d = d.setdefault(part, {})
        d[leaf] = value

    def build(d):
        lines = {}
        for name, item in d.items():
            folder = isinstance(item, dict)
            mode, oid = ("40000", build(item)) if folder else item
            lines[(name + ("/" if folder else "")).encode()] = (
                (mode+" "+name+"\0").encode() + bytes.fromhex(oid))
        return obj("tree", b"".join(lines[k] for k in sorted(lines)))
    return build(dirs)


def freeze(info, names, disk, flags):
    (STORE/"objects").mkdir()
    (STORE/"refs").mkdir()
    write(STORE/"HEAD", b"ref: refs/heads/review\n")
    wanted = set(names)
    base, index, sizes = {}, {}, {}
    committed = records(git("ls-tree", "-rz", info["head"]))
    for dst, lines in [(base, committed), (index, flags)]:
        for line in lines:
            meta, name = line.split("\t", 1)
            if name not in wanted:
                continue
            fields = meta.split()
            mode, oid = fields[0 if dst is base else 1], fields[2]
            require(mode in ("100644", "100755") and re.fullmatch("[a-f0-9]{40}", oid))
            dst[name] = (mode, oid)
            sizes[oid] = 0
    sizes.update(fetch(list(sizes), 32*MIB - sum(len(data) for _, data in disk.values())))
    target = {}
    for name, (mode, data) in disk.items():
        oid = obj("blob", data)
        sizes[oid] = len(data)
        target[name] = (mode, oid)
    return tree(base), tree(index), tree(target), sizes, listing(committed), target


def listing(lines):
    out = {}
    for line in lines:
        meta, name = line.split("\t", 1)
        mode, _, oid = meta.split()
        out[name] = (mode, oid)
    return out


def fetch(ids, remaining):
    """Copy blobs out of the user's object database, verifying each object id."""
    sizes = {}
    # A batch per 128 keeps stdin below pipe capacity, even for many additions.
    for start in range(0, len(ids), 128):
        batch = ids[start:start+128]
        out = git("cat-file", "--batch", data=("\n".join(batch)+"\n").encode(), limit=remaining+8192)
        pos = 0
        for expected in batch:
            end = out.index(b"\n", pos)
            oid, kind, size = out[pos:end].decode().split()
            size = int(size)
            require(oid == expected and kind == "blob")
            require(size <= min(10*MIB, remaining), LIMIT)
            remaining -= size
            require(obj("blob", out[end+1:end+1+size]) == oid)
            sizes[oid] = size
            pos = end+size+2
    return sizes


def held(oid, sources):
    """The same blob in an earlier private capture, linked rather than copied."""
    for folder in [STORE, *sources]:
        path = Path(folder)/"objects"/oid[:2]/oid[2:]
        try:
            with path.open("rb") as stream:
                head = zlib.decompressobj().decompress(stream.read(128), 64)
            size = int(re.match(rb"blob (\d+)\0", head).group(1))
        except (OSError, zlib.error, AttributeError):
            continue
        if folder != STORE:
            dest = STORE/"objects"/oid[:2]/oid[2:]
            admit(path.stat().st_size)
            dest.parent.mkdir(exist_ok=True)
            os.link(path, dest)
        return size
    return None


def manifest(data):
    raw = "".join("%s %s\t%s\0" % (*data[k], k) for k in sorted(data)).encode()
    write(STORE/"manifest", zlib.compress(raw, 1))
    return hashlib.sha256(raw).hexdigest()


def baseline(saved):
    try:
        with (Path(saved["dir"])/"manifest").open("rb") as stream:
            raw = zlib.decompressobj().decompress(stream.read(16*MIB), 32*MIB)
        require(hashlib.sha256(raw).hexdigest() == saved["manifest"])
    except (OSError, zlib.error, Unavailable):
        raise Unavailable("The saved start is no longer readable.")
    out = {}
    for line in records(raw):
        meta, name = line.split("\t", 1)
        out[name] = tuple(meta.split())
    return out


def moved(saved, info):
    """Did HEAD leave the line of commits this checkout itself made since the start?

    Plain commits, amendments and reverts extend trust. Everything else that moves
    HEAD to an unseen commit (merge, pull, rebase, reset, checkout, a truncated or
    missing reflog) may bring in someone else's work, so it counts as movement.
    """
    known, head = set(saved["known"]), info["head"]
    if head in known:
        return False
    try:
        with (Path(info["directory"])/"logs/HEAD").open("rb") as stream:
            size = os.fstat(stream.fileno()).st_size
            if size < saved["log"] or size - saved["log"] > 4*MIB:
                return True
            stream.seek(saved["log"])
            lines = stream.read().splitlines()
    except OSError:
        return True
    last = None
    for line in lines:
        m = re.match(rb"([0-9a-f]{40}) ([0-9a-f]{40}) [^\t]*(?:\t(.*))?$", line)
        if not m:
            return True
        old, last = m.group(1).decode(), m.group(2).decode()
        if old in known and (old == last or re.match(rb"(commit( \((amend|initial)\))?|revert): ", m.group(3) or b"")):
            known.add(last)
    return last != head or head not in known


def prepare(old, new, sources, sizes):
    """Copy both sides of one comparison. Paths Git would hide stay without content."""
    names = sorted(n for n in old.keys() | new.keys() if old.get(n) != new.get(n))
    paths = ("\0".join(names)+"\0").encode()
    require(len(names) <= 2048 and len(paths) <= 256*1024, LIMIT)
    hidden = {n for n in names if PROTECTED.search(n)}
    if names:
        hidden |= set(records(git("check-ignore", "--no-index", "-z", "--stdin", data=paths, codes=(0, 1))))
    sides = [{n: m[n] for n in names if n in m and n not in hidden} for m in (old, new)]
    missing = []
    for mode, oid in [v for side in sides for v in side.values()]:
        require(mode in ("100644", "100755", "120000") and re.fullmatch("[a-f0-9]{40}", oid))
        if oid in sizes or oid in missing:
            continue
        size = held(oid, sources)
        if size is None:
            missing.append(oid)
        else:
            sizes[oid] = size
    if missing:
        # Admission before any copy: nothing is written for a comparison that will not fit.
        total = 0
        for line in git("cat-file", "--batch-check", data=("\n".join(missing)+"\n").encode()).decode().splitlines():
            fields = line.split()
            require(len(fields) == 3 and fields[1] == "blob", "Earlier file content is no longer available.")
            require(int(fields[2]) <= 10*MIB, LIMIT)
            total += int(fields[2])
        require(total <= 32*MIB and used + total <= CEILING, LIMIT)
        sizes.update(fetch(missing, 32*MIB))
    concealed = [dict(path=n, oldPath=None, status="A" if n not in old else "D" if n not in new else "M",
                      oldMode=old.get(n, ("000000",))[0], mode=new.get(n, ("000000",))[0], left="", right="",
                      size=0, additions=0, deletions=0, label="Protected", untracked=False) for n in sorted(hidden)]
    return tree(sides[0]), tree(sides[1]), concealed


def branch(target, info, current):
    oid = git("rev-parse", "--verify", "--quiet", "refs/heads/%s^{commit}" % target, codes=(0, 1)).decode().strip()
    require(oid, "The target branch %s no longer exists." % target)
    bases = git("merge-base", "--all", oid, info["head"], codes=(0, 1)).decode().split()
    require(len(bases) == 1, "This branch and %s have no single common start." % target)
    return dict(target=target, targetHead=oid, base=bases[0]), listing(records(git("ls-tree", "-rz", bases[0]))), current


def rows(side, a, b, sizes, status):
    if a == b:
        return []
    data = git("diff-tree", "-r", "--no-commit-id", "--no-color", "--no-ext-diff", "--no-textconv",
               "--diff-algorithm=myers", "--no-renames" if side in ("staged", "work") else "--find-renames=50%",
               "-l2048", "--no-abbrev", "--raw", "--numstat", "-z", a, b, "--", cwd=STORE)
    parts = iter(records(data))
    item = next(parts, None)
    result = []
    while item and item.startswith(":"):
        old, new, left, right, code = item[1:].split()
        origin = next(parts)
        name = next(parts) if code.startswith("R") else origin
        require(code[0] in "AMDRT")
        result.append(dict(path=name, oldPath=origin if origin != name else None, status="M" if code == "T" else code[0],
                           oldMode=old, mode=new, left=left, right=right, side=side,
                           size=max(sizes.get(left, 0), sizes.get(right, 0)),
                           bodyKey=digest(POLICY, side, origin, name, old, new, left, right)))
        item = next(parts, None)
    new_files = {s[3:] for s in status if s.startswith("?? ")}
    for row in result:
        plus, minus, name = item.split("\t", 2)
        origin, dest = (name, name) if name else (next(parts), next(parts))
        require((origin, dest) == (row["oldPath"] or row["path"], row["path"]))
        binary = plus == minus == "-"
        adds, dels = (0, 0) if binary else (int(plus), int(minus))
        label = ("Binary" if binary else None if adds or dels else "Renamed" if row["oldPath"]
                 else "Mode only" if row["status"] == "M" else "Empty file")
        row.update(additions=adds, deletions=dels, label=label, untracked=dest in new_files,
                   staged=side == "staged", unstaged=side != "staged")
        item = next(parts, None)
    require(item is None and result)
    return sorted(result, key=lambda r: r["path"])


def capture():
    global CEILING
    # Import only the user's ignore path. Do not activate global drivers.
    config = subprocess.run(["git", "config", "--path", "--get", "core.excludesFile"],
                            env={"PATH": ENV["PATH"], "HOME": os.environ["HOME"]},
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    require(config.returncode in (0, 1))
    excludes = config.stdout.decode().rstrip("\n") or str(Path.home()/".config/git/ignore")
    ENV.update(GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="core.excludesFile", GIT_CONFIG_VALUE_0=excludes)
    require(not git("config", "--get-regexp", r"^(filter\.|core\.(sparsecheckout|splitindex|ignorestat)|extensions\.partialclone)", codes=(0, 1)))
    # The hint lives only in the server's previous lease. No client fields.
    job = json.loads(sys.stdin.buffer.read(2*MIB))
    hint, loose = job.get("hint"), bool(job.get("history"))
    info, names, disk, flags, status, hint = version(hint, loose)
    # After copying all live inputs the two sides are immutable. Revalidate
    # while Git reduces them, without overlapping any read of live blobs.
    a, b, c, sizes, committed, target = freeze(info, names, disk, flags)
    wanted = set(names)
    current = {k: v for k, v in committed.items() if k not in wanted}
    current.update(target)
    extra, scopes = {}, {}
    if loose:
        CEILING = EXTENDED
        try:
            extra["log"] = (Path(info["directory"])/"logs/HEAD").stat().st_size
        except OSError:
            extra["log"] = 0
    if job.get("boundary"):
        extra["manifest"] = manifest(current)
    # Every live input, including ignore rules, is read before validation starts.
    for side in ("thread", "turn", "branch"):
        saved = job.get(side)
        if not saved:
            continue
        scope = scopes[side] = {}
        try:
            if side == "branch":
                meta, old, new = branch(saved, info, committed)
                scope.update(meta)
            else:
                scope["moved"] = moved(saved, info)
                scope["replaced"] = saved["checkout"] != info["checkout"]
                old, new = baseline(saved), current
            sources = [x["dir"] for x in (saved, job.get("latest")) if isinstance(x, dict)]
            left, right, concealed = prepare(old, new, sources, sizes)
            scope.update(trees=[left, right], concealed=concealed)
        except Unavailable as error:
            scope["error"] = str(error)
    with ThreadPoolExecutor(1) as pool:
        validation = pool.submit(version, hint, loose)
        net = rows("net", a, c, sizes, status)
        staged = rows("staged", a, b, sizes, status)
        work = rows("work", b, c, sizes, status) if staged else []
        for side, scope in scopes.items():
            if "error" in scope:
                continue
            concealed = scope.pop("concealed")
            try:
                files = rows(side, *scope["trees"], sizes, status)
            except Unavailable as error:
                scope["error"] = str(error)
                continue
            for row in concealed:
                files.append(dict(row, side=side, bodyKey=digest(POLICY, side, "protected", row["path"])))
            for row in files:
                row.update(staged=False, unstaged=False)
            scope.update(files=sorted(files, key=lambda r: r["path"]),
                         totalAdditions=sum(r["additions"] for r in files),
                         totalDeletions=sum(r["deletions"] for r in files))
        after = validation.result()
    staged_paths = {r["path"] for r in staged}
    work_paths = {r["path"] for r in work}
    for row in net:
        paths = {row["path"], row["oldPath"]}
        row.update(staged=bool(paths & staged_paths), unstaged=not staged or bool(paths & work_paths))
    require(after[0] == info and after[-1] == hint, "Checkout changed during capture. Retry.")
    return dict(**info, **extra, scopes=scopes, hint=hint, policy=POLICY, trees=[a, b, c], files=net, staged=staged, work=work,
                bytes=used, allocated=allocated, totalAdditions=sum(r["additions"] for r in net),
                totalDeletions=sum(r["deletions"] for r in net))


try:
    print(json.dumps(capture()))
except Unavailable as error:
    print(json.dumps(dict(error=str(error))))
except Exception:
    print(json.dumps(dict(error="Could not verify this checkout. Retry.")))
