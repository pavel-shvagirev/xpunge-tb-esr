# What changed since Xpunge 5.0.2

An IMAP delete callback tells us the local request completed. It does not
prove the server has caught up. Upstream immediately called `compactAll` and
rejected without passing its error code. Thunderbird deliberately blocks
compaction during pending IMAP work. A batch may already have compacted other
folders. See [Bug 1977840, comments 12–13](https://bugzilla.mozilla.org/show_bug.cgi?id=1977840#c12).

## Request path

1. `background.js` and `modules/menus.mjs` call `modules/xpunge.mjs`. A single
   in-memory gate covers prompts, scheduling and execution. A concurrent request
   returns busy instead of queuing another cleanup.
2. `modules/preferences.mjs` takes a storage snapshot, deduplicates IDs and
   resolves only the active plan. Missing targets stop it. Backup import checks
   references and resets unattended execution. The new ID isolates settings;
   the extension does not read or modify legacy preferences.
3. The runner executes Junk, Trash, then compaction. An incomplete operation
   skips subsequent work for that account. A timeout stops the run. On manual
   runs only, a resolved account without a Junk folder gets `notApplicable`:
   Trash and compaction remain independent selections. Missing IDs still stop
   the plan. Missing Trash and failures still block the account.
   A whole-account target supersedes individual folders on the same account.
4. `api/Xpunge/implementation.js` is the only privileged entry point. It
   rejects ambiguous targets instead of expanding a unified folder across
   accounts. Junk deletion uses a snapshot, not recursive folder removal.
   Recursive non-IMAP Trash uses the native no-listener path; success means
   the call returned, not independent verification of disk contents. Direct
   Trash and Junk deletion use `deleteMessages` with a listener unless the
   message snapshot is empty.
5. Options pages apply list edits to the latest saved IDs under a Web Lock
   per list. A failed save shows a warning and attempts to reload the saved
   value. Import does not take these locks. It validates recognized fields,
   resolves each distinct ID once and requires roots for account lists. One
   storage write sets both revisions and the settings. Open pages reload on
   import. Native checks still decide whether a target can be used.
6. The options page shows the latest run, not a permanent activity log. No
   message bodies or subjects are stored in results.

## Compaction is not always local

The public folders API lacks a compaction method. Keep the Experiment small
and review `nsIMsgFolder.idl` on each upgrade. `interactive` distinguishes
manual runs from timers. Only the configurable initial prompt remains.

| Native call | Account compaction | IMAP behavior |
| --- | --- | --- |
| [153–160][esr] | `listener, null` | May expunge; manual runs only |
| [161][v161] | `listener, null, false` | Local only |
| [162+][v162] | `listener, interactive, false` | Local only |

[esr]: https://hg.mozilla.org/releases/comm-esr153/raw-file/tip/mailnews/base/public/nsIMsgFolder.idl
[v161]: https://hg.mozilla.org/releases/comm-release/raw-file/THUNDERBIRD_161_0_RELEASE/mailnews/base/public/nsIMsgFolder.idl
[v162]: https://hg.mozilla.org/releases/comm-release/raw-file/THUNDERBIRD_162_0_RELEASE/mailnews/base/public/nsIMsgFolder.idl

Single-folder IMAP compaction may expunge even on 162. It is never scheduled.
Implicit EXPUNGE has no separate dialog. Never retry a blocked native call
that may expunge. Busy targets require a fresh manual request. See [Recovery](#recovery).

## Scheduling

`background.js` resets `startup` and `lastIntervalRun` on each load, but
retains `lastDailySlot`. A one-minute alarm checks both schedules. A busy
runner drops that tick. When both are due, one run consumes both deadlines.
The extension saves due times before reporting missing IDs or dispatching
work, not after successful completion. A failed run can consume a slot.
The runner compares timer settings after folder
lookup and before each operation. Changes cancel remaining work, not calls
already sent to Thunderbird. This is not an atomic server-side transaction.

## Manual IMAP Trash

Before the first deletion, wait for pending Trash operations using the bounded
delays below. Recheck connectivity, account root, folder identity and role
after each wait. A normal empty operation covers the contents at dispatch,
including messages received during the wait. Never retry a submitted delete.
With recursion off, delete only a snapshot of direct messages and report
`topOnly` on success. Never call `emptyTrash` in this mode, even if the local
tree has no children. With recursion on (default), check the visible subtree
for foreign, virtual, special, cyclic or pending
folders. Delegate recursion to one native `emptyTrash` call. IMAP can discover
additional server folders beyond the local tree. Timers do not wait for Trash
and skip it when children are visible.

When enabled, logs identify the account, path, request and elapsed time.
A child inspection is not a deletion receipt. `dispatch` precedes the call;
`callback` records its status and `returned` indicates a non-listener return.
The final `result` accounts for synchronous exceptions after early callbacks.

## Recovery

`OfflineEvents` is a hint. Wait for `FolderFlag` changes on this target or a
bounded delay (15, 30, 60 seconds). Recheck state and trust the native result:
`0x80550025` means deferred, not success. Retry only safe compaction. Never
clear flags, replay deletion or assume the failed folder was Junk. After the
budget expires leave work for a later request. Offline requests do not start
IMAP operations. A 120-second callback timeout is not cancellation: the native
gate remains closed until a late callback or extension shutdown. No jobs are
persisted for automatic replay on restart.
