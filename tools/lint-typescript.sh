#!/bin/sh
# Biome exits 0 on info diagnostics, but the "TypeScript lint" rule fails on any diagnostic.
set -eu

findings=$(git ls-files -z --cached --others --exclude-standard '*.ts' '*.tsx' '*.mts' '*.cts' '*.js' '*.jsx' '*.mjs' '*.cjs' |
  xargs -0 -r sh -c 'for f; do [ ! -e "$f" ] || printf "%s\\0" "$f"; done' _ |
  xargs -0 -r biome lint --config-path=biome.jsonc --vcs-enabled=false --max-diagnostics=none --reporter=github --)

if [ -n "$findings" ]; then
  printf '%s\n' "$findings" >&2
  exit 1
fi
