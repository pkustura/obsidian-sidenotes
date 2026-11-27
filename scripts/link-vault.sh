#!/usr/bin/env bash
# Symlink the built plugin files into the test vault. Safe to re-run.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$ROOT/test-vault/.obsidian/plugins/sidenotes"

mkdir -p "$DEST"
for f in main.js manifest.json styles.css; do
  ln -sfn "$ROOT/$f" "$DEST/$f"
done
echo "Linked plugin files into $DEST"
