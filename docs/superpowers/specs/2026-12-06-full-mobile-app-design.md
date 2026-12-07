# Score Leader on Web, Android and iOS: parity audit and architecture

Written on 2026-12-06 against `origin/main` at `0fbad20` (after #101). **Analysis and design only.** Nothing here has been built, merged, deployed or applied.
The roadmap that follows from it is [2026-12-06-full-mobile-app-roadmap.md](../plans/2026-12-06-full-mobile-app-roadmap.md).

## 0. The product direction

**One Score Leader product, on the web, Android and iOS, with the same accounts, data, rules, permissions and capabilities.** The mobile app is the whole product, not a referee tool.
The referee screen and voice commands are parts of it. Each platform may present things in its own way, but the rules must not differ between them.

This changes the framing of the documents in `apps/referee/docs`. They were written for "the app a referee holds at the pitch" and stay right about the match, the command log, the clock and voice.
What changes:

| Earlier assumption (`apps/referee/docs`) | Now |
| --- | --- |
| The app records one match at a time; leagues and matches are a way into the match screen | The match screen is one area among about twenty (section 1) |
| `packages/match-core` comes "when a third user needs it" | The third user is here: stats, team building, schedule and awards all need the web's pure rules. Copying 39 modules is not an option (section 3.2) |
| Readiness batches A to E are *the* plan | They become the **match track** of a larger roadmap. They are not first by default |
| "Nothing goes to a server yet" | Still true today. Going online becomes a foundation step, because almost every feature reads real data |

## 1. Web-to-Mobile feature parity matrix

How this was checked: three read-only audits of `src/`, `supabase/` and `apps/referee/`, plus spot checks of the claims the roadmap depends on (cited inline).
"Mobile" is `apps/referee` on `main`. Its `npm run check` was run on `0fbad20`: typecheck and lint clean, **126 tests in 25 suites pass**.

**Legend.**

- **Status (web):**
  - **Complete:** works and is tested.
  - **Partial:** works with a known gap, named in the row.
  - **Experimental:** works but is still being measured.
- **Mobile:**
  - ✅ **Built:** on the app's demo data, not on real data.
  - 🟡 **Rules only, or in a draft PR.**
  - ❌ **Missing.**
- **Share:** how much of the logic can be shared.
  - **A:** pure TypeScript, shareable as it is.
  - **B:** Supabase access, shareable once the client is passed in.
  - **C:** browser-bound; needs a native rewrite.
- **Size:** S, M or L, the mobile effort.
- **P:** priority. P1 is first.

Roles: **anon** = anybody with a link; **admin** = the league owner (`owns_league`); **super** = superadmin. A feature name in `code` is a per-account feature flag (section 1.9).

### 1.1 Accounts, roles, navigation

| Feature | On the web | Source | Backend | Roles | Status | Mobile | Share | Size | P |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Email and password sign-in, sign-out | `signInWithPassword`; sign-out first drops this device's push subscription | `hooks/useAuth.ts:51-65`, `pages/LoginPage.tsx` | Supabase Auth | all | Complete | 🟡 two demo accounts (`data/demo.ts`), behind `AuthGateway` | B | S | P1 |
| Role gate | `admin_profiles.role` ∈ {admin, superadmin}; a disabled or missing profile is signed out; each role is sent to its home | `components/RequireRole.tsx`, `lib/tenancy.ts:38` | `admin_profiles`, `is_disabled` | all | Complete | ❌ | B | S | P1 |
| My leagues, league switch, last league | Owner's leagues; the last one is remembered | `contexts/MyLeaguesContext.tsx`, `LeagueSwitcher.tsx`, `lib/leaguePaths.ts` | `leagues` | admin | Complete | ✅ list on demo data (`ListScreens.tsx`) | A/B, storage C | S | P1 |
| Feature flags | 17 keys per **admin account**, with dependencies; UI hides what is off | `supabase/functions/_shared/features.ts`, `contexts/LeagueContext.tsx:18-25`, `routes/FeatureRoute.tsx` | `admin_profiles.features`, `league_directory.features` | admin, anon | Complete | 🟡 `cards`/`swaps` fixed in the demo setup | A | S | P1 |
| Self sign-up, password reset by e-mail, change own password | **Do not exist** (no `signUp`, `resetPasswordForEmail` or `updateUser` in `src`) | — | — | — | Absent on web | — (parity needs nothing) | — | — | — |
| Language and direction | en/ar, Arabic RTL through `document.dir` | `src/i18n.ts`, `src/locales/*.json` (1,006 keys en) | — | all | Complete | ✅ own ar/en files, the root view's direction, 6 Arabic plural forms; shared keys compared with the web's by a test | JSON A; setup C | S | P1 |
| Offline: changes kept per account | Waiting changes listed at sign-in | `LoginPage.tsx:86`, `lib/outbox.ts` | — | admin | Complete | ✅ every command row has its account (`sqlCommandLog.ts`) | A | — | — |

### 1.2 Super admin

| Feature | On the web | Source | Backend | Status | Mobile | Share | Size | P |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| List admins and their leagues | With session counts | `pages/super/AdminsPage.tsx`, `lib/adminApi.ts` | `admin_profiles`, `leagues` | Complete | ❌ | B | S | P4 |
| Create admin | E-mail, password ≥ 8, name, `max_leagues` 0-100, features; validation shared with the server | `NewAdminPage.tsx`, `_shared/validate.ts:14-37` | Edge Function `create-admin` | Complete | ❌ | A/B | S | P4 |
| Edit, disable, reset password | Name, limit, features; enable/disable; password reset | `AdminDetailPage.tsx:58,68,80` | `admin_profiles`; `reset-admin-password` | Complete | ❌ | B | S | P4 |
| Delete a league | Only here; the name is typed to confirm | `DeleteLeagueDialog.tsx:46` | `delete-league` | Complete | ❌ | B | S | P4 |
| All leagues (read) | | `super/LeaguesPage.tsx` | `leagues` | Complete | ❌ | B | S | P4 |
| Training catalog | Types and YouTube videos, add, rename, delete, reorder | `TrainingTypesPage.tsx`, `TrainingTypePage.tsx`, `lib/trainingApi.ts:47-89` | `training_types`, `training_videos` | Complete | ❌ | B | M | P4 |

Not possible on the web either: delete an admin account, create a superadmin (only `scripts/create-superadmin.ts`), open an admin's pages as super.

### 1.3 Leagues and players

| Feature | On the web | Source | Backend | Roles | Status | Mobile | Share | Size | P |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Create league | Name, suggested and checked slug, live "taken" check, logo with crop; `max_leagues` limit | `NewLeaguePage.tsx:22-78`, `_shared/slug.ts` | `leagues` (trigger `enforce_league_limit`), `league-logos` | admin | Complete | ❌ | A (slug), C (crop UI) | S | P2 |
| League settings | Rename, logo, copy/share the public link. Slug read-only; no feature toggles | `LeagueSettingsPage.tsx`, `tenancy.ts:76` | `leagues` | admin | Complete | ❌ | B | S | P2 |
| Players | Name, position, 1-5 stars; photo with crop (`photos`); archive (soft); guests and "add to squad". No merge, no un-archive screen | `PlayersPage.tsx:152-162`, `lib/photoCrop.ts`, `lib/playerPhoto.ts` | `players`, `player-photos` | admin | Complete | 🟡 names in the demo setup only | A (`photoCrop`), B, C (picker) | M | P2 |
| Home / today | Live match, stale bookings, to-dos, latest lineup, today's schedule, daily reminder popup | `HomePage.tsx`, `utils/homeStatus.ts`, `TodayReminder`, `lib/todaySeen.ts` | several | admin | Complete | ❌ | A, storage C | M | P2 |

### 1.4 Bookings, attendance and teams

"Booking" is the web's English word for a **session** (`en.json` "New booking"). **There is no pitch or venue booking** in the code or the schema.

| Feature | On the web | Source | Backend | Status | Mobile | Share | Size | P |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| New booking | Date, 2-6 teams, 3-11 a side, match format; defaults from the last booking | `NewSessionDialog.tsx:12-13` | `sessions` | Complete | ❌ | A | S | P2 |
| Match format | Presets quick / halves / knockout; custom periods, minutes, extra time (off, open, 1-15), penalties, goal limit, draw rule | `utils/matchFormat.ts:6-10`, `20261009000001_match_format.sql` | `sessions` columns + CHECKs | Complete | ❌ (setup has `periodMinutes` only) | A | S | P2 |
| Attendance | Capped at teams × size, "same as last booking", guests by name | `AttendancePage.tsx:168,219` | RPC `save_attendance` | Complete | ❌ | logic inline, needs extracting | S | P2 |
| Team builder | Per booking; balancer (keeper per team, strongest to weakest, swap improvement); `smart_balancing` slider and split duos; manual swap; draft autosave; first pairing; confirm atomically; reopen | `TeamBuilderPage.tsx:106,206`, `utils/teamBalancer.ts`, `teamEdit.ts`, `playerForm.ts` | RPCs `confirm_teams`, `reopen_teams`; `sessions.draft_teams` | Complete | ❌ | A | M | P2 |
| Team colours | Fixed order, no red | `lib/teamColors.ts` | `teams.color` | Complete | ✅ hex copied, compared by a test | A (hex), C (Tailwind) | — | — |
| History | List, finish (or go to Awards), edit date, delete | `HistoryPage.tsx:65-86` | `sessions`, `matches` | Complete | ❌ | inline | S | P2 |
| Session detail and corrections | Standings, top players, votes, next match; add/remove goals afterwards with the result recomputed; pick a draw's winner; delete a match | `SessionDetailPage.tsx:132-167`, `utils/standings.ts`, `matchEdit.ts` | direct writes to `matches`, `match_events` (not through the outbox) | Complete | ❌ | A | M | P2 |

### 1.5 The live match

The web's reference screen is `src/pages/admin/MatchTrackerPage.tsx` (716 lines). The per-capability comparison with file and line numbers is already in
[`apps/referee/docs/readiness.md` §1](../../../apps/referee/docs/readiness.md). This table keeps it short and adds what that plan left out.

| Feature | On the web | Mobile | Notes |
| --- | --- | --- | --- |
| Clock start, pause, added time | `useMatchTimer.ts`, `MatchClock.tsx`, server clock | ✅ one period, from timestamps; `Date.now` instead of `server_now` | Parity-tested |
| Goal with assist | Assist from anybody on the pitch | ✅ teammates only, on purpose | Sync design 6.1 |
| Own goal | Credited to the other team | ✅ (#99) | |
| Undo last event | With confirmation | ✅ | |
| Cards: yellow, red 2/3 min, countdown | `cards`; countdown in wall-clock time | 🟡 **#103** | No second-yellow rule, no ban across matches, on the web either |
| Return early | Direct write, **bypasses the outbox** (`SuspensionCountdown.tsx:29-35`): lost offline | ❌ (A5, new command) | The app should not copy the web's weakness |
| Swap (players change teams) | `swaps`; works with the clock stopped | 🟡 **#102** | There is **no in-team substitution** on the web; "substitutes" exist only on the coach board |
| Interception | Stat event, 1 leaderboard point per 3 | ❌ (A6) | |
| Periods, extra time, goal limit, time-up | `matchFormat.ts`, `BetweenPeriods.tsx` | ❌ (B1-B3) | |
| Shoot-out | Two counters in `useState` (`PenaltyShootout.tsx:13-14`): **a reload loses them**; result via `finish_match` | ❌ (C2) | `penalty_goal` is an event type that is read but never written |
| Finish, result, rotation, next match | `finish_match` RPC, `matchOutcome.ts`, `matchRotation.ts` | ❌ (C1, C3, C4) | |
| Screen on, end alert | `useWakeLock.ts`, `useEndAlert.ts` | ❌ (B4) | `VIBRATE` is refused by the app's APK check today |
| Offline queue | `outbox.ts` (portable core) + `pitchOutbox.ts` (localStorage) | ✅ SQLite append-only command log, survives a killed app | Different model on purpose (section 3.5) |
| Voice | Web Speech push-to-talk; local parser first, else `voice-command` (Claude); confirm or auto-save | 🟡 microphone capture and locked-screen listening only; no recogniser (#98) | Web voice is not flag-gated; metrics are experimental |
| Writing a **real** match | Direct table writes under RLS | ❌: no network, no server path | Blocked on the server side (section 3.5, #96) |

### 1.6 Awards, votes, statistics and public pages

All statistics are computed **in the client** from one download of a league's whole history (`lib/league.ts:15-35`, paged by `selectAll`, cached 60 s).
The migrations define one view (`league_directory`) and no stats functions. `src/utils/leaguePerformance.bench.ts` exists because this cost is known, and phones feel it more.

| Feature | On the web | Source | Backend | Roles | Status | Mobile | Share | Size | P |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Awards | Auto: scorer, assister, keeper(s). Chosen: MVP, fair play (or vote), best goal, best defender. `finish_awards` closes the booking | `AwardsPage.tsx:24-29`, `utils/awards.ts`, `stats.ts` | RPC `finish_awards`, `session_awards`, `award_votes` | admin (`awards`) | Complete | ❌ | A | M | P2 |
| Votes | Share links; live counts; close with winner or pick among tied | `SessionVotes.tsx:46-55`, `VoteLinks.tsx` | `award_votes`, nominations | admin (`voting`) | Complete | ❌ | A | S | P2 |
| Vote page | Anonymous; one vote per device id (localStorage) | `pages/public/VotePage.tsx`, `utils/voterId.ts` | anon insert into `award_vote_entries`, checked by RLS | anon (`voting`) | Complete | ❌ | A, storage C | S | P3 |
| League home (public) | Logo, live link, last 10 bookings | `LeagueHomePage.tsx` | `league_directory`, `sessions` | anon | Complete | ❌ | B | S | P1 |
| Leaderboard | Period tabs, 5 sort keys, Player of the Month (`potm`), points formula, share as PNG | `LeaderboardPage.tsx`, `utils/leaderboardPeriod.ts`, `playerOfMonth.ts`, `stats.ts` | `loadLeague` | anon (`leaderboard`) | Complete | ❌ | A; image C | M | P1 |
| Records | 13 all-time records | `RecordsPage.tsx`, `utils/records.ts` | `loadLeague` | anon (`records`) | Complete | ❌ | A | S | P1 |
| Player cards | Rated cards 1-99, tiers | `CardsPage.tsx`, `utils/playerCard.ts`, `leagueCards.ts` | `loadLeague` | anon (`player_cards`) | Complete | ❌ | A; look C | M | P1 |
| Player profile | Tiles, awards, badges (`badges`), partners, form chart, booking table, share card | `PlayerProfilePage.tsx`, `utils/playerHistory.ts`, `badges.ts`, `PlayerFormChart.tsx` | `loadLeague` + matches | anon (`profiles`) | Complete | ❌ | A; chart and card C | M-L | P1 |
| Live booking page | Live clock in server time, scoreboard, next up, timeline, standings, top players; Realtime | `LiveSessionPage.tsx`, `hooks/useRealtime.ts` | Realtime on `sessions`, `matches`, `match_events`; `server_now` | anon (share token) | Complete | ❌ | A; Realtime B with AppState | M | P1 |
| Sharing images | Leaderboard, card, summary, board as PNG via canvas | `lib/shareImage.ts`, `messengerShare.ts` | — | anon/admin | Complete | ❌ | C | M | P3 |
| Legacy links | `/leaderboard` etc. → `/l/eagles/…` | `routes/LegacyRedirects.tsx` | — | anon | Complete | — | — | S | P4 |

### 1.7 Coach tools

| Feature | On the web | Source | Backend | Flag | Status | Mobile | Share | Size | P |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Schedule planner | Tasks, trainings, matches, other; repeats weekly, biweekly or monthly with an end date; skip a day; done per day; month and week views | `SchedulePage.tsx`, `utils/schedule.ts`, `_shared/scheduleDay.ts`, `lib/scheduleApi.ts` | `schedule_items` | `schedule` | Complete | ❌ | A, B | M | P3 |
| Morning push | Daily summary at a chosen quarter hour; test send | `lib/push.ts`, `MorningPushDialog.tsx`, `send-morning-push` | `push_subscriptions` (**Web Push only**: `https` endpoint, `p256dh`, `auth` required), VAPID, pg_cron | `schedule` | Complete on the web | ❌ | server logic A (`_shared/morningPush*.ts`); client C | **L, needs a migration** | P3 |
| Coach board (lineups) | Drag players, formations, bench order and swap with a substitute, drawing tools, share as image | `LineupEditorPage.tsx`, `PitchBoard.tsx`, `utils/board.ts`, `boardDrawings.ts`, `formation.ts` | `lineups`, `lineup_players`, RPC `create_lineup` | `coach_board` | Complete | ❌ | A (geometry), C (gestures, canvas) | **L** | P3 |
| Coach evaluation | Training and match days, attendance, role, rating, goals; weighted ranking; player page | `CoachPage.tsx`, `CoachEventPage.tsx`, `utils/coachRating.ts`, `lib/coachApi.ts` | `coach_events`, `coach_event_players`, RPC `save_coach_event` | `coach_eval` | Complete | ❌ | A, B | M | P3 |
| Trainings | Dated plans of catalog videos; YouTube embedded | `TrainingsPage.tsx`, `TrainingBuilderPage.tsx`, `utils/youtube.ts` | `trainings`, `training_items`, RPC `save_training` | `training` | Complete | ❌ | A, B; player C (WebView) | M | P3 |

### 1.8 Platform

| Feature | On the web | Mobile | Notes |
| --- | --- | --- | --- |
| Installable app | PWA (`vite-plugin-pwa`, autoUpdate) | Expo builds: Android APK in CI (`referee.yml`), iOS compiles in CI, **never run on an iPhone** | Identifier `com.example.refereedemo` is a placeholder |
| Offline data | App shell only; no cached data; the outbox for pitch actions | SQLite command log | Read caching is a new design question for mobile |
| Network | Always | **None:** the release build has no `INTERNET` permission (`plugins/releaseWithoutInternet.js`), and there is no `@supabase/supabase-js` | Going online is foundation work (roadmap F4) |
| Deep links | URLs `/l/:slug`, `/s/:token`, `/s/vote/:token` | ❌ | Leagues can only be reached by link: there is no public list |

### 1.9 Feature flags, and where the database enforces them

| Enforced by RLS or a function | Only hidden in the UI |
| --- | --- |
| `voting`, `photos`, `coach_board`, `training`, `schedule`, `coach_eval` | `cards`, `swaps`, `smart_balancing`, `awards`, `leaderboard`, `potm`, `profiles`, `badges`, `records`, `player_cards`, `summary_share` |

Consequence for mobile: the UI-only flags **must be read from the same `features.ts` and applied the same way**, or the two apps will show different things for one league.
This is a business-rule risk, not a security hole that the mobile app introduces. Any anonymous client can already read every available league's tables (`tenancy_policies.sql:11-19`), voter ids in `award_vote_entries` included.
Both points are recorded here as observations. **Nothing about permissions or policies is to be changed by this plan.**

### 1.10 Summary

| | Web features | ✅ on mobile (demo data) | 🟡 rules or draft | ❌ missing |
| --- | --- | --- | --- | --- |
| Accounts, roles, navigation | 6 | 3 | 2 | 1 |
| Super admin | 6 | 0 | 0 | 6 |
| Leagues, players, home | 4 | 0 | 1 | 3 |
| Bookings, attendance, teams | 7 | 1 | 0 | 6 |
| Live match | 15 | 5 | 3 | 7 |
| **All** | **54** | **9** | **6** | **39** |
| Awards, votes, stats, public | 11 | 0 | 0 | 11 |
| Coach tools | 5 | 0 | 0 | 5 |

About **one web feature in six has a mobile counterpart (9 of 54), and none of them works on real data yet.** The match screen is the most advanced area, and it is also the area most blocked by the server timeline.

## 2. The mobile app today: verified inventory

`apps/referee` on `0fbad20`: Expo SDK 58, React Native 0.88, React 19.3, TypeScript 6, Node's test runner. About 3,300 lines in `src`.

| Area | Lines | What is there | State |
| --- | --- | --- | --- |
| `src/domain` | 316 | Commands (`v: 1`), `replay`, `refusal`, clock from timestamps, action builders, `MatchRecorder` (the only way into the log) | Built, parity-tested against the web's real `pitchOps`, `outboxOverlay`, `matchEdit`, `homeStatus`, `matchClock`, `teamColors` (300 random matches) |
| `src/data` | 231 | SQLite (WAL, `synchronous = FULL`), an append-only `commands` table guarded by triggers, `decisions`, settings; demo accounts and leagues; `deliver()` with a sender that sends nothing | Built |
| `src/ports.ts`, `services.ts` | — | `AuthGateway`, `LeagueRepository`, `CommandLog`, `CommandSender`, `Settings`; one place chooses implementations | Built: the right seam for going online |
| `src/screens` | 809 | Sign-in, leagues, matches, the match (split into one component per question, #101), voice panel, listening bar, measurements | Built |
| `src/voice` | 1,469 | Capture engine (`react-native-audio-api`), lazy loading, session state machine, diagnostics, permissions; foreground microphone service; **no network imports, checked by a test** | Built. C1, C2 and C8 passed on the Galaxy A23 (#100) |
| `src/i18n` | 248 | ar default, en; RTL by root style; 6 plural forms; shared keys equal to the web's | Built |
| `src/ui` | 163 | Page, controls, theme | Built |
| Navigation | `App.tsx` | One line, account → league → match, kept in settings; hardware Back | Built. React Navigation was deferred because of a Windows long-path build failure |
| CI | `referee.yml` | Check job, Android release APK, iOS compile; native jobs skipped for TS-only PRs | Built |
| Tools | `tools/r0-probe`, `r1-online` (in #98) | Recogniser probes | Draft #98 only |

What it does **not** have: any network access, any real account, any data from Supabase, navigation beyond one line, any screen outside the match path.

## 3. Proposed architecture: one product on Web, Android and iOS

### 3.1 Repository

**Keep one repository.** The web app stays at the root, so its Vercel build is untouched. The repo gains:

```
/                       web app (Vite, unchanged location)
/src                    web UI + web-only adapters
/supabase               database, policies, Edge Functions (+ _shared, already shared with the web)
/packages/core          NEW: pure TypeScript rules, no React, no DOM, no Supabase
/packages/data          NEW, later: Supabase queries and RPC calls with the client passed in
/apps/referee → /apps/mobile   one Expo app for Android and iOS
```

No npm workspaces are needed at first. The web imports `packages/core` by relative path or a tsconfig path, and the mobile app reaches it through Metro's `watchFolders`.
`packages/core` has **no runtime dependencies**, which removes architecture.md's main worry about Metro resolving stray packages from the root `node_modules`.

### 3.2 Shared business logic: `packages/core`

The trigger architecture.md set for a shared package ("the first of period and draw rules needed here, or a third user") **is met**.
Full parity needs the standings, stats, records, cards, team balancer, schedule, coach-rating and award rules: 39 pure modules in `src/utils` plus pure parts of `src/lib`.
Porting them with parity tests, as was done for `pitchOps`, would double the code that is easiest to get subtly wrong.

| Rule | How it is kept |
| --- | --- |
| Pure means pure | `packages/core/tsconfig.json` with `lib: ["ES2022"]` and **no `DOM`** and `types: []`: a `window`, `localStorage` or `navigator` fails to compile. A test reads every import and allows only relative ones and `import type` |
| No i18next or date-fns at runtime | `refusedChange`, `resultLabel`, `sessionSummary` and `coachDay` take a `t` function. The core declares its own minimal `Translate` type instead of importing i18next's. `sessionDate` (date-fns) stays in the web until it is needed |
| Moving files does not change the web | Each moved module leaves a one-line re-export at its old path (`export * from '../../packages/core/src/matchFormat'`). Web imports, web tests and the referee's `tests/webRules.ts` load paths keep working. The shims are removed later in a separate PR |
| Both CIs see it | The root `vitest` already reads everything except `apps/**`, so `packages/core` tests run in `ci.yml`. The root `tsc -b` gets a project reference. `referee.yml` lists `packages/core/**` in its paths |
| Tailwind | Tailwind v4 scans the repo; core has no class names. Add `@source not "../packages"` if the scan shows up in build time |
| What moves first | The match rules the referee track needs next: `matchFormat`, `matchOutcome`, `matchRotation`, `matchScreen`, `matchClock`, `matchEdit`, `pitchOps`, and the `features`/`slug` re-exports. Stats modules next, then teams, schedule, coach |

The referee app's own `src/domain` (commands, replay, recorder) **stays its own**: it is a different model (commands, not table rows), and it is already parity-tested.
Where it duplicates web code word for word (`formatDuration`, `elapsedAt`, team hex), it imports from core once core exists.

### 3.3 Data access: `packages/data`, later

`src/lib/{league,sessionData,scheduleApi,coachApi,trainingApi,tenancy,teamsBoard,playerPhoto,leagueLogo,adminApi}.ts` all import the Vite-built singleton `src/lib/supabase.ts` (`import.meta.env`).
Each becomes a factory that takes a `SupabaseClient` (`createLeagueApi(client)`), and the web passes its singleton. **The query shapes, select strings and RPC names then exist once.**
This is done one module at a time, when the first mobile screen needs that module. It does not happen as a big move.

### 3.4 One Expo app, its navigation and its layers

| Layer | Choice | Why |
| --- | --- | --- |
| App | One Expo app for Android and iOS (`apps/referee`, renamed `apps/mobile`) | Already builds both in CI; capture, SQLite and RTL work there |
| Navigation | **Expo Router** (file-based, on React Navigation's native stack and tabs) | Routes can mirror the web's URLs (`/l/[slug]/leaderboard`, `/s/[token]`), so a shared link opens the same place in the app and on the web. It also gives iOS swipe-back and Android predictive back. **Blocker:** the Windows long-path build failure of `react-native-safe-area-context` (architecture.md). Either the owner turns on `LongPathsEnabled`, or native builds run only on CI Linux (they already do for the APK) |
| Shell by role | Anonymous: follow a league by link. Admin: tabs **Home · Bookings · Players · Stats · More** (schedule, coach, trainings, lineups, settings). Super: a **More → Admin** area. The match screen is a full-screen route above the tabs | Mirrors `RequireRole` and `AdminLayout`; the referee flow becomes `bookings/[id]/match/[matchId]` |
| Feature gating | A `<Feature>` and route guard reading `packages/core/features.ts` with the same dependencies as the web | One source of truth for UI-only flags (1.9) |
| Supabase client | `@supabase/supabase-js` with session storage in `expo-secure-store` (Keychain/Keystore), using the chunked large-value pattern, because a session can exceed SecureStore's recommended size; `detectSessionInUrl: false` | Same accounts, same RLS, same RPCs, same Edge Functions as the web |
| Server time | Port `serverClock` with an injected store (SQLite settings) | The clock rule in architecture.md |
| Realtime | `useRealtime` logic with `AppState` and NetInfo instead of `visibilitychange`/`online` | Same "a hint, then read" rule as the web |
| Local storage | **SQLite stays** for commands and settings. Read data is held in memory like `leagueCache`; a persisted read cache is a later, separate decision | Admin CRUD is online-only on the web too |
| i18n | The mobile app reads the web's `src/locales/*.json` (moved to `packages/core/locales` or imported), with the app's 6-form Arabic plural resolver | One set of words; the shared-key test becomes "all keys" |
| Native capabilities | `expo-image-picker` + core `photoCrop` (photos), `react-native-view-shot` + `expo-sharing` (images), `react-native-webview` (YouTube), `expo-keep-awake`, `expo-haptics`, `expo-notifications` (push), gesture handler for the coach board | One small PR each, with `check-apk.sh` updated for every new permission |

### 3.5 Writes, offline, and keeping web and mobile from disagreeing

There are two kinds of write, and they need different answers.

**(1) Everything except the live match**: players, bookings, attendance, teams, awards, votes, schedule, coach, trainings, lineups, settings.
The web writes these **online, directly, under RLS, or through atomic RPCs** (`save_attendance`, `confirm_teams`, `finish_awards`, `save_training`, `save_coach_event`, `create_lineup`).
The mobile app does exactly the same, through `packages/data`, with no backend change. RLS, triggers and RPCs already enforce ownership, limits and the rules that matter, so **a second client cannot bring a second set of rules**.
Offline, the app says it is offline and does not queue these changes, which is what the web does too.

**(2) The live match.** The mobile app records into its SQLite command log, as built. Only the path to the server is open:

| Option | What | For | Against |
| --- | --- | --- | --- |
| **(a) Wait for sync Step 3** (the existing plan) | Commands go to one server function; one recorder per match | The clean end state; no second table writer | Step 3 is large and not built. It comes after #96, its month of watching and more design. Real matches from mobile are months away |
| **(b) Interim sender through the web's own write path** | A `CommandSender` that turns each command into the **same rows the web writes**. `webParity.check.ts` already proves the rows are equal over 300 random matches. Once #96 is live it calls the **Step 2 functions** (`swap_players`, `undo_match_event`, `set_match_clock`, `end_match`). The mobile app is then "one more phone" of the kind Steps 1-2 already protect | Real matches from the app much sooner, with the same guarantees the web has. The command log, recorder and screens do not change: only the sender is swapped later | Writes tables directly, which one-mobile-app.md ruled out ("Never direct table writes"). It becomes an "old app version" that sync Step 5 has to close. It needs #96 first, for the safe functions |

**Recommendation: (b) as an interim, only after #96 is live, and only with the owner's explicit decision**, because it reverses a recorded decision.
Until then, the app records real-looking matches only as the **shadow evening** of readiness.md (Batch D), which is never sent.
Either way, **one match is recorded by one device at a time**. Opening a match that another device is recording shows it read-only, because that is what the web does with its outbox today.

**Keeping the rules equal.** This rests on four mechanisms:

1. The rules live once, in `packages/core`, and both apps import them.
2. The server enforces what can be enforced: RLS, the triggers of #95, and #96's rules.
3. Parity tests stay in place for the one model that differs, commands against rows.
4. `referee.yml`, later `mobile.yml`, runs whenever `packages/core/**`, `src/locales/**` or a loaded web file changes.

### 3.6 Security and privacy, unchanged

- **No policy, role or function changes for parity.** The mobile app is a client of the same project with the same public key and the user's own session.
- **Secrets on the phone:** only the Supabase session, in the secure store. `deviceId` is moved there too, marked "this device only", before real data.
- **Voice stays network-free in `src/voice`**, enforced by its import test, when `INTERNET` comes back. A cloud recogniser is a separate decision (#98).
- **Store requirements:** identity, signing, privacy text, Play's closed test, and Apple's rules on microphone background modes and AI data sharing. These are already listed in `one-mobile-app.md` ("What a real release still needs") and apply unchanged.

### 3.7 When `apps/referee` becomes `apps/mobile`

**Recommendation: rename soon, in a move-only PR, as soon as #102 and #103 are merged or closed**, and before the navigation shell (roadmap F3).

- **Why now:**
  - The name now misdescribes the product.
  - `apps/mobile` is free, since #91 is closed.
  - Every later PR would otherwise conflict with the rename.
- **Why after the two drafts:** they touch the same screen files, so a rename under them would force both to be rebased by hand.
- **The app's identifiers stay separate.** They are a permanent store decision (one-mobile-app.md decision 3). The package `com.example.refereedemo`, the name "Referee demo" and the icon change in their own PR, once the owner has chosen. Changing the identifier means uninstalling, which deletes the local log. Today that log holds only demo data.

The rename PR renames:

- the folder;
- `referee.yml` to `mobile.yml`;
- the paths in the workflow;
- `tests/webRules.ts`, which still resolves `../../src` because both folders are at the same depth.

Documents are moved, not rewritten. The only things that are not renamed are the identifiers.

## 4. Decisions for the owner

| # | Question | Recommendation |
| --- | --- | --- |
| D1 | Shared `packages/core` now, instead of copying more rules into the app (readiness.md decision 1)? | **Yes**: full parity makes copying the larger risk |
| D2 | Rename to `apps/mobile` right after #102/#103? | **Yes**: move only. Identifiers separately |
| D3 | Identifier and app name | `com.codorasoft.scoreleader`, "Score Leader", if free (unchanged from one-mobile-app.md) |
| D4 | The app goes online (reads first): `INTERNET` comes back, and "no sound leaves the phone" is kept by code and tests, no longer by the OS | **Yes**, for F4. Voice stays network-free by test |
| D5 | Mobile writes real matches through the interim sender (3.5 b) after #96 | Decide after #96 is live. Recommended **yes**, per league, with a way back |
| D6 | Expo Router, and how native builds cope with Windows long paths | Expo Router. Either turn on `LongPathsEnabled` (a machine-wide setting) or build native on CI only |
| D7 | Native push: a token column or table and a sender branch for FCM/APNs (or Expo's push service) | Later (P3). It is a **production migration** and a function deploy, each with its own approval |
| D8 | Super admin on mobile | Last. The web covers it; parity eventually |
| D9 | Development against production | Reads by the owner's account are normal use. For write work, use the disposable local Supabase stack, as the database tests already do |
| D10 | Observations, not changes: UI-only flags on public pages; voter ids readable by anyone | Note only. Revisit separately if wanted |
