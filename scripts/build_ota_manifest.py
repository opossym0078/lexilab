#!/usr/bin/env python3
"""Build-time OTA manifest, APK manifest, OtaConfig.java, and SW cache stamper.

Zero-dependency Python 3 stdlib utility run during CI after assembling `_site/`.
"""

import argparse
import datetime
import hashlib
import json
import os
import re
import sys
from pathlib import Path

SAFE_REL_RE = re.compile(r"^[A-Za-z0-9._/-]+$")
EXCLUDED_FILES = {
    "sw.js",
    "ota-manifest.json",
    "apk-latest.json",
    "Thumbs.db",
    "Desktop.ini",
}


def sha256_file(path: Path) -> tuple[str, int]:
    h = hashlib.sha256()
    size = 0
    with path.open("rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
            size += len(chunk)
    return h.hexdigest(), size


def is_excluded(rel_parts: tuple[str, ...], rel_posix: str) -> bool:
    if rel_posix in EXCLUDED_FILES:
        return True
    for part in rel_parts:
        if not part or part.startswith(".") or part in ("__pycache__",):
            return True
    if rel_parts[-1] in ("Thumbs.db", "Desktop.ini"):
        return True
    return False


def read_native_version(ota_config_path: Path) -> int:
    src = ota_config_path.read_text(encoding="utf-8")
    m = re.search(r"public\s+static\s+final\s+int\s+NATIVE_VERSION\s*=\s*(\d+)\s*;", src)
    if not m:
        raise ValueError(f"Could not find NATIVE_VERSION in {ota_config_path}")
    return int(m.group(1))


def build_ota_manifest(
    root: Path,
    build_number: int,
    native_version: int,
    shell_version: str,
    commit: str,
) -> dict:
    if not root.is_dir():
        raise FileNotFoundError(f"Web root directory not found: {root}")

    files: dict[str, dict] = {}
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d != "__pycache__")
        for filename in sorted(filenames):
            full = Path(dirpath) / filename
            if not full.is_file() or full.is_symlink():
                continue
            rel_path = full.relative_to(root)
            rel_parts = rel_path.parts
            rel_posix = "/".join(rel_parts)
            if is_excluded(rel_parts, rel_posix):
                continue
            if (
                rel_posix.startswith("/")
                or ".." in rel_parts
                or "//" in rel_posix
                or not SAFE_REL_RE.match(rel_posix)
            ):
                raise ValueError(f"Unsafe relative asset path for OTA manifest: {rel_posix!r}")
            digest, size = sha256_file(full)
            files[rel_posix] = {"sha256": digest, "size": size}

    if "index.html" not in files:
        raise ValueError(f"Required index.html not found in {root}")

    sorted_keys = sorted(files.keys())
    ordered_files = {k: files[k] for k in sorted_keys}
    bundle_payload = "".join(f"{rel}:{ordered_files[rel]['sha256']}\n" for rel in sorted_keys)
    bundle_hash = hashlib.sha256(bundle_payload.encode("utf-8")).hexdigest()

    now_utc = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {
        "schema": 1,
        "bundleHash": bundle_hash,
        "buildNumber": int(build_number),
        "nativeVersion": int(native_version),
        "shellVersion": shell_version,
        "commit": commit,
        "generatedAt": now_utc,
        "fileCount": len(ordered_files),
        "files": ordered_files,
    }


def stamp_service_worker(sw_path: Path, bundle_hash: str) -> None:
    if not sw_path.is_file():
        raise FileNotFoundError(f"sw.js not found for stamping: {sw_path}")
    src = sw_path.read_text(encoding="utf-8")
    new_cache = f"lexilab-{bundle_hash[:12]}"
    updated, count = re.subn(
        r"(const\s+CACHE_NAME\s*=\s*['\"])([^'\"]+)(['\"]\s*;)",
        rf"\g<1>{new_cache}\g<3>",
        src,
        count=1,
    )
    if count != 1:
        raise ValueError(f"Could not find CACHE_NAME declaration in {sw_path}")
    sw_path.write_text(updated, encoding="utf-8")


def derive_urls(repo: str, cname_file: Path | None) -> tuple[str, str, str]:
    owner, name = repo.split("/", 1)
    base_url = None
    if cname_file and cname_file.is_file():
        cname = cname_file.read_text(encoding="utf-8").strip().splitlines()[0].strip()
        if cname:
            base_url = f"https://{cname.rstrip('/')}/"
    if not base_url:
        if name.lower() == f"{owner.lower()}.github.io":
            base_url = f"https://{owner}.github.io/"
        else:
            base_url = f"https://{owner}.github.io/{name}/"
    releases_url = f"https://github.com/{owner}/{name}/releases/latest"
    download_prefix = f"https://github.com/{owner}/{name}/releases/download/"
    return base_url, releases_url, download_prefix


def write_ota_config_java(
    out_path: Path,
    package_name: str,
    base_url: str,
    releases_url: str,
    download_prefix: str,
    build_number: int,
    native_version: int,
) -> None:
    def jstr(val: str) -> str:
        return json.dumps(val, ensure_ascii=False)

    content = (
        f"package {package_name};\n\n"
        "public final class OtaConfig {\n"
        f"    public static final String BASE_URL = {jstr(base_url)};\n"
        f"    public static final String APK_RELEASES_URL = {jstr(releases_url)};\n"
        f"    public static final String APK_DOWNLOAD_PREFIX = {jstr(download_prefix)};\n"
        f"    public static final int BUILD_NUMBER = {int(build_number)};\n"
        f"    public static final int NATIVE_VERSION = {int(native_version)};\n\n"
        "    private OtaConfig() {}\n"
        "}\n"
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(content, encoding="utf-8")


def build_apk_manifest(
    apk_path: Path,
    version_code: int,
    version_name: str,
    native_version: int,
    apk_url: str,
) -> dict:
    if not apk_path.is_file():
        raise FileNotFoundError(f"APK file not found: {apk_path}")
    digest, size = sha256_file(apk_path)
    now_utc = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {
        "schema": 1,
        "versionCode": int(version_code),
        "versionName": version_name,
        "nativeVersion": int(native_version),
        "apkUrl": apk_url,
        "sha256": digest,
        "size": size,
        "generatedAt": now_utc,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate LexiLab OTA and APK update manifests.")
    sub = parser.add_subparsers(dest="cmd")

    p_ota = sub.add_parser("ota", help="Generate ota-manifest.json and optionally stamp sw.js / OtaConfig.java")
    p_ota.add_argument("--root", required=True, help="Assembled web output directory (e.g. _site)")
    p_ota.add_argument("--out", help="Output path for ota-manifest.json (defaults to <root>/ota-manifest.json)")
    p_ota.add_argument("--extra-out", action="append", default=[], help="Additional output path(s) to copy manifest to")
    p_ota.add_argument("--build-number", type=int, default=int(os.environ.get("GITHUB_RUN_NUMBER", "0")))
    p_ota.add_argument("--native-version", type=int, default=None)
    p_ota.add_argument("--native-version-from", help="Path to OtaConfig.java to read NATIVE_VERSION from")
    p_ota.add_argument("--shell-version", default="lexilab-shell-v1")
    p_ota.add_argument("--commit", default=(os.environ.get("GITHUB_SHA", "local")[:7]))
    p_ota.add_argument("--stamp-sw", action="store_true", help="Stamp deterministic bundleHash into <root>/sw.js CACHE_NAME")
    p_ota.add_argument("--write-ota-config", help="Optional path to write generated OtaConfig.java")
    p_ota.add_argument("--package-name", default="io.github.opossym0078.lexilab")
    p_ota.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "opossym0078/lexilab"))
    p_ota.add_argument("--cname", default="CNAME", help="Optional CNAME file path for custom domain detection")

    p_apk = sub.add_parser("apk", help="Generate apk-latest.json with SHA-256 and size for a built APK")
    p_apk.add_argument("--apk", required=True, help="Path to built LexiLab.apk")
    p_apk.add_argument("--out", required=True, help="Output path for apk-latest.json")
    p_apk.add_argument("--version-code", type=int, required=True)
    p_apk.add_argument("--version-name", required=True)
    p_apk.add_argument("--native-version", type=int, default=None)
    p_apk.add_argument("--native-version-from", help="Path to OtaConfig.java to read NATIVE_VERSION from")
    p_apk.add_argument("--apk-url", required=True)

    args = parser.parse_args()
    if args.cmd is None:
        parser.print_help()
        return 2

    if args.cmd == "ota":
        root = Path(args.root).resolve()
        native_version = args.native_version
        if native_version is None:
            if args.native_version_from:
                native_version = read_native_version(Path(args.native_version_from))
            else:
                native_version = 1

        manifest = build_ota_manifest(
            root=root,
            build_number=args.build_number,
            native_version=native_version,
            shell_version=args.shell_version,
            commit=args.commit,
        )
        encoded = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"

        out_path = Path(args.out) if args.out else (root / "ota-manifest.json")
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(encoded, encoding="utf-8")

        for extra in args.extra_out:
            ep = Path(extra)
            ep.parent.mkdir(parents=True, exist_ok=True)
            ep.write_text(encoded, encoding="utf-8")

        if args.stamp_sw:
            stamp_service_worker(root / "sw.js", manifest["bundleHash"])

        if args.write_ota_config:
            base_url, releases_url, download_prefix = derive_urls(args.repo, Path(args.cname))
            write_ota_config_java(
                out_path=Path(args.write_ota_config),
                package_name=args.package_name,
                base_url=base_url,
                releases_url=releases_url,
                download_prefix=download_prefix,
                build_number=args.build_number,
                native_version=native_version,
            )

        print(
            f"[OK] ota-manifest.json generated: build={manifest['buildNumber']} "
            f"native={manifest['nativeVersion']} files={manifest['fileCount']} "
            f"bundleHash={manifest['bundleHash'][:12]}"
        )
        return 0

    if args.cmd == "apk":
        native_version = args.native_version
        if native_version is None:
            if args.native_version_from:
                native_version = read_native_version(Path(args.native_version_from))
            else:
                native_version = 1

        data = build_apk_manifest(
            apk_path=Path(args.apk),
            version_code=args.version_code,
            version_name=args.version_name,
            native_version=native_version,
            apk_url=args.apk_url,
        )
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(
            f"[OK] apk-latest.json generated: vc={data['versionCode']} "
            f"native={data['nativeVersion']} size={data['size']} sha256={data['sha256'][:12]}"
        )
        return 0

    return 2


if __name__ == "__main__":
    sys.exit(main())
