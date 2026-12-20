SHELL := /bin/sh
export DENO_DIR := $(CURDIR)/.deno
export DENO_NO_UPDATE_CHECK := 1
JS := background.js api/Xpunge/implementation.js options/options.js \
      modules/folderPicker.mjs modules/i18n.mjs modules/menus.mjs \
      modules/preferences.mjs modules/xpunge.mjs tests

.PHONY: check lint test build verify security
check: lint test
	python3 -B tools/build.py
	git diff --check
	git diff --cached --check

lint:
	deno lint --no-config $(JS)
	ruff check --isolated --no-cache tools tests
	ruff format --isolated --no-cache --check tools tests
	shellcheck .githooks/*
	markdownlint-cli2 '*.md' '.github/**/*.md'
	python3 -B tools/docs.py

test:
	node --test --test-timeout=5000 tests/*.test.mjs
	python3 -B -m unittest discover -s tests

security:
	gitleaks dir --redact --no-banner .

build: check
	python3 -B tools/build.py --build

verify: build
	cd dist && shasum -a 256 -c *.xpi.sha256
