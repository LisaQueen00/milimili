"""Account-owned profile images, outside attachment expiry and delivery cleanup."""
import hashlib
import os
import struct
import zlib
from uuid import UUID, uuid4

from .storage import directory, open_file

SIDE = 192
LENGTH = SIDE * SIDE * 4


def chunk(kind: bytes, data: bytes) -> bytes:
    return (struct.pack(">I", len(data)) + kind + data
            + struct.pack(">I", zlib.crc32(kind + data)))


def encode(pixels: bytes) -> bytes:
    if len(pixels) != LENGTH:
        raise ValueError("Invalid avatar size")
    stride = SIDE * 4
    rows = b"".join(b"\0" + pixels[i:i+stride] for i in range(0, LENGTH, stride))
    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", SIDE, SIDE, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def version(data: bytes) -> str:
    return '"' + hashlib.sha256(data).hexdigest() + '"'


def replace(user: UUID, pixels: bytes | None) -> None:
    name = str(user)
    with directory("avatars") as fd:
        if pixels is None:
            try:
                os.unlink(name, dir_fd=fd)
            except FileNotFoundError:
                return
        else:
            data = encode(pixels)
            temp = uuid4().hex
            handle = open_file(fd, temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            try:
                with os.fdopen(handle, "wb") as image:
                    image.write(data)
                    image.flush()
                    os.fsync(image.fileno())
                os.replace(temp, name, src_dir_fd=fd, dst_dir_fd=fd)
            finally:
                try:
                    os.unlink(temp, dir_fd=fd)
                except FileNotFoundError:
                    pass
        os.fsync(fd)


def read(user: UUID) -> bytes | None:
    with directory("avatars") as fd:
        try:
            with os.fdopen(open_file(fd, str(user), os.O_RDONLY), "rb") as image:
                return image.read(LENGTH + 1024)
        except FileNotFoundError:
            return None
