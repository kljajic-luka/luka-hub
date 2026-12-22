"""ADR 0058. One short-lived, read-only capture. No user Git commands write objects.

One frozen checkout can be reduced against several baselines (slice 3): HEAD and
the index for Uncommitted, a private start boundary for This thread and Last
turn, a merge base for Branch. Every comparison shares the same captured files,
so one capture never mixes two moments. A baseline that fails stays its own error.

A protected or too large file blocks only itself. It stays out of every tree and
gets a row from metadata alone: `version` gives it a state, `verdict` compares two.
The contents of a protected file are never opened here, on either side.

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
import unicodedata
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
refused = set()           # Blobs that did not fit one comparison of this capture fit none.


class Unavailable(Exception):
    pass


class Oversize(Unavailable):
    """Contents that do not fit. Nothing was written for them."""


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
            raise Oversize(LIMIT)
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


def facts(s):
    """What metadata says about one regular file, without opening it."""
    require(stat.S_ISREG(s.st_mode))
    return (s.st_dev, s.st_ino, s.st_mode, s.st_size, s.st_mtime_ns, s.st_ctime_ns)


def regular(name, maximum):
    """The bytes of one file, or None in their place when they do not fit."""
    with anchored(name) as fd:
        s = os.fstat(fd)
        meta = facts(s)
        if s.st_size > maximum:
            return None, meta
        with os.fdopen(fd, "rb", closefd=False) as stream:
            raw = stream.read(s.st_size+1)
        require(len(raw) == s.st_size)
        return raw, meta


def unread(name):
    """Metadata of a protected file. Only its folder is opened."""
    parent, _, leaf = name.rpartition("/")
    if not parent:
        return facts(os.stat(leaf, follow_symlinks=False))
    with anchored(parent, directory=True) as fd:
        return facts(os.stat(leaf, dir_fd=fd, follow_symlinks=False))


def identity(anybranch=False):
    top, directory, common, head, branch = git(
        "rev-parse", "--path-format=absolute", "--show-toplevel", "--absolute-git-dir",
        "--git-common-dir", "HEAD", "--abbrev-ref", "HEAD").decode().splitlines()
    require(Path(top) == ROOT and re.fullmatch("[0-9a-f]{40}", head))
    def stamp(p):
        s = os.lstat(p)
        require(not stat.S_ISLNK(s.st_mode))
        # Linux can reuse every inode immediately after worktree remove/add.
        # Only the linked .git pointer stays unchanged across normal edits and commits.
        # Pass nanoseconds as text so Node can compare them without rounding.
        fallback = str(s.st_ctime_ns) if stat.S_ISREG(s.st_mode) else 0
        return [str(s.st_dev), str(s.st_ino), getattr(s, "st_birthtime", fallback)]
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


def spelled(names):
    """Refuse a file whose name on disk differs from Git's only in upper and lower case.

    A Mac opens it under both names and Git does not see the rename, so what a check saw is not
    what a commit would hold.
    """
    wanted = {}
    for name in names:
        while name:
            parent, _, leaf = name.rpartition("/")
            if leaf in wanted.setdefault(parent, set()):
                break
            wanted[parent].add(leaf)
            name = parent
    for parent, leaves in wanted.items():
        if parent:
            with anchored(parent, directory=True) as fd:
                real = os.listdir(fd)
        else:
            real = os.listdir(".")
        have = {unicodedata.normalize("NFC", n) for n in real}
        folded = {n.casefold() for n in have}
        for leaf in sorted(leaves):
            name = unicodedata.normalize("NFC", leaf)
            # One that is simply gone was deleted a moment ago, which the validation sees.
            if name not in have and name.casefold() in folded:
                shown = "%s/%s" % (parent, leaf) if parent else leaf
                raise Unavailable("%s has another upper or lower case on disk than in Git. Rename it with git mv." % shown)


def version(hint=None, anybranch=False):
    with ThreadPoolExecutor(2) as pool:
        listing = pool.submit(inventory)
        info = identity(anybranch)
        index = Path(info["directory"])/"index"
        require(index.is_file() and not index.is_symlink() and index.stat().st_size <= 16*MIB)
        with index.open("rb") as stream:
            info["index"] = hashlib.sha256(stream.read(16*MIB+1)).hexdigest()
        flags, paths_hash, stats = listing.result()

    def manifest(candidates, blocked):
        # A blocked file's bytes are not read again, so its metadata has to agree as well.
        excluded = {s[3:] for s in candidates}.difference(blocked)
        return digest(info, paths_hash, {k: v for k, v in stats.items() if k not in excluded})

    reused = bool(hint) and hint["manifest"] == manifest(hint["status"], hint["blocked"])
    while True:
        status = hint["status"] if reused else records(git(
            "status", "--porcelain=v1", "--no-renames", "-z", "-uall", "--ignore-submodules=none"))
        require(len(status) <= 2048, LIMIT)
        # Include the reverted path even if the reverse patch made it clean.
        names = sorted({s[3:] for s in status} | set(sys.argv[5:]))
        check(names)
        disk, stamps, blocked = {}, {}, {}
        remaining = 32*MIB
        for name in names:
            data = None
            try:
                if PROTECTED.search(name):
                    blocked[name] = None
                    meta = blocked[name] = unread(name)
                else:
                    data, meta = regular(name, min(10*MIB, remaining))
            except FileNotFoundError:
                continue
            if data is None:
                blocked[name] = stamps[name] = meta
                continue
            remaining -= len(data)
            disk[name] = (meta, data)
            stamps[name] = (meta, hashlib.sha256(data).hexdigest())
        # Only Git can say what became of a file nobody reads here, so ask it again.
        if not reused or set(blocked) <= set(hint["blocked"]):
            break
        reused = False
    hint = dict(manifest=manifest(status, blocked), status=status, blocked=sorted(blocked))
    info["stamp"] = digest(info, status, stamps)
    if sys.argv[5:]:
        info["postImage"] = (stamps.get(sys.argv[5]) or [None, None])[1]
    return info, names, disk, flags, status, hint, blocked, stats


def check(names):
    if not names:
        return
    paths = ("\0".join(names)+"\0").encode()
    require(len(paths) <= 60000, LIMIT)
    attrs = records(git("check-attr", "-z", "--stdin", "filter", "working-tree-encoding", "ident", data=paths))
    require(all(v in ("unspecified", "unset") for v in attrs[2::3]))
    # A protected path is never read, so it does not matter whether Git would also ignore it.
    paths = "".join(n+"\0" for n in names if not PROTECTED.search(n)).encode()
    require(not paths or not git("check-ignore", "--no-index", "-z", "--stdin", data=paths, codes=(0, 1)))


def executable(meta):
    return "100755" if meta[2] & 0o100 else "100644"


# One path on one side is nothing, what Git recorded (mode, blob id), or an unread file:
# (mode, "?metadata!mode:blob"). The last part is the index entry Git says it differs from.
def unknown(meta, index=None):
    return (executable(meta), "?%s!%s" % (".".join(map(str, meta)), ":".join(index or ())))


def seen(state):
    """The metadata of an unread file, or None when Git knows the content."""
    return state[1][1:].split("!")[0].split(".") if state and state[1].startswith("?") else None


def verdict(old, new, meta=None):
    """Status and whether it is only a possibility. None when metadata proves nothing changed.

    `meta` is the file's metadata now. Git can have recorded a file since it was last seen
    without anyone touching it, so equal metadata still means equal content.
    """
    if old is None or new is None:
        return None if old == new else ("D" if new is None else "A", False)
    a, b = seen(old), seen(new)
    if not a and not b:
        return None if old == new else ("M", False)
    if a == (b or (meta and list(map(str, meta)))):
        return None
    differs = old[0] != new[0] or (a and b and a[3] != b[3]) or any(
        x and x_state[1].split("!")[1] == ":".join(y_state)
        for x, x_state, y_state in ((a, old, new), (b, new, old)))
    return "M", not differs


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


def named(kind, raw):
    data = ("%s %d\0" % (kind, len(raw))).encode() + raw
    return hashlib.sha1(data).hexdigest(), data


def obj(kind, raw):
    oid, data = named(kind, raw)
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


def freeze(info, names, disk, flags, status, blocked):
    (STORE/"objects").mkdir()
    (STORE/"refs").mkdir()
    write(STORE/"HEAD", b"ref: refs/heads/review\n")
    wanted = set(names)
    base, index = {}, {}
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
    labels = {n: "Protected" if PROTECTED.search(n) else "Too large" for n in blocked}
    work = unopened(blocked, index, status)
    saved = dict(work)

    def blobs(name):
        return dict.fromkeys(side[name][1] for side in (base, index) if name in side)

    ids = dict.fromkeys(oid for n in names if n not in labels for oid in blobs(n))
    try:
        sizes = fetch(list(ids), 32*MIB - sum(len(data) for _, data in disk.values()))
    except Oversize:
        # Rare, so only now pay for the sizes. In path order, every file that fits stays.
        known, room, ids = measure(list(ids)), 32*MIB, {}
        for name in [n for n in names if n not in labels]:
            extra = [oid for oid in blobs(name) if oid not in ids]
            cost = sum(known[oid] for oid in extra) + (len(disk[name][1]) if name in disk else 0)
            if cost <= room and all(known[oid] <= 10*MIB for oid in blobs(name)):
                room -= cost
                ids.update(dict.fromkeys(extra))
                continue
            labels[name] = "Too large"
            if name in disk:
                meta, data = disk.pop(name)
                work[name] = executable(meta), named("blob", data)[0]
                # Bytes only this capture has seen are not stored, so a later one cannot rely on them.
                saved[name] = (work[name] if work[name] in (base.get(name), index.get(name))
                               else unknown(meta, index.get(name)))
        sizes = fetch(list(ids), 32*MIB)
    target = {}
    for name, (meta, data) in disk.items():
        oid = obj("blob", data)
        sizes[oid] = len(data)
        target[name] = (executable(meta), oid)
    trees = [tree({k: v for k, v in side.items() if k not in labels}) for side in (base, index)]
    trees.append(tree(target))
    committed = listing(committed)
    current = {**{k: v for k, v in committed.items() if k not in wanted}, **target, **saved}
    return trees, (base, index, {**target, **work}), labels, sizes, committed, current


def unopened(blocked, index, status):
    """What Git's own status proves about each file that stays unread."""
    codes = {}
    for entry in status:
        codes.setdefault(entry[3:], []).append(entry[:2])
    out = {}
    for name, meta in blocked.items():
        if meta is None:
            continue
        found = codes.get(name, [])
        if "??" in found:
            out[name] = unknown(meta)
        elif name in index and all(code[1] == " " for code in found):
            out[name] = index[name]
        else:
            out[name] = unknown(meta, index.get(name))
    return out


def listing(lines):
    out = {}
    for line in lines:
        meta, name = line.split("\t", 1)
        mode, _, oid = meta.split()
        out[name] = (mode, oid)
    return out


def fetch(ids, remaining):
    """Copy blobs out of the user's object database, verifying each object id. All of them or none."""
    found = []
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
            if size > min(10*MIB, remaining):
                raise Oversize(LIMIT)
            remaining -= size
            found.append((oid, out[end+1:end+1+size]))
            pos = end+size+2
    for oid, raw in found:
        require(obj("blob", raw) == oid)
    return {oid: len(raw) for oid, raw in found}


def measure(ids):
    """Sizes of committed blobs. Their contents are not asked for."""
    sizes = {}
    if ids:
        for line in git("cat-file", "--batch-check", data=("\n".join(ids)+"\n").encode()).decode().splitlines():
            fields = line.split()
            require(len(fields) == 3 and fields[1] == "blob", "Earlier file content is no longer available.")
            sizes[fields[0]] = int(fields[2])
    return sizes


def held(oid, sources):
    """The same blob in an earlier private capture: where it is, its size and what a link costs."""
    for folder in [STORE, *sources]:
        path = Path(folder)/"objects"/oid[:2]/oid[2:]
        try:
            with path.open("rb") as stream:
                head = zlib.decompressobj().decompress(stream.read(128), 64)
            size = int(re.match(rb"blob (\d+)\0", head).group(1))
            return path, size, 0 if folder == STORE else path.stat().st_size
        except (OSError, zlib.error, AttributeError):
            continue
    return None


def link(oid, path, cost):
    dest = STORE/"objects"/oid[:2]/oid[2:]
    if path != dest:
        admit(cost)
        dest.parent.mkdir(exist_ok=True)
        os.link(path, dest)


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


def comparison_start(saved, info, original, committed):
    """Return the trusted starting files and any incoming base, or hold the original.

    A leading fast-forward of main imports work, without creating a local commit.
    Only subtract it from a clean start and an unbroken run of local edits. Never
    advance the stored start: the log must still prove this on every capture.
    """
    known, head = set(saved["known"]), info["head"]
    if head in known:
        return original, {}
    held = original, {"moved": True}
    try:
        with (Path(info["directory"])/"logs/HEAD").open("rb") as stream:
            size = os.fstat(stream.fileno()).st_size
            if size < saved["log"] or size - saved["log"] > 4*MIB:
                return held
            stream.seek(saved["log"])
            lines = stream.read().splitlines()
    except OSError:
        return held
    last = incoming = None
    start = saved["head"]
    tip = start
    for line in lines:
        m = re.match(rb"([0-9a-f]{40}) ([0-9a-f]{40}) [^\t]*(?:\t(.*))?$", line)
        if not m:
            return held
        old, last = m.group(1).decode(), m.group(2).decode()
        action = m.group(3) or b""
        if old == last or action.startswith(b"Branch: renamed "):
            continue
        if re.match(rb"(commit( \((amend|initial)\))?|revert): ", action):
            if old in known:
                known.add(last)
            tip = last if old == tip else None
        elif (old == tip == (incoming or start) and
              re.fullmatch(rb"(merge (origin/)?main|pull( --ff-only)? origin main): Fast-forward", action)):
            tip = incoming = last
        else:
            tip = None
    if last == head and head in known:
        return original, {}
    if not incoming or tip != head or last != head or saved["checkout"] != info["checkout"]:
        return held
    try:
        git("merge-base", "--is-ancestor", start, incoming)
        if original != listing(records(git("ls-tree", "-rz", start))):
            return held
        base = committed if incoming == head else listing(records(git("ls-tree", "-rz", incoming)))
        return base, {"base": incoming}
    except Unavailable:
        return held


def prepare(old, new, sources, sizes):
    """Copy both sides of one comparison. Files without content here stay out of the trees."""
    names = sorted(n for n in old.keys() | new.keys() if old.get(n) != new.get(n))
    paths = ("\0".join(names)+"\0").encode()
    require(len(names) <= 2048 and len(paths) <= 256*1024, LIMIT)
    labels = {n: "Too large" for n in names if seen(old.get(n)) or seen(new.get(n))}
    if names:
        ignored = set(records(git("check-ignore", "--no-index", "-z", "--stdin", data=paths, codes=(0, 1))))
        labels.update({n: "Protected" for n in names if n in ignored or PROTECTED.search(n)})
    found = {}
    for name in [n for n in names if n not in labels]:
        for mode, oid in [side[name] for side in (old, new) if name in side]:
            require(mode in ("100644", "100755", "120000") and re.fullmatch("[a-f0-9]{40}", oid))
            if oid not in sizes and oid not in found:
                found[oid] = held(oid, sources)
    missing = measure([oid for oid, place in found.items() if not place])
    found.update({oid: (None, size, size) for oid, size in missing.items()})
    # Admission before any copy, in path order: a file that does not fit only closes its own row.
    take, copied, extra = {}, 0, 0
    for name in [n for n in names if n not in labels]:
        need = {side[name][1]: found[side[name][1]] for side in (old, new)
                if name in side and side[name][1] in found and side[name][1] not in take}
        raw = sum(size for path, size, _ in need.values() if not path)
        cost = sum(cost for _, _, cost in need.values())
        if (refused & need.keys() or any(size > 10*MIB for _, size, _ in need.values())
                or copied + raw > 32*MIB or used + extra + cost > CEILING - MIB):
            refused.update(need)
            labels[name] = "Too large"
            continue
        take.update(need)
        copied += raw
        extra += cost
    for oid, (path, size, cost) in take.items():
        if path:
            link(oid, path, cost)
            sizes[oid] = size
    sizes.update(fetch([oid for oid, (path, _, _) in take.items() if not path], 32*MIB))
    left, right = [tree({n: side[n] for n in names if n in side and n not in labels}) for side in (old, new)]
    return left, right, labels


def closed(side, old, new, labels, status=(), stats=None):
    """Rows for files without lines: path, kind and label. Counts stay unknown, never a real zero."""
    result = []
    new_files = {s[3:] for s in status if s.startswith("?? ")}
    for name, label in labels.items():
        a, b = old.get(name), new.get(name)
        found = verdict(a, b, (stats or {}).get(name))
        if not found:
            continue
        kind, uncertain = found
        result.append(dict(path=name, oldPath=None, status=kind, oldMode=(a or ["000000"])[0], mode=(b or ["000000"])[0],
                           left="", right="", side=side, size=0, additions=0, deletions=0, label=label,
                           untracked=name in new_files, staged=side == "staged", unstaged=side != "staged",
                           bodyKey=digest(POLICY, side, label, name, kind, uncertain, seen(a), seen(b)),
                           **(dict(uncertain=True) if uncertain else {})))
    return result


def ordered(files):
    return sorted(files, key=lambda r: r["path"])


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
    return result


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
    info, names, disk, flags, status, hint, blocked, stats = version(hint, loose)
    extra, scopes = {}, {}
    if job.get("touch"):
        # Every write moves a change time, also one that is undone later, and nothing sets it back.
        now = {**stats, **{name: meta for name, (meta, _) in disk.items()}, **blocked}
        extra["touch"] = {name: digest(meta)[:16] for name, meta in now.items() if meta}
        # What a faithful copy of these files has as well.
        extra["look"] = {name: "%d.%d.%d" % tuple(meta[2:5]) for name, meta in now.items() if meta}
        spelled([name for name, meta in now.items() if meta])
    # After copying all live inputs the two sides are immutable. Revalidate
    # while Git reduces them, without overlapping any read of live blobs.
    (a, b, c), (base, index, work_side), labels, sizes, committed, current = freeze(info, names, disk, flags, status, blocked)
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
                old, movement = comparison_start(saved, info, baseline(saved), committed)
                scope.update(movement)
                scope["replaced"] = saved["checkout"] != info["checkout"]
                new = current
            sources = [x["dir"] for x in (saved, job.get("latest")) if isinstance(x, dict)]
            left, right, hidden = prepare(old, new, sources, sizes)
            # Only This thread and Last turn end in the files as they are now.
            scope.update(trees=[left, right], closed=closed(side, old, new, hidden, stats=None if side == "branch" else stats))
        except Unavailable as error:
            scope["error"] = str(error)
    with ThreadPoolExecutor(1) as pool:
        validation = pool.submit(version, hint, loose)
        net = ordered(rows("net", a, c, sizes, status) + closed("net", base, work_side, labels, status))
        staged = ordered(rows("staged", a, b, sizes, status) + closed("staged", base, index, labels))
        work = ordered(rows("work", b, c, sizes, status) + closed("work", index, work_side, labels, status)) if staged else []
        for side, scope in scopes.items():
            if "error" in scope:
                continue
            hidden = scope.pop("closed")
            try:
                files = ordered(rows(side, *scope["trees"], sizes, status) + hidden)
            except Unavailable as error:
                scope["error"] = str(error)
                continue
            for row in files:
                row.update(staged=False, unstaged=False)
            scope.update(files=files,
                         totalAdditions=sum(r["additions"] for r in files),
                         totalDeletions=sum(r["deletions"] for r in files))
        after = validation.result()
    staged_paths = {r["path"] for r in staged}
    work_paths = {r["path"] for r in work}
    for row in net:
        paths = {row["path"], row["oldPath"]}
        row.update(staged=bool(paths & staged_paths), unstaged=not staged or bool(paths & work_paths))
    require(after[0] == info and after[5] == hint, "Checkout changed during capture. Retry.")
    return dict(**info, **extra, scopes=scopes, hint=hint, policy=POLICY, trees=[a, b, c], files=net, staged=staged, work=work,
                bytes=used, allocated=allocated, totalAdditions=sum(r["additions"] for r in net),
                totalDeletions=sum(r["deletions"] for r in net))


try:
    print(json.dumps(capture()))
except Unavailable as error:
    print(json.dumps(dict(error=str(error))))
except Exception:
    print(json.dumps(dict(error="Could not verify this checkout. Retry.")))
