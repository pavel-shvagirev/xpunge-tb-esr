"""Local policy checks; never modify the index or repository settings."""

import re
import subprocess
import sys
import unicodedata
from pathlib import Path


def validate_message(message):
    lines = [line for line in message.splitlines() if not line.startswith("#")]
    pattern = r"(feat|fix|docs|refactor|test|build|ci|chore|perf|style|revert)(\([a-z0-9._/-]+\))?!?: \S.*"
    if not lines or not re.fullmatch(pattern, lines[0]) or lines[0].endswith("."):
        raise SystemExit(
            "Expected an imperative Conventional Commit, e.g. fix(imap): defer compaction"
        )
    if len(lines) > 1 and lines[1]:
        raise SystemExit("Leave a blank line after the subject")
    for line in lines:
        width = sum(2 if unicodedata.east_asian_width(c) in "WF" else 1 for c in line)
        if width > 80 or not line.isprintable() or line.rstrip() != line:
            raise SystemExit(
                "Use printable text, no trailing spaces, at most 80 columns"
            )


def check_paths(names):
    for name in names:
        path = Path(name)
        if (
            not name.isprintable()
            or path.is_symlink()
            or any(
                part.lower() in {"dist", "node_modules", ".deno", "__pycache__"}
                for part in path.parts
            )
            or re.search(
                r"(^|/)(\.env.*|id_rsa|id_ed25519|credentials.*|secrets?.*)$|\.(pem|key|p12|pfx|xpi|zip|mbox|eml|sqlite|msf)$",
                name,
                re.IGNORECASE,
            )
        ):
            raise SystemExit("Unsafe staged file or build artifact")
        if path.is_file() and path.stat().st_size > 2_000_000:
            raise SystemExit("Review oversized file before committing")


if __name__ == "__main__":
    if len(sys.argv) == 2:
        validate_message(Path(sys.argv[1]).read_text(encoding="utf-8"))
    else:
        names = subprocess.check_output(
            ["git", "diff", "--cached", "--name-only", "--diff-filter=ACMRT", "-z"]
        )
        check_paths(filter(None, names.decode().split("\0")))
