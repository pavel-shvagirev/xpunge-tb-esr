# Changelog

## Unreleased

- Add **Empty Trash recursively** (on by default). Turn it off to preserve
  subfolders and their contents. Timers still skip visibly nested Trash.

## 0.1.8 test build

- Restore the **MultiXpunge** toolbar action title. The extension name
  remains **Xpunge ESR**.

## 0.1.7 test build

- Add independent settings for the incomplete run badge and detailed console
  logging. Both default to on. Neither changes the saved run report.

## 0.1.6 test build

- Manual Trash cleanup now removes subfolders and their contents. Review
  existing selections before running. Junk cleanup remains non-recursive.
- Keep the optional initial confirmation only. No per-operation prompts.
- Trace native requests, inspected folders, callbacks and outcomes locally.

## 0.1.5 test build

- Continue manual work on resolved accounts without a Junk folder.
- Wait before the first manual IMAP Trash request, never after deletion.
- Offer direct-message deletion for nested IMAP Trash with explicit consent.
  Scheduled cleanup retains its previous restrictions.

## 0.1.4 test build

- Check local targets before requesting consent. Localize safety prompts.
- Explain skipped and deferred operations and export the last run as JSON.
- Release the options storage listener on page hide and update fork links.

## 0.1.3 test build

- Allow Thunderbird 153.0 and later without an upper limit. Monitor native
  signatures rather than failing the API watch solely on major version changes.

## 0.1.2 test build

- Align settings tables, schedules and buttons at different window widths.
- Use keyboard-accessible tabs and a native folder picker. Move the bounded
  run log and backup actions below the settings. Localize result labels.

## 0.1.1 test build

- Reject conflicting special roles including Queue. Defer busy implicit
  EXPUNGE without carrying prior consent across a wait.
- Invalidate stale scheduled work and fail closed on unresolved targets.
- Separate daily and interval schedules, refresh open timer switches and
  remove all selected compaction targets in both lists.
- Treat a synchronous native exception as failure even after a success callback.
  Require manual consent for POP3 and Local Folders cleanup.
- Invalidate timer runs across rapid toggles and refresh all open options
  pages after imports.
- Add regression tests and an independent Thunderbird API watch workflow.

## 0.1.0 test build

- Fork Xpunge 5.0.2 with a new ID and no legacy preference access.
- Target Thunderbird 153.9.0–162.x with version-specific native calls.
- Preserve callback errors, serialize jobs and bound IMAP waits.
- Protect subfolders and require consent for implicit IMAP expunge.
- Add local run results, settings backup, checks and reproducible XPI builds.
