# Local development: check here, let GitHub confirm

The loop:

1. Develop and test in your own worktree. While editing, run `npm run verify:quick` (about 10 s).
2. Before you hand the work over, run `npm run verify`. It runs on this computer what GitHub would run for the files you changed.
3. Commit locally as often as you like. A local commit is a checkpoint, nobody sees it.
4. Push **one finished batch** that passed `npm run verify`, and open a draft pull request.
5. GitHub's checks run on the pull request as the second, independent check (a clean machine, a clean install, Linux, the exact lock files).
6. The owner approves and merges. Nothing here merges or deploys.

Pushing a branch that fails what `npm run verify` would have caught costs a CI run and a round trip. Pushing after it passed means CI should only confirm.

## Commands

| When | Command | What it does |
| --- | --- | --- |
| Editing | `npm run verify:quick` | Incremental `tsc`, oxlint on the changed files, `vitest related` for the changed files. Referee app: its `npm run check`. |
| Editing, one file | `npx vitest run src/path/File.test.tsx` | One test file (3 to 6 s). |
| Before pushing | `npm run verify` | Compares with `origin/main` (committed, edited and new files). Web changes: typecheck, lint, all tests, `vite build`. Referee changes: `npm run check` and `expo export` in `apps/referee`. Prints a timing table and hints. |
| Another base | `npm run verify -- --base HEAD~3` | Compare with another commit. |
| Look first | `npm run verify -- --plan` | Say what would run, run nothing. |
| Everything | `npm run verify -- --all` | Ignore the diff. |

`verify` exits with 1 on the first failing step and prints the end of its output. It needs `npm ci` done in the root (and in `apps/referee` for referee changes). Every step runs against the test project only: it always sets the same dummy `VITE_SUPABASE_*` values as `ci.yml` (they win over a worktree's `.env`, which points at production), and it never passes on `SUPABASE_*`, `ZURICH_*`, push, service-role, database-URL or API-key variables from your shell, even after `.env.zurich.local` was sourced. Nothing it runs can reach a real database.

What it decides, and where that comes from:

- **Web checks** run when any file changed outside `apps/`, `docs/` and `*.md` (GitHub's web job runs on every pull request, so this is the same or narrower only for documents).
- **Referee checks** run when a file matches the `paths:` list at the top of `.github/workflows/referee.yml` (the app itself plus the web files its parity tests load). The script reads that list from the workflow, it does not copy it.
- **Native build advisable** uses the rule of the "Are the native builds needed?" step of `referee.yml`: any change under `apps/referee` except `src`, `tests`, `docs`, `*.md`, `index.ts`, `scripts/*.ts` and `.oxlintrc.json`, or a change of the workflow. The exclusions are read from the workflow too. `scripts/verify.test.ts` runs against the real workflow file, so if someone reshapes those steps the test fails instead of the script quietly checking less.
- **DB stack test advisable** is printed for changes in `supabase/migrations`, `supabase/tests`, `supabase/config.toml`, `scripts/score-from-events`, `scripts/outboxRealServer.mjs` and `scripts/rehearse.sh`.

The script never starts Gradle, Xcode, Docker or Supabase.

## Native builds

iOS compiles only on GitHub (a macOS runner). Android can be built locally for the emulator when `verify` says a native build is advisable: copy `apps/referee` to a work folder outside the repository and run `gradlew app:assembleRelease -PreactNativeArchitectures=x86_64` there. With a warm Gradle cache that takes about a minute (GitHub's arm64 release build takes about 8 minutes). It is advisable, not required: GitHub builds both when native files change, and that run is the one that counts. Details of the Android emulator workspace are in the project notes, not here.

## Database changes

Migrations and database rules tests (`supabase/tests/tenancy.test.sql`) need a Postgres. Never test them against the production project. Two safe ways:

- `bash scripts/rehearse.sh` rehearses pending migrations and the rules tests in one transaction that always rolls back (it reads the linked project, so it is the owner's decision when to use it).
- A disposable local Supabase stack: copy `supabase/` to a temporary folder with its own `project_id` and free ports, add a local-only migration that inserts the legacy admin user before `20261006000001_tenancy_schema.sql`, and start it with `supabase start -x studio,imgproxy,mailpit,inbucket,logflare,vector,edge-runtime,realtime,supavisor,postgres-meta`. This needs Docker Desktop, which also starts the other Supabase project on this computer. Start Docker only when a database change needs it, and stop it afterwards.

## Timings

Measured on the development computer (Windows 11, 8 logical CPUs, 32 GB, Node 24.15, npm 11.12) on 2026-12-07 with other work running on the computer at the same time (CPU use 50 to 100 %), so the local test times are inflated. GitHub numbers are from successful runs of the same day and the day before (`ubuntu-latest`).

| Step | Local | GitHub |
| --- | --- | --- |
| `npm ci` (root) | 30 s | 4 to 6 s (cached) |
| `npm ci` (`apps/referee`) | 102 s | 7 to 8 s |
| `tsc -b` + scripts, cold | 4.3 s + 3.1 s | 1 s |
| `tsc -b`, second run | 4 to 6 s | |
| `npm run lint` | 1.7 s | 0 to 1 s |
| All tests (`vitest run`, 167 files, 1799 tests) | 220 to 314 s | 74 to 111 s |
| `vite build` | 8 to 17 s | 3 to 5 s |
| `npm run build` (typecheck + lint + vite) | 25 s | 3 to 5 s (vite only) |
| Referee `npm run check` | 17 s | 6 s |
| `expo export` (Android + iOS) | 29 s | 18 to 19 s |
| Whole web job | about 6 min | 89 to 133 s |
| Whole referee quick job | about 2.5 min (with `npm ci`) | 42 to 46 s |
| Android release build (arm64) | about 1 min for x86_64 with a warm cache | 463 to 481 s |
| iOS compile | not possible | 297 s compile, 440 s job |
| One test file | 3 to 6 s | |
| `vitest related <file>` | 6 s to 44 s, depending on how many files import it | |
| `verify:quick` for 3 changed files | 9 s | |

Reading the table:

- Type checking and lint are nearly free anywhere (TypeScript 7 and oxlint are native). The time is in the tests, and in them mostly in creating a jsdom environment for each of the 167 test files (about two thirds of the time, according to vitest's own report). A faster test setup (for example vitest `pool: 'vmThreads'` or the CI branch's sharding on GitHub) would help GitHub and this computer alike; that is a change to the test configuration and is not made here.
- GitHub is faster than this computer for the full web job, so the reason to run `verify` first is not the time of one run. It is to avoid failed round trips (push, wait, read the log, fix, push again) and to keep CI as a confirmation. Locally, `verify:quick` and one test file are much faster than waiting for CI.
- Two tests, `NewSessionDialog.test.tsx` and `SchedulePage.test.tsx`, can hit vitest's 5 s timeout when the computer is loaded. Check the load and run the file alone (`npx vitest run <file>`) before calling it a regression; `verify` prints that hint when it sees a timeout.
- `vitest run --changed origin/main` exits with code 1 when nothing changed ("no tests"), so `verify:quick` uses `vitest related` with an explicit file list.

## What must stay on GitHub

Local checks are for speed. These stay on GitHub because only GitHub gives an independent, clean result and a record the owner can see:

- **The web job** (typecheck, lint, tests, build) on every pull request: a clean checkout and a clean `npm ci` from the lock file on Linux. It proves the result does not depend on this computer's files, `.env`, caches or Windows paths.
- **The referee job** (`npm run check`, `expo export`) when its paths change, for the same reason, and because its tests read web files in a fresh checkout.
- **The native Android and iOS builds** when native files change. iOS cannot be built here at all; the Android build here is x86_64 for the emulator, GitHub's is the arm64 release build with its APK checks.
- **Vercel Preview** for browser acceptance: the real deployed build, in a real browser, with the preview's environment.
- **Owner approval**. Nothing merges or deploys without it, and local checks never replace review.
- The workflows and required checks themselves: they are not changed by `verify`, and a change to a workflow can only be tested on GitHub.
