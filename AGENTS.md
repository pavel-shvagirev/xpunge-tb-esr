# Agent contract

## Authority

- Never push, force-push, publish, create tags or bypass hooks. The owner
  pushes. Never set `XPUNGE_OWNER_PUSH` or use `--no-verify`.
- Commit only after explicit owner approval of the scope and message. Never
  amend, rewrite history, discard work or stage unrelated edits.
- Changing any Git setting, including hooksPath, remotes or identity, requires
  separate prior approval of the exact change. Do not alter global settings.
- Never write to GitHub, trigger CI or modify repository settings without
  explicit prior permission for that action. Local work is not permission.
- Stay inside this checkout. No system installs, services, live Thunderbird,
  profiles, credentials or mail. Use synthetic fixtures only.

## Development

- Read [architecture](ARCHITECTURE.md) and [workflow](CONTRIBUTING.md).
  Use English for code and docs unless the owner requests a translation.
- Use Conventional Commits. Write an imperative subject without a final period,
  separate the body with a blank line and keep every line within 80 columns.
- Add a regression test before changing destructive behavior. Preserve license
  notices, account boundaries and safe defaults. Never retry deletion, clear
  IMAP flags or assume a timeout cancels a native operation.
- Do not expand permissions or change version limits without approval.
- Run `make verify` and `make security` before handing off changes. Report
  failures, skipped checks and remaining risks. Mock tests do not establish
  Thunderbird compatibility. Manual testing belongs to the owner.
