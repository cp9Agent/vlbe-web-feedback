# Backup and Rollback Procedure

## What exists after the import (2026-12-27)

| Item | Location | Notes |
|---|---|---|
| Original working tree archive | `backups/vlbe-emergent-original-src.zip` (16,889,554 bytes, sha256 `8748cde1…26d7`) | Full `/app` working tree without `node_modules`, `.git`, Expo caches, `__pycache__`, and without the temporary probe file. Includes `.env` files — **treat as sensitive, never share or push**. |
| Original git repo archive | `backups/vlbe-emergent-original-git.zip` (31,516,077 bytes, sha256 `bc3733af…2ca7`) | Original `.git` at branch `main`, commit `0373af1` + its real history (91 commits). |
| Git bundle of original history | `backups/vlbe-emergent-original.bundle` | Created with `git bundle create --all` from the imported repo. Restore with `git clone backups/vlbe-emergent-original.bundle`. |
| Baseline tag in this branch | `baseline/emergent-0373af1` | Points at original commit `0373af1` (tree of the last committed Emergent state, before the uncommitted working-tree edits). |
| Upstream ref in this branch | `refs/remotes/vlbe-upstream/main` | Fetched from the original repo history. |
| Import commit | first commit on the development branch | Contains the complete working tree at import (including the uncommitted iteration-107 edits) with secrets excluded via `.gitignore`. |
| Database backup | **Not made** | Production MongoDB is off-limits without your approval. No production data was read or changed. Local preview data in the Emergent pod was not modified either. |

The four git refs (`vlbe-upstream/main`, `baseline/emergent-0373af1`, development branch, `develop`) let you diff any change against the original code at any time:
`git diff baseline/emergent-0373af1..HEAD -- backend frontend`.

## Development branch

- All work in this chat is on the branch `freebuff/5e1e22a177fb5ff09866c158` (this chat's isolated branch).
- A local alias branch `develop` points at the same commit, to satisfy the "separate development branch" requirement for hand-off.
- `main`-like production branches are untouched. No push, no deploy was made.
- To port the work later: `git push origin freebuff/5e1e22a177fb5ff09866c158` (requires your approval) or cherry-pick commits into your own branch.

## Routine backup before every session / risky change

Run from the project root:

```bash
bash dev/backup.sh "short-note"
```

It creates `backups/backup-YYYYMMDD-HHMMSS-<note>.bundle` (all git refs, restored with `git clone` / `git fetch`) and, if needed, a source snapshot excluding `node_modules`, `.git`, caches and the transfer scratch dirs. Keep at most the last few per day; bundles are ~18 MB each.

## Rollback scenarios

### 1. Undo a bad change that was committed in this branch
```bash
git log --oneline -10                    # find the commit
git revert <commit>                      # safe: creates an inverse commit
```
Prefer `git revert`. Do **not** `git reset --hard` on shared branches; on this private branch it is allowed only for local uncommitted work.

### 2. Undo local uncommitted edits in one file
```bash
git restore path/to/file                 # discard local edits (asks nothing; know what you are doing)
```

### 3. Return to the exact imported baseline (no history loss)
```bash
git checkout baseline/emergent-0373af1 -- backend frontend
# or start a clean worktree:
git worktree add ../vlbe-baseline baseline/emergent-0373af1
```

### 4. Recover the original Emergent project from the archives
```bash
# full history:
git clone backups/vlbe-emergent-original.bundle restored-vlbe
# or just the files:
unzip backups/vlbe-emergent-original-src.zip -d restored-src
```
Then re-add the `.env` files from a safe secret store — they are inside the archive but must never be committed again.

### 5. Restore the remote Emergent IDE / production
- Not done in this session: no changes were made in the Emergent IDE project except temporary export files (`_vibe_src.zip`, `_vibe_git.zip`, `_probe.txt`) that were removed, and a temporary `keybindings.json` binding added in the IDE user settings that was reset.
- A production deploy/rollback is owned by you. Use the Emergent rollback/publish history (or the host's release rollback) and never run database migrations against production without explicit approval.

## Database safety rules for this project

1. Never point local tests at the hosted production MongoDB. `IS_PROD` is derived from `MONGO_URL`; production is any non-localhost URL. Tests may create/delete users — use a disposable local database name.
2. Take a `mongodump` snapshot before any schema/index change and keep it with the release record. Not run automatically.
3. New indexes must be idempotent and created through `INDEXES`/`ensure_indexes()` or guarded `create_index` calls, so startup keeps working when the index exists.
4. Never delete production collections to "reset" state. Use a new field with a safe default instead.
5. Object storage has no delete API (per PRD); soft-delete flags (`is_deleted`) are the only option there.

## Secrets handling

- `.env` files stay local and are git-ignored in this branch.
- `.emergent/stripped_env_names` contains variable **names only** (no values).
- If you store keys in Freebuff, use Settings → Project settings → Secrets, not files.
- Because the original repo tracked `.env` files, rotate any key that was ever in them (see `docs/SECURITY_AND_RISK_AUDIT.md` SEC-01) before going further.
