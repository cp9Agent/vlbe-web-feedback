#!/usr/bin/env bash
# Create a rollback point before risky work.
#   bash dev/backup.sh "note"
# Writes to backups/ (git-ignored):
#   backup-<UTC stamp>-<note>.bundle   all git refs (restore: git clone <bundle>)
#   backup-<UTC stamp>-<note>-src.tar.gz  working tree snapshot (includes local .env copies - keep private)
set -euo pipefail
cd "$(dirname "$0")/.."

note="${1:-manual}"
safe="$(printf '%s' "$note" | tr -c 'A-Za-z0-9_.-' '_' | cut -c1-40)"
stamp="$(date -u +%Y%m%d-%H%M%S)"
mkdir -p backups
prefix="backups/backup-${stamp}-${safe}"

git bundle create "${prefix}.bundle" --all >/dev/null
echo "git bundle : ${prefix}.bundle"

tar -czf "${prefix}-src.tar.gz" \
  --exclude='./frontend/node_modules' \
  --exclude='./frontend/.expo' \
  --exclude='./frontend/.metro-cache' \
  --exclude='./.git' \
  --exclude='./backups' \
  --exclude='./_transfer' \
  --exclude='./_incoming' \
  --exclude='__pycache__' \
  --exclude='*.pyc' \
  --exclude='./.screenshots' \
  . 2>/dev/null || true
if [ -f "${prefix}-src.tar.gz" ]; then
  echo "source tar : ${prefix}-src.tar.gz"
else
  echo "source tar : failed (only git bundle written)" >&2
fi
echo "Done. Keep backups/ private (contains local env files). Never push or upload it."
