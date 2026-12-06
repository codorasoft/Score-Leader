# Score Leader mobile app: roadmap from the referee demo to the full product

Written on 2026-12-06. **A plan only. Nothing in it is approved or started.**
The audit, the parity matrix and the architecture behind it are in [2026-12-06-full-mobile-app-design.md](../specs/2026-12-06-full-mobile-app-design.md) ("the design").
The match screen's own detailed plan is [`apps/referee/docs/readiness.md`](../../../apps/referee/docs/readiness.md) ("readiness"); it becomes the **match track** here and is not repeated.

## How the order was chosen

1. **Foundation first.** Today the app has no network, no real account, one line of navigation and no access to the web's rules except in tests. Every feature needs all four, so they come first, once.
2. **Then reading, then writing.** Read-only screens (public pages, stats, the admin's bookings) are useful at once, have no write risk, and exercise the shared rules and data layer.
3. **Admin writes that need no backend change** come next. The web already does them online through RLS and RPCs, and the app does the same.
4. **The live match runs as its own lane alongside.** It is not first: real match writes are blocked on #96 and the sync design anyway. Its local work (readiness batches A to D) continues in parallel and is never sent.
5. **Production changes come last, and each is a separate approval.** These are native push and real match writes.

Sizes: **S** is under 150 changed lines, **M** is 150-400, **L** is more. Models are the current Claude family: **Opus 5.5** for permanent formats, data integrity and architecture; **Sonnet 5.5** for screens over existing rules; **Haiku 5.5** for mechanical moves.

## Phase 0: now (owner actions, no new product code)

| # | What | Who | Notes |
| --- | --- | --- | --- |
| 0.1 | Review **#102 (swap)** and **#103 (cards)**. Both are drafts with green checks and emulator acceptance to be posted. Merge one; the other then needs `main` merged in (same screen files and word lists) | Owner; Sonnet 5.5 low for the merge of `main` | #103 carries two decisions: suspensions in wall-clock time, and the Arabic "2 دقيقة". Keep it in draft until those are accepted |
| 0.2 | **#98 stays a draft.** R1 runs only with the owner's explicit consent for each level. No recogniser is chosen | Owner | See "The drafts" below |
| 0.3 | **#96 is not touched** until the two-week watch of #95 (from 2026-12-05, so **2026-12-19 at the earliest**) and the owner's decision | — | The census and the Postgres log are checked as the issue says |
| 0.4 | This plan: review and answer D1-D10 of the design | Owner | Docs-only draft PR |

## Phase 1: foundation

| # | Features | Outcome | Areas | Depends on, risks | Tests | Model, effort | Parallel? | Backend or production change |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **F1** | `packages/core` scaffold; move the **match rules** (`matchFormat`, `matchOutcome`, `matchRotation`, `matchScreen`, `matchClock`, `matchEdit`, `pitchOps`) and re-export `features`, `slug` | One copy of the match rules for web and app. Readiness B1/C1 become imports instead of ports | `packages/core/**`, one-line shims at the old `src/utils` paths, root `tsconfig` reference, `referee.yml` paths, Metro `watchFolders`. Web imports unchanged | D1. **Touches the live web app**: merging deploys production. Shims make it behaviour-neutral | Web `npm run build` and full `npm test` unchanged; core tests run in root vitest; a no-DOM compile and an import-reading test; the app's `npm run check` imports from core; Vercel preview loads a booking and the match screen | Opus 5.5, high | Yes, with Phase 0 | None. Web deploy on merge, behaviour unchanged |
| F2 | Rename `apps/referee` → `apps/mobile`, `referee.yml` → `mobile.yml` | The folder names the product | Move only; workflow paths; docs moved, not rewritten | D2; **after #102/#103** are merged or closed. Identifiers **not** changed here | `npm run check`; CI APK built and `check-apk.sh` passes; web CI untouched | Haiku 5.5 or Sonnet 5.5, low | No: it conflicts with every open app PR | None |
| F3 | Navigation shell: Expo Router; role layouts (anonymous, admin tabs Home · Bookings · Players · Stats · More, super area); today's league → match flow as routes; deep-link scheme mirroring web URLs | The app has a place for every feature | `app/` routes, `src/App.tsx` retired, `Page.tsx` and safe areas | F2, D6. **Windows long-path build failure** (architecture.md): resolve first, or build native on CI only | Route table test; existing match flows unchanged; emulator walk in ar and en; killed app reopens on the running match | Opus 5.5, high | No | None |
| F4 | Online read foundation: `@supabase/supabase-js`, session in `expo-secure-store` (chunked), `INTERNET` back, `server_now` clock port, config by environment | The app can read real data with a real session | `src/data/supabase.ts`, `services.ts`, `app.json`, `plugins/releaseWithoutInternet.js` removed, `check-apk.sh` list (+`INTERNET`) | F2, **D4**. Risks: tokens on the phone; the end of the OS-enforced "nothing leaves the phone". The voice folder's no-network import test stays and is extended | Session store tests with a fake secure store; `check-apk.sh` exact permission list; the `src/voice` import test | Opus 5.5, high | With F3 | None. Reads only |
| F5 | Real sign-in, role gate (`RequireRole` rules), disabled account, sign-out, my leagues, last league, feature context from core `features.ts` | The same accounts and permissions as the web | `AuthGateway` and `LeagueRepository` real implementations; demo implementations kept for tests and the emulator | F3, F4 | Role and disabled cases with a fake client; feature dependencies (`voting→awards` …) from core; one manual sign-in to a test league | Sonnet 5.5, high | No | None |
| F6 | One set of words: the app reads `src/locales/*.json` (or `packages/core/locales`) with its 6-form Arabic plural resolver | No copied words | `src/i18n/*` | F1. **Line endings:** the locale files are mixed CRLF (see the project's notes). Never rewrite them | The shared-key test becomes "every key used by the app exists in both languages" | Sonnet 5.5, medium | Yes, after F1 | None |
| F7 | `packages/data`, first modules: `loadLeague` + `selectAll` + `leagueCache`, `sessionData`, with the client passed in; the web passes its singleton | One copy of the queries | `packages/data/**`, `src/lib/league.ts` and `sessionData.ts` become thin wrappers | F1. Touches live web data loading | Web tests unchanged; data tests with a fake client; Vercel preview of leaderboard and live page | Opus 5.5, medium | Yes, after F1 | None. Web deploy, behaviour unchanged |
| F1b | Move the **stats rules** to core: `stats`, `awards`, `standings`, `leaderboardPeriod`, `playerOfMonth`, `records`, `badges`, `playerCard`, `playerForm`, `playerHistory`, `playerMatches`, `leagueCards`, `timeline`, `homeStatus` | Stats identical on both platforms | as F1 | F1 | as F1, plus `npm run bench:stats` before and after | Sonnet 5.5, medium | Yes, with F2-F5 | None |

## Phase 2: read-only parity

All four batches are independent route folders, so they can run as **parallel agents** once F3, F4, F7 and F1b are merged. None of them writes anything.

| # | Features | Outcome | Areas | Depends on, risks | Tests | Model, effort | Backend |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Public league: home, leaderboard (periods, sorts, POTM), records; "follow a league" by link; `/l/:slug` deep links | Anyone can follow a league in the app | `app/l/[slug]/*` | Phone performance of the whole-history download (bench numbers) | Snapshot of computed tables against the web's for a fixture league; feature-off routes show "not available" | Sonnet 5.5, medium | None |
| R2 | Player cards and profile (tiles, awards, badges, partners, form chart, booking table) | Player pages | `app/l/[slug]/players/*`, a small native chart | R1 | as R1 | Sonnet 5.5, medium | None |
| R3 | Live booking page `/s/:token`: server-time clock, scoreboard, next up, timeline, standings; Realtime with `AppState`/NetInfo | Parents and players watch live in the app | `app/s/[token]` | Realtime reconnection on mobile networks | Realtime hint → read, with a fake channel; resume from background | Sonnet 5.5, high | None |
| R4 | Admin read views: Home/today, History, booking detail (read-only), players list | The coach sees his league on the phone | `app/(admin)/*` | F5 | Fixture-based screen tests; feature gating | Sonnet 5.5, medium | None |

## Phase 3: admin writes, online, with the same RLS and RPCs as the web

Each batch first moves the matching `src/lib/*Api.ts` into `packages/data` with the client passed in, so the web and the app send the **same** queries. Offline, these screens say they are offline and save nothing, as the web does.

| # | Features | Depends on | Notes, risks | Tests | Model, effort | Parallel? |
| --- | --- | --- | --- | --- | --- | --- |
| W1 | Players: add, edit, archive, guests → squad | R4 | | Data factory tests with a fake client; the web's `PlayersPage` tests unchanged | Sonnet 5.5, medium | Yes |
| W2 | New booking with match format; attendance (`save_attendance`) | R4, F1 | Extract the attendance rules from `AttendancePage.tsx` into core first | Format presets from core; attendance cap | Sonnet 5.5, medium | Yes |
| W3 | Team builder: balancer, smart balancing, manual swap, draft autosave, first pairing, confirm and reopen | W2; core move of `teamBalancer`, `teamEdit`, `shuffle` | Tap-to-swap board on a small screen | Balancer from core; `confirm_teams` called with the web's payload | Sonnet 5.5, high | After W2 |
| W4 | Booking detail corrections, history edit, delete and finish | R4 | Direct writes as on the web; the triggers of #95 already count the score | Recompute from core `matchEdit` | Sonnet 5.5, high | Yes |
| W5 | Awards, votes, vote links; the public vote page with a device voter id in SQLite | R4, F1b | Voter id storage on mobile | `tallyVotes` from core; vote refusal codes 42501 and 23505 | Sonnet 5.5, medium | Yes |
| W6 | Create league, settings, logo; player photos with crop (`photoCrop` from core) | W1 | New native modules (image picker); `check-apk.sh` | Crop geometry from core; upload paths | Sonnet 5.5, medium | Yes |
| W7 | Schedule planner (month, week, repeats, skip, done) | R4 | Calendar UI | `scheduleDay`/`schedule` from core | Sonnet 5.5, medium | Yes |
| W8 | Coach evaluation | R4 | | `coachRating` from core | Sonnet 5.5, medium | Yes |
| W9 | Trainings (YouTube in a WebView) | R4 | New native module | `youtube`, `trainingDays` from core | Sonnet 5.5, low | Yes |
| W10 | Coach board: drag, formations, bench, drawings | R4 | **L**: gestures and drawing; consider `react-native-skia` | `board`, `boardDrawings`, `formation` from core | Opus 5.5, high | Yes |
| W11 | Share as image: leaderboard, card, summary, board | R1, W10 | `react-native-view-shot` + `expo-sharing` | Layout snapshot | Sonnet 5.5, medium | Yes |

**No backend or production change in Phase 3.** All writes use tables and RPCs that exist, under policies that exist.

## The match track (alongside Phases 1-3)

Readiness batches, **adjusted** for the shared core. Everything before M-E1 runs on local data and is never sent.

| # | What | Change from readiness | Depends on | Model, effort | Backend |
| --- | --- | --- | --- | --- | --- |
| M-A | A5 Return early (new command), A6 interception | None | #103 / #101 | Opus 5.5, high (A5); Sonnet 5.5, medium (A6) | None |
| M-B | B1 format and periods, B2 end/start period and extra time, B3 goal limit, B4 screen on and vibration | **B1 imports `matchFormat`/`matchScreen` from core** instead of porting: smaller, no drift | F1 | Opus 5.5, high (B2); Sonnet 5.5, medium (B1, B3, B4) | None |
| M-C | C1 result and rotation, C2 shoot-out (kept on the phone), C3 finish, C4 next match | **C1 imports from core**; the exhaustive tests stay as tests of the app's use of core | M-B | Opus 5.5, high | None |
| M-D | Shadow evening: local bookings that can never be sent, the evening as text, Maestro in CI; then the pilot | None | M-C | Opus 5.5, high (D1); Sonnet 5.5 (D2, D3) | None |
| M-E1 | Open a **real** booking's match on the phone, **read-only** | New: uses F5 and R4 | F5, R4 | Sonnet 5.5, high | None |
| M-E2 | **Record real matches**: the interim sender through #96's Step 2 functions (design 3.5 b), per league, with a way back; **or** wait for sync Step 3 | Replaces readiness E2 until Step 3 | **#96 live**, D5 | Opus 5.5, high | **Yes, indirectly.** It relies on #96's migration (its own approval). No further migration for the interim sender |
| M-E3 | Sync Step 3: one recorder per match, commands to one server function; another phone takes over | readiness E2-E3 | Step 3 designed, built and live | Opus 5.5, high | **Yes**: migrations and functions, each approved |

## Phase 4: platform capabilities

| # | Features | Depends on | Risks | Model, effort | Backend or production change |
| --- | --- | --- | --- | --- | --- |
| N1 | Voice v1: hold to talk, always confirm. The **interpreter is the web's own** `_shared/voiceLocal.ts` and `voiceNames.ts` through core; the recogniser is what #98 decides | #98 decided; M-B | Recogniser choice; privacy text | Opus 5.5, high | None for an on-device recogniser. A cloud one would be a paid service and a server function, both separate decisions |
| N2 | Voice, long term: **hands-free Palestinian Arabic, also with the screen locked**. Continuous listening on top of the capture that already passed C1, C2 and C8 | N1 passes R1-R3; at most one false alarm in 10 minutes; consent wording for players and parents | Store review of microphone background modes; battery | Opus 5.5, max for the design, high for the build | Possibly, if the recogniser is a server |
| N3 | Native push (morning summary): `expo-notifications`; a token type next to Web Push; a sender branch in `send-morning-push` | F5, W7, D7 | Production migration and function deploy; FCM/APNs keys | Opus 5.5, high | **Yes**: migration + Edge Function deploy, each with approval |
| N4 | Identity and release: identifiers, name, icon, signing key, privacy text, Play closed test (12 testers, 14 days), the first iPhone runs | F2, D3 | Permanent identifiers; uninstall deletes local logs | Sonnet 5.5, high | None (store consoles are owner actions) |
| N5 | Super admin area: admins, create, disable, reset, delete league, training catalog | F5 | Uses the existing Edge Functions | Sonnet 5.5, medium | None |
| N6 | Optional: persisted read cache for offline viewing | R1-R4 | Stale data; storage size | Opus 5.5, medium | None |

## Phase 5: convergence

- Remove the re-export shims in `src/utils` (Haiku 5.5, low).
- Close the interim sender when Step 3 is live (sync Step 5).
- Move the web match screen to commands. This comes last, with a way back, because the web's offline use is what coaches rely on today.

## The drafts and the open issue

| Item | State (2026-12-06) | Place in this roadmap | Recommendation |
| --- | --- | --- | --- |
| **#102** Swap (A3) | Draft, mergeable, checks green (native jobs skipped: TS only), 136 tests | Match track; done work | Review and merge (0.1). It must land before F2 (rename) |
| **#103** Cards and suspension countdown (A4) | Draft, mergeable, checks green, 137 tests; two decisions in its description | Match track; prerequisite of M-A (Return early) | Accept or change the wall-clock rule and the Arabic minute wording, then merge after #102 with `main` merged in |
| **#98** Arabic voice research | Draft; R0 run on the A23 (no on-device Arabic, Samsung's recogniser is closed); R1 tool prepared, consent-gated, **not run** | Feeds N1 and N2; no code in the app depends on it | **Stays a draft** until the voice evaluation is complete. It does not block anything in Phases 1-3. Its tools live in `apps/referee/tools`, so F2's rename must carry it along (a rebase onto the moved folder) |
| **#96** Match sync Step 2 | Open, not started; the watch of #95 runs until at least 2026-12-19 | The gate for M-E2 (real match writes from mobile) | Untouched. Nothing in Phases 1-3 needs it |

## Parallel work: practical notes

- **Lanes that do not collide:** `packages/core` moves (F1, F1b), app foundation (F2→F3/F4→F5), match track (M-*, inside `src/domain` and `screens/match`), and later the Phase 2/3 route folders, one agent per batch.
- **Lanes that collide:** F2 with every open app PR. B2, C2 and C3 add to the same command union (readiness "one at a time"). F1 and F1b both touch `src/utils` shims, so run them in sequence.
- **Worktrees:** create them by hand from `E:\Score-Leader` (`git worktree add -b <branch> .claude/worktrees/<name> origin/main`) and give each agent its absolute path. The Agent tool's own worktree isolation fails on this repository's folder casing.
- **Heavy jobs** (emulator, Docker, native builds) run one at a time, under the shared lock file.

## Recommended first implementation batch: F1, `packages/core` with the match rules

**Why this one:**

- It is the only foundation step that does not wait for an owner decision on the drafts.
- It does not conflict with #102 or #103, which touch only `apps/referee`.
- It settles readiness's open decision 1 the way full parity needs.
- It turns the match track's two riskiest ports (B1, C1) into imports.
- It is the base every later stats, team and schedule screen builds on.

**Scope:**

1. `packages/core/` with `package.json` (private, no dependencies), `tsconfig.json` (no DOM, strict, `types: []`) and `src/index.ts`.
2. Move `matchFormat`, `matchOutcome`, `matchRotation`, `matchScreen`, `matchClock`, `matchEdit`, `pitchOps` (and their tests) from `src/utils`. Leave a one-line `export *` shim at each old path. Re-export `supabase/functions/_shared/features.ts` and `slug.ts` (they stay where the Edge Functions need them).
3. Root: a `tsc -b` project reference; vitest picks the tests up as it is; lint covers `packages/`.
4. App: Metro `watchFolders` and a TypeScript path to `packages/core`. Replace the word-for-word copies (`formatDuration`, team hex) with imports. Leave the reducer alone.
5. `referee.yml`: add `packages/core/**` to its paths.

**Not in scope:** stats modules (F1b), any behaviour change, the rename, any data-access change.

**Done when:**

- Web `npm run typecheck`, `lint`, `test` and `build` pass with the same test count.
- `apps/referee` `npm run check` passes.
- The no-DOM compile and the import-reading test fail when a `window` reference or a foreign import is added, and pass after it is removed.
- A Vercel preview opens a booking and the match screen.
- One native CI build of the app passes, because Metro's resolution changed.

**Model:** Opus 5.5, high effort. It is one agent, **not** parallelised, and it runs beside the owner's review of #102 and #103.
