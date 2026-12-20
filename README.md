# Xpunge ESR

![Thunderbird target](https://img.shields.io/badge/Thunderbird-153.0%2B-1373d9)
[![Build XPI](https://github.com/pavel-shvagirev/xpunge-tb-esr/actions/workflows/build.yml/badge.svg)](https://github.com/pavel-shvagirev/xpunge-tb-esr/actions/workflows/build.yml)
[![License](https://img.shields.io/badge/fork_changes-MPL_2.0-blue)](NOTICE)

Empty Junk and Trash or compact selected folders across Thunderbird accounts.
Run from the folder pane, toolbar or a schedule. This is an independent fork of
[Xpunge 5.0.2](https://github.com/theodore-tegos/xpunge-tb).

> [!WARNING]
> Emptying folders permanently deletes mail. Start with a disposable
> profile with synthetic messages. The version badge is a target, not proof of
> client testing. Do not run two cleanup add-ons together.

## Installation

Download the `.xpi` and matching `.xpi.sha256` from the same
[GitHub release](https://github.com/pavel-shvagirev/xpunge-tb-esr/releases).
In the download directory, run `shasum -a 256 -c xpunge-esr-0.2.0.xpi.sha256`
for version 0.2.0. Stop on any mismatch. GitHub's source archives are not
installable extensions. If no assets are available, build from source.

1. For a source build, check [prerequisites](CONTRIBUTING.md), run
   `make verify` at the root and use the XPI in `dist/`.
2. In a disposable profile, open **Add-ons and Themes → Extensions → gear menu
   → Install Add-on From File** and select the verified XPI. Review the
   full-access Experiment permission before proceeding.
3. Select one test account in options. Start with compaction only. Use the
   **MultiXpunge** toolbar action or right-click an account root for Single.
   The toolbar editor may list the extension as **Xpunge ESR**.
4. An **!** badge means at least one operation did not complete. Open options
   and expand **Last run and settings backup** for statuses and native codes.
   **Save report** downloads the displayed run as JSON, not your settings.
   Under **Notifications and diagnostics**, badge changes apply immediately;
   console logging changes apply on the next run. The badge is on by default;
   detailed logs are off unless explicitly enabled.

No targets or timers are selected initially. Scheduled jobs do not prompt.
Reports and backups may contain account or folder IDs. Keep them private.
Import accepts this fork's JSON format only (up to 1 MiB and 1,000 entries
per list). Times use `HH:MM` (00:00–23:59). Intervals use one to five digits
(0–99999 minutes). Import disables timers and restores confirmation prompts.
Upstream settings are not read. Recheck targets after account changes.

## Compatibility and limits

- Installation starts at Thunderbird 153.0 with no upper limit. Later versions
  use the latest known API contract, not a guarantee of compatibility.
  Use current patches: [153.9.0 ESR][fix] fixed an IMAP deletion bug affecting
  Trash folders with non-ASCII names.
- IMAP, POP3, RSS and Local Folders are recognized. Virtual or ambiguous
  targets and other providers (including Owl) are not supported in this build.
- The optional Single or Multi confirmation shows the Trash deletion scope.
  Recursive cleanup is on by default and permanently removes subfolders.
  Turn off **Empty Trash recursively** to remove only messages directly in
  Trash. The same setting applies to manual and scheduled runs. Timers still
  skip Trash with visible subfolders. IMAP may discover additional subfolders
  on the server. Importing a backup without this setting turns recursion off.
  Depending on account settings, deleting local messages can also remove
  originals on the source POP3 servers. Timers skip these cleanups.
- On manual runs, a missing Junk folder does not block separately selected
  operations. Busy IMAP Trash can wait up to 105 seconds before deletion.
  Normal Trash cleanup affects the contents at execution time.
- Junk children are preserved. On IMAP,
  single-folder compaction and account compaction before 161 can expunge
  server mail. These operations never run on a timer.
- Filter the Thunderbird error console by `Xpunge ESR:`. Logs include account
  IDs and folder paths. Redact them before sharing. A successful callback is
  not an independent check of server contents.
- On Yandex Mail, a manual Trash run returned IMAP error `0x80550021`.
  Subfolders can reappear after restart. Check server state before any new
  cleanup. A failure does not mean that no messages were deleted.

[fix]: https://www.thunderbird.net/en-US/thunderbird/153.9.0esr/releasenotes/

## Project guide

[Architecture](ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) ·
[Changes](CHANGELOG.md) · [Security](SECURITY.md)

Original authors: Theodore Tegos and John Bieling. See [license.txt](license.txt)
for the original MPL/GPL/LGPL options and credits. [NOTICE](NOTICE) covers
MPL 2.0 fork changes and third-party terms. This project is not an
official Xpunge update.
