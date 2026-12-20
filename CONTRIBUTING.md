# Contributing

Use focused topic branches. Write English docs and comments. Include regression
coverage and explain any change to deletion scope, permissions or scheduling.

## Local checks

Use Make, Git, Python 3.11+, Node 24+, Deno 2, Ruff, ShellCheck,
markdownlint-cli2, Gitleaks 8 and `shasum`. Use a Git checkout: the docs
check uses the Git index. The extension bundles no npm or Python packages.
`make test` runs synthetic tests. `make check` adds lint and package checks.
`make security` scans the worktree with redaction. `make verify` builds and
checks every `*.xpi.sha256` in `dist/`. It replaces the archive and checksum
for the manifest version. Use a separate build directory if you need to
preserve a released copy. No target starts Thunderbird.

## Owner-controlled hooks

Review `.githooks/` first. Only the owner may authorize activation using
`git config --local core.hooksPath .githooks`. Check existing hooks first:
setting this replaces the active hook directory. Nothing installs automatically.

- Pre-commit rejects unstaged tracked edits, unsafe staged paths, oversized
  files, secrets, whitespace errors and failed checks. Review untracked files
  separately. CI builds from a clean checkout.
- Commit-msg requires Conventional Commits, e.g. `fix(imap): defer busy folders`.
  Use an imperative subject, no final period, a blank line before the body and
  at most 80 columns per line. Use `!` for breaking changes.
- Pre-push denies by default. Only the owner may set `XPUNGE_OWNER_PUSH=yes`
  for a single push. The hook rejects deletions and checks commit ancestry
  when updating refs. For `refs/tags/v*`, it also requires an annotated tag
  that passes `git verify-tag` locally. GitHub verifies signatures separately.
  These checks do not protect tags created in the web UI. Agents never push.

Only the owner authorizes commits and Git configuration changes, separately.
No agent may change anything on GitHub without explicit prior permission.
See [agent rules](AGENTS.md). Only the owner publishes releases.

## CI dependencies

Only the checks job installs tools from npm and PyPI. Review registry URLs,
versions and integrity hashes in `tools/checks/` before merging updates.
Keep npm manifests outside `.github/` so Dependabot can propose updates.
The KaTeX override addresses GHSA-238p-pmpm-9mq7 in the Markdown linter.
Remove it when the parent dependency supports a fixed version. Update Ruff's
Linux wheel hash with its version. Packaging runs on a separate clean runner.

## Release tags

Sign an annotated tag matching the manifest and changelog. Push it before
creating a release. In the release form select the existing tag; do not let
GitHub create a lightweight tag. Compare `git rev-parse refs/tags/vX.Y.Z`
with the unpeeled tag in `git ls-remote --tags origin refs/tags/vX.Y.Z`.
Wait for the tag build to pass before publishing.
