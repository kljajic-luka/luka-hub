"""ADR 0058. One short-lived, read-only capture. No user Git commands write objects.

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
used = 0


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


def identity():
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
        require(branch == expected and directory != common)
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


def version(hint=None):
    with ThreadPoolExecutor(2) as pool:
        listing = pool.submit(inventory)
        info = identity()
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
            require(not re.search(r"(^|/)(\.env[^/]*|\.git|\.hub|private|\.ssh|\.aws|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials[^/]*|secrets?[^/]*|[^/]*\.(pem|key|p12|pfx))(/|$)", name, re.I))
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


def write(name, data):
    global used
    if name.exists():
        return
    used += len(data)
    require(used <= 40*MIB, LIMIT)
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
    for dst, lines in [(base, records(git("ls-tree", "-rz", info["head"]))), (index, flags)]:
        for line in lines:
            meta, name = line.split("\t", 1)
            if name not in wanted:
                continue
            fields = meta.split()
            mode, oid = fields[0 if dst is base else 1], fields[2]
            require(mode in ("100644", "100755") and re.fullmatch("[a-f0-9]{40}", oid))
            dst[name] = (mode, oid)
            sizes[oid] = 0
    # A batch per 128 keeps stdin below pipe capacity, even for many additions.
    ids = list(sizes)
    remaining = 32*MIB - sum(len(data) for _, data in disk.values())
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
    target = {}
    for name, (mode, data) in disk.items():
        oid = obj("blob", data)
        sizes[oid] = len(data)
        target[name] = (mode, oid)
    return tree(base), tree(index), tree(target), sizes


def rows(side, a, b, sizes, status):
    if a == b:
        return []
    data = git("diff-tree", "-r", "--no-commit-id", "--no-color", "--no-ext-diff", "--no-textconv",
               "--diff-algorithm=myers", "--find-renames=50%" if side == "net" else "--no-renames",
               "-l2048", "--no-abbrev", "--raw", "--numstat", "-z", a, b, "--", cwd=STORE)
    parts = iter(records(data))
    item = next(parts, None)
    result = []
    while item and item.startswith(":"):
        old, new, left, right, code = item[1:].split()
        origin = next(parts)
        name = next(parts) if code.startswith("R") else origin
        require(code[0] in "AMDR")
        result.append(dict(path=name, oldPath=origin if origin != name else None, status=code[0],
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
    # Import only the user's ignore path. Do not activate global drivers.
    config = subprocess.run(["git", "config", "--path", "--get", "core.excludesFile"],
                            env={"PATH": ENV["PATH"], "HOME": os.environ["HOME"]},
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    require(config.returncode in (0, 1))
    excludes = config.stdout.decode().rstrip("\n") or str(Path.home()/".config/git/ignore")
    ENV.update(GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="core.excludesFile", GIT_CONFIG_VALUE_0=excludes)
    require(not git("config", "--get-regexp", r"^(filter\.|core\.(sparsecheckout|splitindex|ignorestat)|extensions\.partialclone)", codes=(0, 1)))
    # The hint lives only in the server's previous lease. No client fields.
    hint = json.loads(sys.stdin.buffer.read(1024*1024))
    info, names, disk, flags, status, hint = version(hint)
    # After copying all live inputs the two sides are immutable. Revalidate
    # while Git reduces them, without overlapping any read of live blobs.
    a, b, c, sizes = freeze(info, names, disk, flags)
    with ThreadPoolExecutor(1) as pool:
        validation = pool.submit(version, hint)
        net = rows("net", a, c, sizes, status)
        staged = rows("staged", a, b, sizes, status)
        work = rows("work", b, c, sizes, status) if staged else []
        after = validation.result()
    staged_paths = {r["path"] for r in staged}
    work_paths = {r["path"] for r in work}
    for row in net:
        paths = {row["path"], row["oldPath"]}
        row.update(staged=bool(paths & staged_paths), unstaged=not staged or bool(paths & work_paths))
    require(after[0] == info and after[-1] == hint, "Checkout changed during capture. Retry.")
    return dict(**info, hint=hint, policy=POLICY, trees=[a, b, c], files=net, staged=staged, work=work,
                bytes=used, totalAdditions=sum(r["additions"] for r in net),
                totalDeletions=sum(r["deletions"] for r in net))


try:
    print(json.dumps(capture()))
except Unavailable as error:
    print(json.dumps(dict(error=str(error))))
except Exception:
    print(json.dumps(dict(error="Could not verify this checkout. Retry.")))
