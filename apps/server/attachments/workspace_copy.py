"""Publish an attachment using directory-relative operations on Linux and macOS."""

import ctypes
import errno
import fcntl
import hashlib
import json
import os
import stat
import sys
from contextlib import contextmanager


@contextmanager
def directory(path):
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open("/", flags)
    try:
        for part in path.split("/")[1:]:
            if not part:
                continue
            child = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = child
        yield fd
    finally:
        os.close(fd)


def identity(info):
    return [str(info.st_dev), str(info.st_ino)]


def regular(fd, name):
    try:
        info = os.stat(name, dir_fd=fd, follow_symlinks=False)
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode):
        raise ValueError("The destination must be a regular file.")
    return info


def version(info):
    return None if info is None else identity(info) + [
        str(info.st_ctime_ns), str(info.st_mtime_ns), str(info.st_size)
    ]


def publish(fd, temp, name, replace):
    if replace:
        os.replace(temp, name, src_dir_fd=fd, dst_dir_fd=fd)
        return
    libc = ctypes.CDLL(None, use_errno=True)
    rename = getattr(libc, "renameatx_np" if sys.platform == "darwin" else "renameat2", None)
    if rename is not None:
        exclusive = 4 if sys.platform == "darwin" else 1
        if rename(fd, os.fsencode(temp), fd, os.fsencode(name), exclusive) == 0:
            return
        error = ctypes.get_errno()
        if error not in (errno.ENOSYS, errno.ENOTSUP, errno.EINVAL):
            raise OSError(error, os.strerror(error))
    # Linking a complete temporary inode also publishes with atomic no-replace semantics.
    os.link(temp, name, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
    os.unlink(temp, dir_fd=fd)


def write_copy(fd, name, request):
    temp = request["temp"]
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
    with os.fdopen(os.open(temp, flags, 0o644, dir_fd=fd), "wb") as output:
        inode = identity(os.fstat(output.fileno()))
        try:
            with open(request["journal"] + ".inode", "x", encoding="utf-8") as record:
                json.dump(inode, record)
                record.flush()
                os.fsync(record.fileno())
            digest = hashlib.sha256()
            while chunk := sys.stdin.buffer.read(128 * 1024):
                output.write(chunk)
                digest.update(chunk)
            if digest.hexdigest() != request["sha256"]:
                raise ValueError("The stored attachment changed while it was being read.")
            output.flush()
            os.fsync(output.fileno())
            with directory(request["parent"]) as current:
                if identity(os.fstat(current)) != request["parentId"]:
                    raise ValueError("The destination folder changed. Check the workspace path.")
            if version(regular(fd, name)) != request["existing"]:
                raise ValueError("The destination changed. Check the workspace path.")
            publish(fd, temp, name, request["existing"] is not None)
            os.fsync(fd)
            return {"saved": True}
        finally:
            try:
                if identity(os.stat(temp, dir_fd=fd, follow_symlinks=False)) == inode:
                    os.unlink(temp, dir_fd=fd)
            except FileNotFoundError:
                pass


def recover(fd, name, request):
    temp = request["temp"]
    try:
        with open(request["journal"] + ".inode", encoding="utf-8") as record:
            written = json.load(record)
    except (FileNotFoundError, ValueError):
        written = None
    entry = regular(fd, temp)
    if entry and (written is None or identity(entry) == written):
        os.unlink(temp, dir_fd=fd)
    current = regular(fd, name)
    return {"saved": written is not None and current is not None and identity(current) == written}


def run(request):
    parent = request["parent"]
    name = request["name"]
    with directory(parent) as fd:
        parent_id = identity(os.fstat(fd))
        if request["action"] == "inspect":
            return {"parentId": parent_id, "existing": version(regular(fd, name))}
        if parent_id != request["parentId"]:
            raise ValueError("The destination folder changed. Check the workspace path.")
        # A worker whose hub died can still be finishing. Recovery and publication must
        # take the same journal lock, even when they run under different hub processes.
        journal = request["journal"]
        with open(journal, "rb") as record:
            fcntl.flock(record.fileno(), fcntl.LOCK_EX)
            if request["action"] == "recover":
                result = recover(fd, name, request)
                with open(journal + ".closed", "a", encoding="utf-8"):
                    pass
                return result
            if not os.path.exists(journal) or os.path.exists(journal + ".closed"):
                raise ValueError("The workspace copy was stopped during recovery.")
            return write_copy(fd, name, request)


try:
    print(json.dumps(run(json.loads(sys.argv[1]))))
except ValueError as error:
    print(json.dumps({"error": str(error)}))
except OSError as error:
    print(json.dumps({"error": {
        errno.ENOENT: "The destination folder is missing.",
        errno.ELOOP: "Workspace paths cannot contain symlinks.",
        errno.ENOTDIR: "The destination folder is missing or is a symlink.",
        errno.EEXIST: "A file already exists at this path.",
        errno.EACCES: "The hub cannot write in the destination folder.",
        errno.ENOSPC: "The workspace disk is full."
    }.get(error.errno, "The hub could not access the destination folder.")}))
