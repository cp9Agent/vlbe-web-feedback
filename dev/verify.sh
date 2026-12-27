#!/usr/bin/env bash
# Offline verification for the VlBΞ development branch.
# Runs the checks that do not need MongoDB, third-party keys or installed node_modules.
# Exit code 0 = all executed checks passed.
set -u
cd "$(dirname "$0")/.."

fail=0
ok()   { printf 'PASS  %s\n' "$1"; }
bad()  { printf 'FAIL  %s\n' "$1"; fail=1; }
skip() { printf 'SKIP  %s\n' "$1"; }

# 1. Python syntax (backend)
if python3 -m py_compile backend/server.py backend/integrations.py backend/gift_media.py backend/jev.py 2>/dev/null; then
  ok "python compile: backend/*.py"
else
  bad "python compile: backend/*.py"
fi
find backend -name '__pycache__' -type d -prune -exec rm -rf {} + 2>/dev/null

# 2. Shell syntax of helper scripts
for f in dev/*.sh .emergent/cron/*.sh frontend/scripts/*.sh; do
  [ -f "$f" ] || continue
  if bash -n "$f" 2>/dev/null; then :; else bad "bash -n $f"; fi
done
ok "bash syntax: helper scripts"

# 3. JSON files parse
python3 - <<'PY'
import json, sys
files = ["frontend/app.json", "design_guidelines.json", "frontend/src/i18n/strings.json", "frontend/package.json"]
bad = False
for f in files:
    try:
        with open(f) as fh:
            json.load(fh)
    except Exception as e:
        print("FAIL  json:", f, e); bad = True
print("FAIL  json files" if bad else "PASS  json files: app.json, design_guidelines.json, strings.json, package.json")
sys.exit(1 if bad else 0)
PY
[ $? -eq 0 ] || fail=1

# 4. Route inventory sanity (fastapi decorators)
count=$(grep -cE '^\s*@(api|app)\.(get|post|put|delete|patch|head)\("' backend/server.py)
if [ "$count" -ge 300 ]; then ok "route index: $count route decorators in backend/server.py"; else bad "route index: only $count route decorators"; fi

# 5. Secrets must not be staged or committed in this branch
if git ls-files --error-unmatch backend/.env >/dev/null 2>&1 || git ls-files --error-unmatch frontend/.env >/dev/null 2>&1; then
  bad "secrets: .env files are tracked in git"
else
  ok "secrets: .env files are not tracked"
fi
if git diff --cached --name-only | grep -qE '(^|/)\.env($|\.)'; then bad "secrets: staged .env file"; else ok "secrets: no staged .env file"; fi

# 6. Key source files exist
missing=0
for f in backend/server.py backend/integrations.py frontend/app.json frontend/src/api.ts frontend/src/theme.ts docs/ARCHITECTURE.md docs/FEATURES.md docs/API_ROUTES.md docs/SECURITY_AND_RISK_AUDIT.md docs/DEV_ENVIRONMENT.md docs/BACKUP_ROLLBACK.md; do
  [ -f "$f" ] || { bad "missing $f"; missing=1; }
done
[ "$missing" -eq 0 ] && ok "required project files present"

# 7. Frontend typecheck (only if dependencies are installed)
if [ -d frontend/node_modules ] && command -v yarn >/dev/null 2>&1; then
  if (cd frontend && yarn tsc --noEmit >/tmp/vlbe_tsc.log 2>&1); then ok "frontend tsc --noEmit"; else bad "frontend tsc --noEmit (see /tmp/vlbe_tsc.log)"; fi
else
  skip "frontend tsc --noEmit (frontend/node_modules or yarn missing)"
fi

# 8. Backend runtime import (only if dependency environment exists)
if python3 -c "import fastapi, motor, pymongo, jwt, pwdlib, httpx, dotenv" 2>/dev/null; then
  if (cd backend && python3 -c "import server" >/tmp/vlbe_import.log 2>&1); then ok "backend import server"; else bad "backend import server (see /tmp/vlbe_import.log)"; fi
else
  skip "backend import server (Python deps not installed here)"
fi

echo
if [ "$fail" -eq 0 ]; then echo "VERIFY: OK"; else echo "VERIFY: FAILED"; fi
exit $fail
