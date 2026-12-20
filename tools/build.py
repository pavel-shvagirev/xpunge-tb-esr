"""Check and package only reviewed runtime files. No downloads or Git writes."""

import hashlib
import io
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile, ZipInfo

FILES = [
    "manifest.json",
    "background.js",
    "license.txt",
    "NOTICE",
    "api/Xpunge/implementation.js",
    "api/Xpunge/schema.json",
    "modules/folderPicker.mjs",
    "modules/i18n.mjs",
    "modules/menus.mjs",
    "modules/preferences.mjs",
    "modules/xpunge.mjs",
    "options/options.css",
    "options/options.html",
    "options/options.js",
    "icons/icon16.png",
    "icons/icon32.png",
    "icons/xpunge_multi_toolbar_large.png",
    "icons/xpunge_multi_toolbar_small.png",
] + [
    f"_locales/{lang}/messages.json"
    for lang in ["da", "de", "el", "en-US", "fr-FR", "it", "ja", "ru"]
]


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def unique(pairs):
    require(len(pairs) == len(dict(pairs)), "Duplicate JSON property")
    return dict(pairs)


def check():
    payload = {}
    for name in sorted(FILES):
        path = Path(name)
        require(
            path.resolve() == Path.cwd() / path and path.is_file(),
            f"Unsafe or missing: {name}",
        )
        payload[name] = path.read_bytes()
        if path.suffix == ".json":
            json.loads(payload[name], object_pairs_hook=unique)
        if path.suffix in (".js", ".mjs"):
            subprocess.run(["node", "--check", name], check=True)
            source = payload[name].decode()
            require(
                not re.search(
                    r"\b(eval|Function|fetch|XMLHttpRequest|insertAdjacentHTML|propagateDelete)\s*\(|\.innerHTML\s*=",
                    source,
                ),
                f"Review unsafe API: {name}",
            )
            for spec in re.findall(r"from ['\"]([^'\"]+)['\"]", source):
                require(
                    os.path.normpath(path.parent / spec) in FILES,
                    f"Unpackaged import: {spec}",
                )
    manifest = json.loads(payload["manifest.json"])
    require(
        manifest["browser_specific_settings"]["gecko"]
        == {
            "id": "xpunge-esr@pavel-shvagirev.github.io",
            "strict_min_version": "153.0",
        },
        "Review Thunderbird compatibility and identity",
    )
    require(
        sorted(manifest["permissions"])
        == ["accountsRead", "alarms", "menus", "storage"],
        "Review permissions",
    )
    require(list(manifest["experiment_apis"]) == ["Xpunge"], "Review privileged API")
    for icon in [
        *manifest["icons"].values(),
        *manifest["browser_action"]["default_icon"].values(),
    ]:
        require(icon in payload, f"Missing icon: {icon}")
    messages = json.loads(payload["_locales/en-US/messages.json"])
    for key in re.findall(r"__MSG_(.*?)__", payload["options/options.html"].decode()):
        require(key in messages, f"Missing message: {key}")
    version = manifest["version"]
    require(
        re.fullmatch(r"(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}", version),
        "Invalid version",
    )
    if os.getenv("GITHUB_REF_TYPE") == "tag":
        headings = Path("CHANGELOG.md").read_text(encoding="utf-8").splitlines()
        require(
            headings.count(f"## {version}") == 1, "Missing or duplicate release notes"
        )
        require(
            os.getenv("GITHUB_REF_NAME") == f"v{version}", "Tag must match manifest"
        )
    return version, payload


def package(version, payload):
    stream = io.BytesIO()
    with ZipFile(stream, "w") as archive:
        for name, data in payload.items():
            entry = ZipInfo(name, (2000, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data)
    with ZipFile(stream) as archive:
        require(
            archive.testzip() is None and archive.namelist() == list(payload),
            "Invalid ZIP",
        )
        for name, data in payload.items():
            require(archive.read(name) == data, f"Content mismatch: {name}")
    dist = Path("dist")
    require(not dist.is_symlink(), "Refusing linked output directory")
    dist.mkdir(exist_ok=True)
    output = dist / f"xpunge-esr-{version}.xpi"
    data = stream.getvalue()
    digest = f"{hashlib.sha256(data).hexdigest()}  {output.name}\n"
    for path, content in [
        (output, data),
        (output.with_suffix(".xpi.sha256"), digest.encode()),
    ]:
        temp = path.with_suffix(path.suffix + ".tmp")
        with temp.open("xb") as handle:
            handle.write(content)
        temp.replace(path)
    print(f"{len(payload)} files; {digest.strip()}")


if __name__ == "__main__":
    version, payload = check()
    if sys.argv[1:] == ["--build"]:
        package(version, payload)
