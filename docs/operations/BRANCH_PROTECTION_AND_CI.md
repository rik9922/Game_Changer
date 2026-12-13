# Branch Protection & Continuous Integration Policy (`main`)

**Repository:** `https://github.com/rik9922/Game_Changer`  
**Verified Status at `P31`:** `main` currently has **no remote branch protection enabled** (`gh api repos/rik9922/Game_Changer/branches/main/protection` returned `HTTP 404: Branch not protected`). Because repository settings require admin authorization, no remote permissions were altered automatically in `P31`.

---

## 1. Automated CI Checks (`.github/workflows/ci.yml`)

Every `push` to `main` and `pull_request` targeting `main` executes two mandatory jobs without `continue-on-error` bypasses:

1. **`node-and-postgres`** (`ubuntu-latest` + `postgres:17` service):
   - Provisions Python 3.12 runtime (`.venv`) from `uv.lock` (`uv sync --locked --no-dev`) so Node/API integration tests invoking `.venv/bin/python` execute cleanly.
   - Installs JS/TS workspace dependencies via `pnpm install --frozen-lockfile` governed by `pnpm-workspace.yaml` `allowBuilds` (`@biomejs/biome` and `esbuild` only).
   - Executes `pnpm lint && pnpm format:check`.
   - Executes `pnpm build && pnpm typecheck` across all workspaces.
   - Executes clean `pnpm db:migrate && pnpm db:status` against Postgres 17.
   - Executes `pnpm test` (`@camera-intel/api-contracts`, `@camera-intel/web`, `@camera-intel/api`).
   - Executes `pnpm audit --prod`.

2. **`python-and-security`** (`ubuntu-latest`):
   - Provisions full `.venv` (`uv sync --locked --dev`) using `uv.lock` caching.
   - Executes `.venv/bin/ruff check services/vision_worker tests/python` and `ruff format --check`.
   - Executes `.venv/bin/pyright`.
   - Executes `.venv/bin/pytest`.
   - Executes `.venv/bin/bandit -r services/vision_worker -ll -q` and `.venv/bin/pip-audit --local`.
   - Executes `gitleaks/gitleaks-action@v2` across full Git history (`fetch-depth: 0`).

---

## 2. Recommended GitHub Branch Protection Settings (`Owner Action`)

Before releasing `v1.0.0-local` or accepting external contributions on `main`, apply the following settings in **GitHub Repository Settings → Branches → Add branch protection rule (`main`)**:

- [x] **Require a pull request before merging** (at least `1` approval; dismiss stale approvals on new commits).
- [x] **Require status checks to pass before merging**:
  - Select **`node-and-postgres`**
  - Select **`python-and-security`**
  - Enable **"Require branches to be up to date before merging"**.
- [x] **Do not allow bypassing the above settings** (enforce for administrators once validated).
- [x] **Block force pushes** and **Do not allow deletions** on `main`.
- [x] **No unverified release promotion:** Only tag or promote commits where both required CI checks pass green and local `just security-full` + `upgrade.sh` evidence is recorded.
