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
# A build folder with one of these holds the absolute path it was made for.
BOUND = {"CMakeCache.txt", "meson-private"}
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


def inside(parent, child):
    return child == parent or child.startswith(parent + os.sep)


def environment(place, src, dst):
    """A Python environment has its own path written into its commands. They must stay in the copy."""
    files = [os.path.join(place, "bin", name) for name in listed(os.path.join(place, "bin"))]
    for version in listed(os.path.join(place, "lib")):
        packages = os.path.join(place, "lib", version, "site-packages")
        files += [os.path.join(packages, name) for name in listed(packages)
                  if name.endswith(".pth") or (name.startswith("__editable__") and name.endswith(".py"))]
    old = re.compile(re.escape(os.fsencode(src)) + rb"(?![\w.-])")
    for file in files:
        s = os.lstat(file)
        if not stat.S_ISREG(s.st_mode) or s.st_size > 1024 * 1024:
            continue
        with open(file, "rb") as stream:
            text = stream.read()
        moved = old.sub(lambda _: os.fsencode(dst), text)
        if b"\0" not in text and moved != text:
            with open(file, "wb") as stream:
                stream.write(moved)


def listed(place):
    try:
        return sorted(os.listdir(place))
    except OSError:
        return []


def settle(src, dst, home, unread):
    """Everything in the copy that still leads to the thread's own folder leads to the copy instead.

    Returns the links that lead to the project's other folders, and the build folders that work in
    one place only and cannot be left out.
    """
    out, bound, stack = [], [], [dst]
    while stack:
        place = stack.pop()
        with os.scandir(place) as found:
            entries = list(found)
        names = {entry.name for entry in entries}
        # A package's own build stays: it was made to be used from where it is.
        if names & BOUND and "node_modules" not in os.path.relpath(place, dst).split(os.sep):
            # It would build this code and then test what it built before, in the thread's folder.
            if place == dst or git(dst, "ls-files", "-z", "--", place):
                bound.append(os.path.relpath(place, dst))
            else:
                shutil.rmtree(place)
                continue
        if "pyvenv.cfg" in names:
            environment(place, src, dst)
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
            if os.path.isabs(text) and inside(src, os.path.normpath(text)):
                relink(entry.path, dst + os.path.normpath(text)[len(src):])
            elif inside(src, target):
                continue
            elif inside(home, target) and not private(home, name, target, unread):
                out.append(name)
            elif not os.path.isabs(text):
                relink(entry.path, target)
    return sorted(out)[:LINKS], sorted(bound)[:LINKS]


def private(home, name, target, unread):
    """A link like `.env`, which leads to a file outside Git on purpose. Never the project's code."""
    return bool(unread.search(name)) and "node_modules" not in name.split(os.sep) and not git(home, "ls-files", "-z", "--", target)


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
        out, bound = settle(job["src"], dst, job["home"], re.compile(job["unread"], re.I))
        return {"common": common, "links": out, "bound": bound, **look(dst), "look": came}
    return look(dst)


print(json.dumps(main()))
