"""Read-only Thunderbird IDL watch. Never updates compatibility limits."""

import re
from urllib.request import urlopen


def uncomment(source):
    return re.sub(r"/\*.*?\*/|//[^\n]*", " ", source, flags=re.DOTALL)


def check_folder(source, major):
    window = "boolean interactive" if major >= 162 else "nsIMsgWindow"
    compact = ["nsIUrlListener", window]
    expected = {
        "compact": compact,
        "compactAll": compact + (["boolean expunge"] if major >= 161 else []),
        "emptyTrash": ["nsIUrlListener"],
        "deleteMessages": [
            "Array<nsIMsgDBHdr>",
            window,
            "boolean deleteStorage",
            "boolean isMove",
            "nsIMsgCopyServiceListener",
            "boolean allowUndo",
        ],
    }
    for method, args in expected.items():
        match = re.search(
            r"\bvoid\s+" + method + r"\s*\(([^)]*)\)\s*;", uncomment(source)
        )
        params = [" ".join(p.split()) for p in match[1].split(",")] if match else []
        patterns = [r"in " + arg + (r" \w+" if " " not in arg else "") for arg in args]
        if len(args) != len(params) or not all(
            re.fullmatch(p, v) for p, v in zip(patterns, params, strict=True)
        ):
            raise ValueError(f"TB {major}: review {method}: {params}")


def check_flags(source):
    mask = re.search(r"\bSpecialUse\s*=\s*([^;]+);", uncomment(source))
    roles = {
        "Inbox",
        "Drafts",
        "Trash",
        "SentMail",
        "Templates",
        "Junk",
        "Archive",
        "Queue",
    }
    if not mask or {name.strip() for name in mask[1].split("|")} != roles:
        raise ValueError("Review Thunderbird SpecialUse roles")


def inspect_branch(branch):
    def fetch(path):
        url = f"https://hg.mozilla.org/releases/comm-{branch}/raw-file/tip/{path}"
        with urlopen(url, timeout=20) as response:
            return response.read(250000).decode()

    version = fetch("mail/config/version.txt").strip()
    major = int(version.split(".")[0])
    print(f"{branch}: Thunderbird {version}", flush=True)
    base = "mailnews/base/public/"
    check_folder(fetch(base + "nsIMsgFolder.idl"), major)
    check_flags(fetch(base + "nsMsgFolderFlags.idl"))
    listener = uncomment(fetch(base + "nsIFolderListener.idl"))
    if not all(
        name in listener
        for name in ("intPropertyChanged", "onFolderIntPropertyChanged")
    ):
        raise ValueError("Review folder notification interface")
    print(f"TB {major}: monitored contracts match")


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("branch", choices=["esr153", "release", "beta"])
    inspect_branch(parser.parse_args().branch)
