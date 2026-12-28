SHELL := /usr/bin/env bash
.PHONY: check test check-test-health check-privacy check-attribution

BASE ?= origin/master
TIP ?= HEAD

check: check-privacy check-test-health check-attribution test

test:
	npm --prefix studio test

check-test-health:
	@bash scripts/check-test-health.sh

check-privacy:
	@bash scripts/check-privacy.sh

check-attribution:
	@python3 scripts/check-attribution.py "$(BASE)" "$(TIP)"
