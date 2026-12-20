"""Check repository-relative Markdown links without network access."""

import posixpath
import re
import subprocess
from pathlib import Path
from urllib.parse import unquote, urlsplit


def broken_links(files):
    links = re.compile(r"\]\(([^\s)]+)|^\[[^]]+\]:\s+(\S+)", re.MULTILINE)
    for name in sorted(files):
        if not name.endswith(".md"):
            continue
        for inline, reference in links.findall(Path(name).read_text(encoding="utf-8")):
            url = urlsplit((inline or reference).strip("<>"))
            if url.scheme or url.netloc or not url.path:
                continue
            target = posixpath.join(posixpath.dirname(name), unquote(url.path))
            if posixpath.normpath(target) not in files:
                yield f"{name}: missing tracked file {url.path}"


if __name__ == "__main__":
    tracked = subprocess.check_output(["git", "ls-files", "-z"]).decode().split("\0")
    errors = list(broken_links(set(tracked)))
    if errors:
        raise SystemExit("\n".join(errors))
