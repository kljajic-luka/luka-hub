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
# The caller's Git settings must not run anything while this only lists names.
QUIET = ["-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false"]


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
    """A Git folder of its own: same history, staged files and commit, but no branch to move."""
    directory, common, head = git(src, "rev-parse", "--path-format=absolute", "--absolute-git-dir",
                                  "--git-common-dir", "HEAD").decode().splitlines()
    place = os.path.join(dst, ".git")
    if directory == common:
        raise ValueError("not a linked worktree")
    os.unlink(place)
    clone(directory, place)
    for name in ("gitdir", "index.lock", "HEAD.lock"):
        if os.path.lexists(os.path.join(place, name)):
            os.unlink(os.path.join(place, name))
    with open(os.path.join(place, "commondir"), "w") as stream:
        stream.write(common + "\n")
    # Git writes it, because where HEAD is kept depends on the repository's format.
    git(dst, "update-ref", "--no-deref", "HEAD", head)
    if call(dst, "symbolic-ref", "-q", "HEAD").returncode == 0:
        raise ValueError("the copy is still on a branch")
    # The index names the original files, so commands that trust it would call every file changed.
    call(dst, "update-index", "-q", "--refresh")
    return common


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


def settle(src, dst, home, unread):
    """Every link in the copy that leads to the thread's own folder leads to the copy instead.

    Returns the links that lead to the project's other folders.
    """
    out, stack, known = [], [dst], {}
    tops = {(s.st_dev, s.st_ino): top for top, s in ((home, os.stat(home)), (src, os.stat(src)))}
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
            elif top == home and not private(home, name, rest, unread):
                out.append(name)
            elif not os.path.isabs(text):
                relink(entry.path, target)
    return sorted(out)[:LINKS]


def private(home, name, rest, unread):
    """A link like `.env`, which leads to a file outside Git on purpose. Never the project's code."""
    return bool(unread.search(name)) and "node_modules" not in name.split(os.sep) and not git(home, "ls-files", "-z", "--", rest)


def relink(path, target):
    os.unlink(path)
    os.symlink(target, path)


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
        common = own_git(job["src"], dst)
        # What arrived, before anything in it is turned towards the copy.
        came = look(dst)["look"]
        out = settle(job["src"], dst, job["home"], re.compile(job["unread"], re.I))
        return {"common": common, "links": out, **look(dst), "look": came}
    return look(dst)


print(json.dumps(main()))
