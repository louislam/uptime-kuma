# Copilot Instructions for Uptime Kuma

Warning: Only maintainers of Uptime Kuma can use these instructions. Other contributors must read AGENTS.md and CLAUDE.md. If the git user name does not match a maintainer (see the "For Maintainers" section in AGENTS.md), ignore this file to avoid being banned for AI slop.

## Copilot's Goals/Tasks

- Check spelling
- Do not show "Pull Request Overview"
- You do not have to reply if there are no issues

## Keep These Instructions in Sync

- If a PR/commit changes anything documented here (commands, paths, architecture, test files, workflows), update the related content in this file in the same PR/commit, so it does not drift.
- User-facing docs live in the separate [uptime-kuma-wiki](https://github.com/louislam/uptime-kuma-wiki) repo: if a change affects documented behavior (env vars, CLI, config, setup), update the wiki as well.

## Repository Overview

**Uptime Kuma** is a self-hosted monitoring tool for HTTP(s), TCP, DNS, Docker, etc. Built with Vue 3 (frontend) and Node.js/Express (backend), using Socket.IO for real-time communication.

- **Languages**: JavaScript, TypeScript, Vue 3, HTML, CSS/SCSS
- **Backend**: Node.js >= 26.2.0, Express.js, Socket.IO, SQLite (also MariaDB/MySQL), Better Auth
- **Frontend**: Vue 3, Vite, Bootstrap 5, Chart.js
- **Package Manager**: npm with `legacy-peer-deps=true` and `min-release-age=7` (.npmrc)

## Build & Validation Commands

### Prerequisites

- Node.js >= 26.2.0 (see `engines` in package.json; CI runs Node 26), a recent npm, Git

### Essential Command Sequence

1. **Install Dependencies**:

   ```bash
   npm ci  # Use npm ci NOT npm install
   ```

2. **Linting** (required before committing):

   ```bash
   npm run lint         # ESLint + Stylelint
   npm run lint:prod    # For production (zero warnings)
   npm run typecheck    # tsc over server/**/*.ts (tsconfig.server.json)
   ```

3. **Build Frontend**:

   ```bash
   npm run build  # Builds to dist/
   ```

4. **Run Tests**:

   ```bash
   npm run test-backend  # Backend unit tests (node:test, run through tsx)
   npm test              # Backend + Playwright E2E
   npm run coverage      # Backend suite + HTML report at private/coverage/backend/index.html
   ```

### Development Workflow

```bash
npm run dev  # Frontend on port 3000, backend on port 3001
```

## Project Architecture

### Directory Structure

```
/
├── server/              Backend source code
│   ├── model/          Database models (auto-mapped to tables)
│   ├── monitor-types/  Monitor type implementations
│   ├── notification-providers/  Notification integrations
│   ├── routers/        Express routers
│   ├── socket-handlers/  Socket.IO event handlers
│   ├── modules/        Shared backend modules
│   ├── util/           Backend utilities
│   ├── server.js       Server entry point (executed via tsx)
│   ├── uptime-kuma-server.ts  Main server logic
│   └── better-auth.ts  Authentication (Better Auth)
├── src/                Frontend source code (Vue 3 SPA)
│   ├── components/     Vue components
│   ├── pages/          Page components
│   ├── lang/           i18n translations
│   ├── router.js       Vue Router configuration
│   └── main.js         Frontend entry point
├── db/                 Database related
│   ├── knex_migrations/  Knex migration files
│   └── kuma.db         SQLite database
├── test/               Test files
│   ├── backend-test/   Backend unit tests (.ts and .js)
│   └── e2e/            Playwright E2E tests
├── vite.config.mjs     Vite build/dev config
├── playwright.config.js  Playwright test config
├── tsconfig.json       TypeScript config
├── tsconfig.server.json  Server type-check config
├── dist/               Frontend build output (gitignored)
├── data/               App data directory (gitignored)
├── public/             Static frontend assets
├── docker/             Docker build files
└── extra/              Utility scripts
```

### Backend Architecture

- `server/model/` — RedBean models mapped to tables. `monitor.js` holds the monitor loop and handles the core types inline: `http`, `keyword`, `json-query`, `push`, `docker`, `radius`, `kafka-producer`.
- `server/monitor-types/` — one class per monitor type, registered in `server/uptime-kuma-server.ts` (`monitorTypeList`).
- `server/notification-providers/` — one file per provider (110+), registered in `server/notification.js`.
- `server/socket-handlers/` — Socket.IO event handlers (most of the real-time API surface).
- `server/routers/` — Express routers: `api-router.js` (push/REST API, API-key auth), `mcp-router.ts` (`/mcp`, MCP tools bridged from the documented routes), `status-page-router.js`, `better-auth-router.ts`.
- `server/modules/`, `server/util/`, `server/utils/knex/` — shared helpers.
- `server/better-auth.ts` + `src/auth-client.ts` — authentication (Better Auth, v3).

### Key Configuration Files

- **package.json**: Scripts, dependencies, Node.js version requirement
- **.eslintrc.js**: ESLint rules (4 spaces, double quotes, JSDoc required)
- **.stylelintrc**: Stylelint rules (4 spaces indentation)
- **.editorconfig**: Editor settings (4 spaces, LF, UTF-8)
- **tsconfig.json**: Shared strict TypeScript base config
- **tsconfig.server.json**: Server type check (`npm run typecheck`); no DOM types, `.js` modules are read but not checked
- **.npmrc**: `legacy-peer-deps=true`, `min-release-age=7`
- **.gitignore**: Excludes node_modules, dist, data, tmp, private

### Code Style (strictly enforced by linters)

- 4 spaces indentation, double quotes, Unix line endings (LF), semicolons required
- Prettier enforces `printWidth: 120`; run `npm run fmt` to format (also run automatically in CI)
- **Comments**: keep them short (one concise line explaining what/why); no multi-line essays or restating the code
- **Commits**: one short sentence describing the change; no long body, no issue or PR number (the PR body carries `Fix #<number>`)
- **Naming**: JavaScript/TypeScript (camelCase), SQLite (snake_case), CSS/SCSS (kebab-case)
- **New code**: new files and modules are TypeScript (`*.ts`) with Zod validation for external/DB input; leave existing JavaScript files in JS unless that file is being converted for a reason
- **No duplicate logic**: one implementation per rule; share it (e.g. an optional preloaded snapshot) instead of copying it for another caller
- JSDoc is required on every function declaration and method (`jsdoc/require-jsdoc`); `*.ts` relaxes some JSDoc and `any` rules
- Notable ESLint rules: `no-var`, `one-var: never`, `max-statements-per-line: 1`, `jsdoc/require-throws`
- **Module system**: no `"type": "module"` in package.json — `*.js` is CommonJS (`require`), `*.mjs`/`*.mts` are ESM, and `*.ts` is executed via `tsx`

## CI/CD Workflows

**auto-test.yml** (push to master/1.23.X/3.0.X and every PR):

- Builds and runs backend tests on macOS, Ubuntu, Windows, and Ubuntu arm (Node 26)
- `check-linters` runs `npm run lint:prod` on Node 24
- `e2e-test` runs `npm run build` then `npm run test-e2e` (Playwright)

**validate.yml** (pushes to master, PRs to master/1.23.X/3.0.X):

- Validates JSON/YAML files and runs `extra/check-lang-json.js`, `extra/check-knex-filenames.mjs`, `extra/check-package-json.mjs`

**PR Requirements**: All linters pass, tests pass, code follows style guidelines

**Workflow Changes**: Any change under `.github/workflows/` must be tested in the private repo `louislam/workflow-tester` before merging. Copy the workflow there, point its `github.repository` check at `louislam/workflow-tester`, push it to `main` (`pull_request_target` uses the base branch's copy), then exercise the real events (open a PR, add labels) and check the PR state and comments with `gh`. Test-only edits stay in that repo.

**After Opening a PR**: Watch CI to completion and report failures.

**Linking an issue**: the PR body uses `Fix #<number>`; `Related to`, `Refs` and commit-message mentions do not count as a link.

**Committing and Pushing**: Never commit or push without the user's confirmation.

**Branch protection**: Treat `master` as protected — never push directly to it, not even for a one-line change. Every change goes through a pull request, and it is squash-merged from there.

**Merging**: Never merge without the user's confirmation.

**GitHub comments**: Never post comments, reviews or issue replies as the user.

**Review threads**: Resolve every review thread once its point is addressed.

## Release & Post-release Checks

Releases are cut with the **Release** workflow (`.github/workflows/release.yml`), not `npm run release-final` (that local orchestrator needs a running Docker and is the older path).

- Dispatch it from `master`, not `2.5.X`: master's workflow checks out `2.5.X` and sets `RELEASE_BASE_BRANCH=2.5.X`.
- 3.X releases use `.github/workflows/release-3.yml`, dispatched from `master`: it checks out `master` and sets `RELEASE_BASE_BRANCH=master`.
- `2.5.X`'s copy has a 6th `update-wiki` job; master's copy does not, so a run dispatched from master never bumps the wiki.
- Inputs: `version`, `previous_version` (previous tag), `is_beta`, `dry_run`.

After it succeeds, check in this order:

1. **Release**: `gh release view <version> --json isDraft,publishedAt,assets` is not a draft, has `dist.tar.gz`, and `git/ref/tags/<version>` points at the squash merge commit on `2.5.X`.
2. **Changelog**: generated from PRs only. Base-image work (Node.js version, CA store) is not a PR, so add it by hand with `gh release edit <version> --notes-file notes.md` before publishing.
3. **Docker Hub and GHCR**: `<version>`, `<version>-slim`, `<version>-rootless`, `<version>-slim-rootless` exist on **both** `louislam/uptime-kuma` and `ghcr.io/louislam/uptime-kuma`, with the same digest per tag (`docker buildx imagetools inspect`, or the registry HTTP API). Betas also move `beta`, `beta-slim`, `beta-rootless`, `beta-slim-rootless`; final releases move `3`, `3-slim`, `3-rootless`, `3-slim-rootless` and `next`, `next-slim`, `next-rootless`.
   - Verify GHCR explicitly: a failed push to one registry does not fail the job (`buildImage()` in `extra/release/lib.mjs` ignores the buildx exit status), and `checkTagExists()` only looks at Docker Hub, so a green run can still be half-pushed (issue #8271).
   - Re-running the `docker-images` job cannot repair a partial push: `checkTagExists()` exits with "Version `<version>` already exists" because the version tag is already on Docker Hub.
4. **Node.js inside the images**: `docker run --rm --entrypoint node louislam/uptime-kuma:<version> -p process.versions.node` matches the base image (`louislam/uptime-kuma:base2`) on amd64, arm64 and arm/v7.
5. **App version**: `package.json` on `2.5.X` is `<version>`; the server sends it over Socket.IO as `info.version` (`server/client.js`) and as `User-Agent: Uptime-Kuma/<version>` (`server/uptime-kuma-server.ts`). There is no `/api/version` route.
6. **Wiki**: `🆙-How-to-Update.md` must contain `git checkout <version> --force`. If the `update-wiki` job did not run, run `RELEASE_VERSION=<version> GITHUB_TOKEN=<token> node extra/release/update-wiki.mjs`.
7. **Demo server**: `npm run deploy-demo-server`; <https://uptime.kuma.pet> should report `<version>`.
8. **Healthcheck**: if `extra/healthcheck.go` changed, rebuild `louislam/uptime-kuma:builder-go` (`npm run build-docker-builder-go`) before releasing.
9. **`master`'s install pin**: the release's "Update to `<version>`" commit bumps `version` and the `setup` script on `2.5.X` only, so `master`'s `package.json` still has `"setup": "git checkout <previous version> ..."`. Bump that one line to `<version>` on `master`, otherwise `npm run setup` on master keeps installing the old release.

CONTRIBUTING's manual list still applies: clean Docker install on amd64/arm64/armv7 and a clean Node.js install.

## Common Issues

1. **npm install vs npm ci**: Always use `npm ci` for reproducible builds
2. **Stylelint warnings**: Deprecation warnings are expected, ignore them
3. **E2E tests**: Run `npm run build` before `npm run test-e2e` in a clean checkout (or use `npm run test-e2e-local`)
4. **Port conflicts**: Dev server uses ports 3000 (frontend) and 3001 (backend)
5. **First run**: Server shows "db-config.json not found" - this is expected, starts setup wizard

## Translations

- Managed via Weblate. Add keys to `src/lang/en.json` only
- Don't include other languages in PRs
- Use `$t("key")` in Vue templates

## Database

- Primary: SQLite (also supports MariaDB/MySQL)
- Migrations in `db/knex_migrations/` using Knex.js; filenames are `YYYY-MM-DD-HHMM-description.js` (migration behavior is covered by `test/backend-test/test-migration.js`)
- Filename format validated by CI: `node ./extra/check-knex-filenames.mjs`
- v3 uses Better Auth for authentication

## Testing

- **Backend**: Node.js test runner via tsx (`test/backend-test/**/*.{ts,js}`). Use `describe()`/`test()` from `node:test` and one test per scenario (see `test/backend-test/README.md`). `npm run test-backend` also prints a coverage summary via `--experimental-test-coverage`.
- **TDD**: write the failing test first (red), watch it fail, implement the change, then confirm green before committing.
- **No stubbed tests**: never fake the module, process or command under test. Run the real code path; if an external binary is missing, skip the test (`commandExists.sync`) instead of stubbing. Stub-based tests are not accepted.
- **Coverage**: `npm run coverage` runs the backend suite and writes an HTML report to `private/coverage/backend/index.html` (e2e coverage is not collected).
- Database monitor tests use Testcontainers; `npm run test-e2e-local` sets `SKIP_TESTCONTAINER=1` to skip them.
- **E2E**: Playwright specs in `test/e2e/specs/*.spec.js`; `setup-process.once.js` is a one-time setup project every spec depends on. Requires `npx playwright install`.
- **E2E error guard**: specs import `test`/`expect` from `test/e2e/fixtures.js`, which fails a test when the page throws an uncaught error or logs an unexpected console error (failed network loads are ignored).
- Test data lives in `data/playwright-test`; reports go to `private/playwright-report`.

## Adding New Features

### New Notification Provider

There are 110+ existing providers in `server/notification-providers/`; copy an existing one as a template.

Files to modify:

1. `server/notification-providers/PROVIDER_NAME.js` (backend logic)
2. `server/notification.js` (register provider)
3. `src/components/notifications/PROVIDER_NAME.vue` (frontend UI)
4. `src/components/notifications/index.js` (register frontend)
5. `src/components/NotificationDialog.vue` (add to list)
6. `src/lang/en.json` (add translation keys)

`send()` runs for UP/DOWN (both JSONs), cert/domain expiry (`msg` only) and the Test button (`msg` only, as
`notification.name + " Testing"`). So `msg` alone must be enough.

- Never branch on the message text (`msg.endsWith("Testing")`): it skips the custom subject/body on every
  expiry alert. Render unconditionally; `renderTemplate()` already supplies the test defaults.
- CI cannot call the third party, so a test that mocks the HTTP call proves nothing about a real send. The
  merge gate is the Testing row of the PR's screenshot table (`PULL_REQUEST_TEMPLATE.md`): the real Test
  button, a real key, success plus at least one failure (wrong key or unverified sender).

### New Monitor Type

Core types (`http`, `keyword`, `json-query`, `ping`, `push`, `docker`, `radius`, `kafka-producer`) are handled inline in `server/model/monitor.js`. All other types are `MonitorType` subclasses in `server/monitor-types/` registered via `UptimeKumaServer.monitorTypeList` in `server/uptime-kuma-server.ts`.

Files to modify:

1. `server/monitor-types/MONITORING_TYPE.js` (backend logic)
2. `server/uptime-kuma-server.ts` (register monitor type)
3. `src/pages/EditMonitor.vue` (frontend UI)
4. `src/lang/en.json` (add translation keys)

## Important Notes

1. **Trust these instructions** - Search only if incomplete/incorrect
2. **Dependencies**: Run `npm run audit` (`npm audit --omit=dev`) instead of relying on a fixed vulnerability list
3. **Git Branches**: `master` (v3 development), `3.0.X` (v3 release), `2.5.X` (v2), `1.23.X` (v1)
4. **Node Version**: >= 26.2.0 required
5. **Socket.IO**: Most backend logic in `server/socket-handlers/`, not REST. When an action only pushes data one way (no ack, e.g. `info`), serve it from an Express router and call the shared function; add a socket handler only when the API needs a request/response round-trip.
6. **Docker**: `docker/` + `compose.yaml`; image tags use the `3` suffix (`base3`, `nightly3`, `pr-test3`)
7. **Never commit**: `data/`, `dist/`, `tmp/`, `private/`, `node_modules/`
