"""Inspect an unsigned ARM64 candidate before handing it to the signing operator."""
from pathlib import Path
import struct
import sys
from zipfile import ZipFile


def check(path):
    def require(valid, message):
        if not valid:
            raise ValueError(f"{path}: {message}")

    with ZipFile(path) as apk:
        require(apk.testzip() is None, "damaged ZIP entry")
        names = apk.namelist()
        require(len(names) == len(set(names)), "duplicate entry")
        require("assets/index.android.bundle" in names, "missing offline JS bundle")
        require(not any(n.upper().endswith((".RSA", ".DSA", ".EC")) and n.startswith("META-INF/") for n in names), "unexpected JAR signature")
        with open(path, "rb") as stream:
            stream.seek(apk.start_dir - 16)
            require(stream.read(16) != b"APK Sig Block 42", "unexpected APK signing block")
        libs = [n for n in names if n.startswith("lib/") and n.endswith(".so")]
        for lib in ("libreactnative.so", "libhermes.so", "libexpo-modules-core.so", "libfbjni.so"):
            require("lib/arm64-v8a/" + lib in libs, f"missing {lib}")
        for lib in libs:
            data = apk.read(lib)
            require(lib.startswith("lib/arm64-v8a/") and data[:6] == b"\x7fELF\x02\x01" and struct.unpack_from("<H", data, 18)[0] == 183, f"wrong architecture {lib}")
            offset = struct.unpack_from("<Q", data, 32)[0]
            size, count = struct.unpack_from("<HH", data, 54)
            loads = 0
            for i in range(count):
                kind, _, file_offset, address, _, _, _, alignment = struct.unpack_from("<II6Q", data, offset + i * size)
                if kind == 1:
                    loads += 1
                    require(alignment >= 16384 and (address - file_offset) % 16384 == 0, f"16 KB alignment failed in {lib}")
            require(loads > 0, f"no loadable segments in {lib}")
        print(path.name, len(libs), "ARM64 libraries checked, 16 KB segments, unsigned")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("Pass one or more unsigned APK paths")
    for arg in sys.argv[1:]:
        check(Path(arg))
