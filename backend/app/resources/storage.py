"""Private POSIX store. Call file operations in a worker while holding the resource row."""
import fcntl
import os
import stat
from contextlib import contextmanager
from pathlib import Path
from uuid import UUID

from app.core import config
from app.models import Resource

DIRECTORY = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


@contextmanager
def directory(area: str, shard: str = ""):
    root = Path(config.RESOURCE_ROOT)
    if not root.is_absolute() or root == Path("/") or ".." in root.parts:
        raise ValueError("Invalid RESOURCE_ROOT")
    fd = os.open("/", DIRECTORY)
    try:
        parts = [*root.parts[1:], area]
        if shard:
            parts.append(shard)
        for index, name in enumerate(parts, 1):
            if index >= len(root.parts):
                try:
                    os.mkdir(name, mode=0o700, dir_fd=fd)
                    os.fsync(fd)
                except FileExistsError:
                    pass
            child = os.open(name, DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = child
            info = os.fstat(fd)
            if index >= len(root.parts) - 1 and (info.st_uid != os.getuid() or info.st_mode & 0o077):
                raise PermissionError("Resource directory must be private")
        yield fd
    finally:
        os.close(fd)


def check_root():
    root = Path(config.RESOURCE_ROOT)
    if not root.is_absolute() or root.resolve() != root or root == Path("/"):
        raise ValueError("Use a dedicated absolute directory without symlinks")
    marker = root / ".milimili-resources"
    if not marker.exists():
        if any(root.iterdir()):
            raise ValueError("New resource directory must be empty")
        if root.stat().st_uid != os.getuid() or root.stat().st_mode & 0o077:
            raise PermissionError("Resource directory must be private")
        marker.touch(mode=0o600, exist_ok=False)
    if marker.is_symlink() or not marker.is_file():
        raise ValueError("Invalid resource store marker")
    with directory("staging") as stage, directory("objects") as objects:
        if os.fstat(stage).st_dev != os.fstat(objects).st_dev:
            raise ValueError("Resource directories must share one filesystem")


def available():
    with directory("staging") as fd:
        stats = os.fstatvfs(fd)
        return stats.f_bavail * stats.f_frsize


def open_file(fd: int, name: str, flags: int):
    handle = os.open(name, flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=fd)
    info = os.fstat(handle)
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid():
        os.close(handle)
        raise PermissionError("Invalid resource file")
    return handle


def write(row: Resource, offset: int, data: bytes) -> bool:
    name = row.id.hex
    with directory("staging") as fd:
        try:
            handle = open_file(fd, name, os.O_RDWR)
        except FileNotFoundError:
            if row.confirmed:
                raise
            handle = open_file(fd, name, os.O_RDWR | os.O_CREAT | os.O_EXCL)
        with os.fdopen(handle, "r+b") as out:
            info = os.fstat(out.fileno())
            if info.st_nlink != 1 or info.st_size < row.confirmed:
                raise OSError("Unexpected staged file")
            out.seek(offset)
            if offset < row.confirmed:
                return out.read(len(data)) == data
            # Discard an uncommitted tail after a failed DB commit.
            out.truncate(offset)
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
        os.fsync(fd)
    return True


def promote(row: Resource):
    name = row.id.hex
    with directory("staging") as stage, directory("objects", name[:2]) as dest:
        try:
            source = os.stat(name, dir_fd=stage, follow_symlinks=False)
        except FileNotFoundError:
            source = None
        if source:
            if not stat.S_ISREG(source.st_mode) or source.st_size != row.length:
                raise OSError("Incomplete staged file")
            try:
                os.link(name, name, src_dir_fd=stage, dst_dir_fd=dest, follow_symlinks=False)
            except FileExistsError:
                if not os.path.samestat(source, os.stat(name, dir_fd=dest, follow_symlinks=False)):
                    raise FileExistsError("Resource collision") from None
            os.fsync(dest)
            os.unlink(name, dir_fd=stage)
            os.fsync(stage)
        # A previous completion may have crashed after unlink but before DB commit.
        with os.fdopen(open_file(dest, name, os.O_RDONLY), "rb") as obj:
            if os.fstat(obj.fileno()).st_size != row.length:
                raise OSError("Invalid object length")


def download(row: Resource):
    name = row.id.hex
    with directory("objects", name[:2]) as fd:
        obj = os.fdopen(open_file(fd, name, os.O_RDONLY), "rb")
        try:
            fcntl.flock(obj, fcntl.LOCK_SH | fcntl.LOCK_NB)
            if os.fstat(obj.fileno()).st_size != row.length:
                raise OSError("Invalid object length")
            return obj
        except BaseException:
            obj.close()
            raise


def remove(rid: UUID):
    name = rid.hex
    for area, shard in (("staging", ""), ("objects", name[:2])):
        with directory(area, shard) as fd:
            try:
                with os.fdopen(open_file(fd, name, os.O_RDONLY), "rb") as obj:
                    fcntl.flock(obj, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    os.unlink(name, dir_fd=fd)
                    os.fsync(fd)
            except FileNotFoundError:
                pass


def inventory() -> set[UUID]:
    ids = set()
    with directory("objects") as fd:
        shards = [s for s in os.listdir(fd) if len(s) == 2 and all(c in "0123456789abcdef" for c in s)]
    for shard in ["", *shards]:
        with directory("objects" if shard else "staging", shard) as fd:
            for name in os.listdir(fd):
                if len(name) == 32 and name.startswith(shard) and all(c in "0123456789abcdef" for c in name):
                    ids.add(UUID(hex=name))
    return ids
