"""One private copy of a thread's folder for the hub-run check (ADR 0081).

A thread's worktree lies inside the project's main folder. A check that runs there can climb out
of it (Node, npm, tsc and others look in parent folders), and anybody can move files under it. So
the check gets its own copy somewhere else. On a Mac that is a copy-on-write clone: quick, and it
takes no room until something writes.

`copy` makes it and `look` says what is in it now. The caller compares `look` with what it saw in
the thread's folder, so an unfaithful copy is never checked. No content is kept or sent anywhere.
Git reads the files once, to see that they are the ones it knows.
"""
import ctypes
import json
import os
import re
import shutil
import stat
import subprocess
import sys

LINKS = 5
# What a repository shares between its worktrees and a check may need: settings, names of commits, and what Git ignores.
SHARED = ("config", "packed-refs", "refs", "reftable", "info", "shallow")
# The hidden folders in `node_modules` that belong to the packages. In the others tools keep caches and
# generated code (`.cache`, `.tmp`, `.vite`, `.prisma`), and those can be about older code.
PACKED = {".bin", ".pnpm", ".store"}
# Where package managers put what they installed.
INSTALLED = {"node_modules", ".yarn", ".pnp.cjs", ".pnp.loader.mjs", ".venv", "venv", "Pods"}
# The project's Git settings must not run anything while this makes a copy and lists names.
QUIET = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false"]


def call(cwd, *args):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env["GIT_OPTIONAL_LOCKS"] = "0"
    return subprocess.run(["git", *QUIET, *args], cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)


def git(cwd, *args):
    done = call(cwd, *args)
    done.check_returncode()
    return done.stdout


def clone(src, dst):
    if sys.platform == "darwin":
        if ctypes.CDLL(None, use_errno=True).clonefile(os.fsencode(src), os.fsencode(dst), 0) == 0:
            return
        if os.path.lexists(dst):
            shutil.rmtree(dst)
        command = ["/bin/cp", "-cRp", src, dst]
    else:
        command = ["cp", "-a", "--reflink=auto", src, dst]
    # It also fails for what cannot be copied, like the socket of a running server. What matters
    # is whether every file of the code arrived, and the caller compares exactly that.
    subprocess.run(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def own_git(src, dst):
    """A Git folder of its own: same history, names, staged files and commit, but no branch to move,
    and nothing in it is the project's. Only the content of the history is read from there."""
    directory, common, head = git(src, "rev-parse", "--path-format=absolute", "--absolute-git-dir",
                                  "--git-common-dir", "HEAD").decode().splitlines()
    place = os.path.join(dst, ".git")
    if directory == common:
        raise ValueError("not a linked worktree")
    os.unlink(place)
    clone(directory, place)
    for name in ("gitdir", "commondir", "index.lock", "HEAD.lock"):
        if os.path.lexists(os.path.join(place, name)):
            os.unlink(os.path.join(place, name))
    # In this format the worktree's own names are kept apart, and all it has is HEAD.
    shutil.rmtree(os.path.join(place, "reftable"), ignore_errors=True)
    for name in SHARED:
        bring(os.path.join(common, name), os.path.join(place, name))
    os.makedirs(os.path.join(place, "objects", "info"), exist_ok=True)
    with open(os.path.join(place, "objects", "info", "alternates"), "w") as stream:
        stream.write(os.path.join(common, "objects") + "\n")
    # These two are about the main folder. Git reads them here now, where it did not in a worktree.
    config = os.path.join(place, "config")
    call(dst, "config", "--file", config, "--unset-all", "core.worktree")
    call(dst, "config", "--file", config, "core.bare", "false")
    # Git writes it, because where HEAD is kept depends on the repository's format.
    git(dst, "update-ref", "--no-deref", "HEAD", head)
    if call(dst, "symbolic-ref", "-q", "HEAD").returncode == 0:
        raise ValueError("the copy is still on a branch")
    # A check that asks Git for the project's files gets those of this code, as after a commit: new
    # ones too, and none that is gone. It stays staged, so a check of what changed still finds it.
    git(dst, "-c", "core.safecrlf=false", "add", "--all", "--sparse")
    return place


def bring(src, dst):
    """What is there already belongs to the worktree itself, like its sparse checkout."""
    if not os.path.lexists(src):
        return
    if not os.path.lexists(dst):
        clone(src, dst)
    elif os.path.isdir(src) and os.path.isdir(dst):
        for name in os.listdir(src):
            bring(os.path.join(src, name), os.path.join(dst, name))


def whose(path, tops, known):
    """Which of these folders a path lies in, and the rest of it. A folder can have many names: a
    link, or other upper and lower case. So this compares the folders themselves, not their names."""
    if path not in known:
        try:
            s = os.stat(path)
            top, rest = tops.get((s.st_dev, s.st_ino)), ""
        except OSError:
            top, rest = None, ""
        parent, name = os.path.split(path)
        if not top and parent != path:
            top, rest = whose(parent, tops, known)
            rest = os.path.join(rest, name)
        known[path] = top, rest
    return known[path]


def settle(src, dst, others, unread):
    """Every link in the copy that leads to the thread's own folder leads to the copy instead.

    Returns the links that lead to the project's other folders.
    """
    out, stack, known = [], [dst], {}
    tops = {(s.st_dev, s.st_ino): top for top, s in ((top, os.stat(top)) for top in (*others, src))}
    while stack:
        with os.scandir(stack.pop()) as found:
            entries = list(found)
        for entry in entries:
            if entry.is_dir(follow_symlinks=False):
                if entry.path != os.path.join(dst, ".git"):
                    stack.append(entry.path)
                continue
            if not entry.is_symlink():
                continue
            name = os.path.relpath(entry.path, dst)
            text = os.readlink(entry.path)
            target = os.path.realpath(os.path.join(src, name))
            leaves = os.path.isabs(text) or os.path.normpath(os.path.join(os.path.dirname(name), text)).startswith("..")
            top, rest = whose(target, tops, known)
            if top == src:
                if leaves:
                    relink(entry.path, os.path.join(dst, rest))
            # One that leads nowhere leads to no code either.
            elif not os.path.lexists(target):
                continue
            elif top and not private(top, name, rest, unread):
                out.append(name)
            elif not os.path.isabs(text):
                relink(entry.path, target)
    return sorted(out)[:LINKS]


def private(top, name, rest, unread):
    """A link like `.env`, which leads to a file outside Git on purpose. Never the project's code."""
    return bool(unread.search(name)) and "node_modules" not in name.split(os.sep) and not git(top, "ls-files", "-z", "--", rest)


def relink(path, target):
    os.unlink(path)
    os.symlink(target, path)


def leave_out(dst, keep, unread):
    """Takes out what Git ignores: old build output and caches, which a clean clone would not have.

    Installed packages stay, and so do files the hub never reads (`.env`) and those the check is
    made of. Returns the names of what went, folders first.
    """
    went, keep = [], set(keep)

    def drop(name):
        path = os.path.join(dst, name)
        # Git names a folder of only ignored files, and then each of them again.
        if name in keep or unread.search(name) or not os.path.lexists(path):
            return False
        real = os.path.isdir(path) and not os.path.islink(path)
        if os.path.basename(name) in INSTALLED:
            for entry in os.scandir(path) if real and os.path.basename(name) == "node_modules" else ():
                if entry.name.startswith(".") and entry.name not in PACKED and entry.is_dir(follow_symlinks=False):
                    shutil.rmtree(entry.path)
                    went.append(os.path.join(name, entry.name, ""))
            return False
        if not real:
            os.unlink(path)
            return True
        return any([drop(os.path.join(name, entry)) for entry in os.listdir(path)])

    listed = git(dst, "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory")
    for name in listed.decode("utf8", "surrogateescape").split("\0"):
        # What a Finder window leaves behind is no reason for anything.
        if name and drop(name.rstrip("/")) and os.path.basename(name) != ".DS_Store":
            went.append(name)
    return sorted(went, key=lambda name: (not name.endswith("/"), name))


def prune(folder):
    """Takes out empty folders. Git does not keep them, so code that needs one works only here."""
    kept = False
    for entry in list(os.scandir(folder)):
        inside = entry.is_dir(follow_symlinks=False) and entry.name != ".git" and entry.name not in INSTALLED
        kept = not (inside and prune(entry.path)) or kept
    if not kept:
        os.rmdir(folder)
    return not kept


def look(dst):
    """Every file of the code as `mode.size.mtime`, and a value that moves with every write."""
    seen, touch, folders = {}, {}, set()
    for name in git(dst, "ls-files", "-z", "--cached", "--others", "--exclude-standard").decode("utf8", "surrogateescape").split("\0"):
        if not name or name in seen:
            continue
        try:
            s = os.lstat(os.path.join(dst, name))
        except (FileNotFoundError, NotADirectoryError):
            continue
        if stat.S_ISDIR(s.st_mode):
            continue
        seen[name] = "%d.%d.%d" % (s.st_mode, s.st_size, s.st_mtime_ns)
        touch[name] = "%d.%d" % (s.st_ino, s.st_ctime_ns)
        parent = os.path.dirname(name)
        while parent and parent not in folders:
            folders.add(parent)
            parent = os.path.dirname(parent)
    moved = {}
    for name in folders:
        # A folder that was moved away and back changes only its own change time. A new entry in
        # it moves both times to the same moment, and that is no news: the files say it themselves.
        s = os.lstat(os.path.join(dst, name))
        moved[name + "/"] = [s.st_ino, str(s.st_ctime_ns), s.st_ctime_ns == s.st_mtime_ns]
    return {"look": seen, "touch": touch, "folders": moved}


def main():
    job = json.loads(sys.argv[1])
    dst = job["dst"]
    if job["action"] == "copy":
        clone(job["src"], dst)
        repository = own_git(job["src"], dst)
        # What arrived, before anything in it is turned towards the copy.
        came = look(dst)["look"]
        unread = re.compile(job["unread"], re.I)
        out = settle(job["src"], dst, job["others"], unread)
        left = leave_out(dst, job["keep"], unread) if job["bare"] else []
        prune(dst)
        return {"repository": repository, "links": out, "left": left, **look(dst), "look": came}
    return look(dst)


print(json.dumps(main()))
