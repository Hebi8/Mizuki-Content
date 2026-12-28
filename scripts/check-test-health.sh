#!/usr/bin/env bash
set -euo pipefail

# Mechanical test-suite & source-file health gate (non-increasing ratchet ceilings):
# 1. Production source files under studio/ (<= 1,200 LOC) must not exceed the default ceiling
#    or explicit non-increasing LEGACY_CEILINGS.
# 2. Test files under studio/tests/ (<= 1,500 LOC) must stay cohesive and behavioral.
# 3. Test filenames and test case names must not use Round*/Stage* fragment naming.
# 4. Tests under studio/tests/ must not readFileSync/readFile scan studio/lib/ or studio/public/.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

python3 - <<'PY'
from __future__ import annotations

import re
import sys
from pathlib import Path

MAX_PROD_FILE_LINES = 1200
MAX_TEST_FILE_LINES = 1500

# Non-increasing legacy ceiling for the shared studio stylesheet (all JS/MJS files strictly <= 1,200 LOC).
LEGACY_CEILINGS: dict[str, int] = {
    "studio/public/styles.css": 1300,
}

FRAGMENT_NAME_RE = re.compile(r"\b(?:Round|Stage)\s*[0-9]+\b", re.IGNORECASE)
TEST_DEF_RE = re.compile(r"\btest\s*\(\s*(['\"`])(.*?)\1", re.DOTALL)
READ_CALL_RE = re.compile(r"\b(?:readFileSync|readFile)\s*\(([^)]*)\)", re.DOTALL)
CEMENT_TARGET_RE = re.compile(
    r"(?:(?:studio[/\\])?(?:lib|public)[/\\]|(?:^|[,'"`\s(/\\])(?:lib|public|modules|server\.mjs)(?:[,'"`\s)/\\]|$)|\b(?:PUBLIC_DIR|MODULES_DIR|LIB_DIR)\b)"
)


def strip_js_comments(text: str) -> str:
    out: list[str] = []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if ch in ("'", '"', "`"):
            quote = ch
            out.append(ch)
            i += 1
            while i < n:
                c = text[i]
                out.append(c)
                if c == "\\" and i + 1 < n:
                    i += 1
                    out.append(text[i])
                    i += 1
                    continue
                if c == quote:
                    i += 1
                    break
                i += 1
            continue
        if ch == "/" and nxt == "/":
            i += 2
            while i < n and text[i] != "\n":
                i += 1
            continue
        if ch == "/" and nxt == "*":
            i += 2
            while i + 1 < n and not (text[i] == "*" and text[i + 1] == "/"):
                if text[i] == "\n":
                    out.append("\n")
                i += 1
            i += 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def count_lines(path: Path) -> int:
    with path.open("r", encoding="utf-8", errors="replace") as fp:
        return sum(1 for _ in fp)


failures: list[str] = []
studio_dir = Path("studio")

# 1. Production file-size ceilings
prod_checked = 0
for p in sorted(studio_dir.rglob("*")):
    if not p.is_file():
        continue
    if "node_modules" in p.parts or ".state" in p.parts or "tests" in p.parts:
        continue
    rel = p.as_posix()
    if p.suffix not in {".mjs", ".js"} and rel not in LEGACY_CEILINGS:
        continue
    prod_checked += 1
    lines = count_lines(p)
    ceiling = LEGACY_CEILINGS.get(rel, MAX_PROD_FILE_LINES)
    if lines > ceiling:
        failures.append(f"[oversized-prod] {rel}: {lines} > ceiling {ceiling}")

# 2. Test file-size ceilings, behavioral naming, and anti-cement source scans
test_dir = Path("studio/tests")
test_files = (
    sorted(p for p in test_dir.rglob("*.mjs") if p.is_file() and "node_modules" not in p.parts)
    if test_dir.exists()
    else []
)

fragment_hits: list[str] = []
cement_hits: list[str] = []

for p in test_files:
    rel = p.as_posix()
    lines = count_lines(p)
    if lines > MAX_TEST_FILE_LINES:
        failures.append(f"[oversized-test] {rel}: {lines} > ceiling {MAX_TEST_FILE_LINES}")

    if FRAGMENT_NAME_RE.search(p.name):
        fragment_hits.append(f"{rel}: filename matches Round*/Stage*")

    raw = p.read_text(encoding="utf-8", errors="replace")
    cleaned = strip_js_comments(raw)

    for m in TEST_DEF_RE.finditer(cleaned):
        title = m.group(2)
        if FRAGMENT_NAME_RE.search(title):
            lineno = cleaned.count("\n", 0, m.start()) + 1
            fragment_hits.append(f"{rel}:{lineno}: test title matches Round*/Stage*: {title[:80]}")

    for m in READ_CALL_RE.finditer(cleaned):
        args = m.group(1)
        if CEMENT_TARGET_RE.search(args):
            lineno = cleaned.count("\n", 0, m.start()) + 1
            cement_hits.append(f"{rel}:{lineno}: readFile/readFileSync targets studio/lib or studio/public")

if fragment_hits:
    failures.append(
        "[fragment-test-names] rename tests after observable behavior:\n  "
        + "\n  ".join(fragment_hits)
    )

if cement_hits:
    failures.append(
        "[cement-source-scan] do not scan studio/lib/ or studio/public/ source text in tests:\n  "
        + "\n  ".join(cement_hits)
    )

if failures:
    print("TEST HEALTH CHECK FAILED:", file=sys.stderr)
    for f in failures:
        print(f, file=sys.stderr)
    sys.exit(1)

print(
    f"check-test-health: OK "
    f"(prod_files={prod_checked}, test_files={len(test_files)}, "
    f"fragment_names=0, cement_scans=0, prod<={MAX_PROD_FILE_LINES}, test<={MAX_TEST_FILE_LINES})"
)
PY
