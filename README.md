# Xpunge ESR

![Status](https://img.shields.io/badge/status-test_build-orange)
![Thunderbird target](https://img.shields.io/badge/Thunderbird-153.0%2B-1373d9)
[![Build XPI](https://github.com/pavel-shvagirev/xpunge-tb-esr/actions/workflows/build.yml/badge.svg)](https://github.com/pavel-shvagirev/xpunge-tb-esr/actions/workflows/build.yml)
[![License](https://img.shields.io/badge/fork_changes-MPL_2.0-blue)](NOTICE)

Empty Junk and Trash or compact selected folders across Thunderbird accounts.
Run from the folder pane, toolbar or a schedule. This is an independent fork of
[Xpunge 5.0.2](https://github.com/theodore-tegos/xpunge-tb).

> [!WARNING]
> **Test build.** Emptying folders permanently deletes mail. Use a disposable
> profile with synthetic messages. The version badge is a target, not proof of
> client testing. Do not run two cleanup add-ons together.

## Install a test build

Download the `.xpi` and matching `.xpi.sha256` from the same
[GitHub release](https://github.com/pavel-shvagirev/xpunge-tb-esr/releases).
In the download directory, run `shasum -a 256 -c xpunge-esr-0.1.9.xpi.sha256`
for version 0.1.9. Stop on any mismatch. GitHub's source archives are not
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
   console logging changes apply on the next run. Both default to on.

No targets or timers are selected initially. Scheduled jobs do not prompt.
Backups contain folder IDs: keep them private. Import accepts this fork's JSON
format only, disables timers and restores confirmation prompts. Upstream
settings are not read. Recheck targets after account changes.

## Compatibility and limits

- Installation starts at Thunderbird 153.0 with no upper limit. Later versions
  use the latest known API contract, not a guarantee of compatibility.
  Use current patches: [153.9.0 ESR][fix] fixed an IMAP deletion bug affecting
  Trash folders with non-ASCII names.
- IMAP, POP3, RSS and Local Folders are recognized. Virtual or ambiguous
  targets and other providers (including Owl) are not supported in this build.
- Only the optional initial Single or Multi prompt remains. Manual Trash
  cleanup permanently removes subfolders and their contents by default.
  Turn off **Empty Trash recursively** to remove only messages directly in
  Trash. This applies to all accounts. Importing a backup without this
  preference restores the default. Check your selections before running.
  Depending on account settings, deleting local messages can also remove
  originals on the source POP3 servers. Timers skip these cleanups.
- On manual runs, a missing Junk folder does not block separately selected
  operations. Busy IMAP Trash can wait up to 105 seconds before deletion.
  Normal Trash cleanup affects the contents at execution time.
- Junk children are preserved. Timers skip visibly nested Trash. On IMAP,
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

[Architecture](ARCHITECTURE.md) · [Plan](docs/PLAN.md) ·
[Testing](docs/TESTING.md) · [Releases](docs/RELEASE.md) ·
[Changes](CHANGELOG.md) · [Security](SECURITY.md)

Original authors: Theodore Tegos and John Bieling. See [license.txt](license.txt)
for upstream terms and credits, and [NOTICE](NOTICE) for fork and third-party
terms. This project is not an official Xpunge update.
