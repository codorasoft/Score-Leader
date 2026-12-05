# The Database Counts the Score — Design Spec

**Date:** 2026-12-05 (revised after an independent review the same day)
**Status:** Draft for the owner. Not applied. Merging it does not change the live database.
**What it is:** Step 1 of the cross-device design (pull request #92), as a real migration with tests.
**How to go live:** `docs/superpowers/plans/2026-12-05-score-from-events.md`

## 1. Goal

Each phone sends the score as its own number, worked out from what it last saw. So two goals from two phones count as one, a
goal whose score change is still on the phone shows as 0-0, and a late "start" opens a finished match again. From now on the
database counts the score from the goals on the timeline, and a finished match stays finished.

The app needs no change, and open tabs with old code get the same protection. `src/lib/types.ts` stays as it is, because there is no new column.

## 2. The rules

`supabase/migrations/20261205000001_score_from_events.sql`. The last column names the tests of section 6.

| | Rule | Why | Tests |
|---|---|---|---|
| 1 | A goal, penalty goal or own goal that comes, goes, changes team or match, or becomes one or stops being one, sets its match's score in the same transaction. Always the count of the timeline, also in a finished match. | Nobody sees a goal without its score any more. The session page already does the same today when a goal is corrected. | S1, S4, L1, L6 |
| 2 | Cards, assists, swaps, and other columns of a goal don't touch the match. | No extra messages, no extra waiting. | S4, D3, L1 |
| 3 | Before counting, the statement locks the matches of its goals (in the order of their ids), and counts in a statement of its own. | The count then sees every goal saved while it waited; two goals at the same moment are counted one after the other. | S2, S3, F5, R1 |
| 4 | Taking back or moving a goal, and deleting a match, take turns per account. Server work without an account takes no turn. | One locks the goal and then the match, the other the match and then its goals. Without turns Postgres ends one of them after a second. No league waits for another, and an open repair holds up nobody. | D1, D3, D4, D5 |
| 5 | When an app changes a match that is not over, the score it sends is replaced by the count. Also when the match is ended (`finish_match`). | Any order of old numbers is harmless. The row is still updated: "0 rows" would make the outbox of #89 report a refusal. | S1, S3, L3, L5 |
| 6 | A finished match can't be started again, and its clock and periods don't change. The app gets an error (`P0001`, "This match is over"). | A phone must not be told "saved" when it was not. | F2 |
| 7 | In a finished match, a score or result an app sends that doesn't fit the stored score is accepted and changes nothing. A winner alone, or a result for the stored score, is saved. | Corrections on the session page work as before. Of two pages, the one that has seen all goals decides. | F3, L1 |
| 8 | Rules 5 to 7 hold for every role except `postgres` (migrations, the database's own count), `supabase_admin` and `service_role` (the server's functions). | A new role is held to the rules unless it is added on purpose. | F4, X2 |
| 9 | The file is applied as one transaction (`supabase db push` sends it so). It waits at most 0.8 s for the two tables; run any other way, it stops at its second statement. | Nothing half installed, and no phone waits behind it. | I2, I4, I5 |

**Rights.** No security rule changes, and nobody can do more than before: four kinds of account get exactly the answers they got
without the migration (X1). One function is `SECURITY DEFINER`, the count: that is how rule 5 tells it from an app's number. It runs
after the rules of `match_events` have accepted the goal, and sets nothing but two columns of that goal's match. All functions
are closed to the API, the service login included, except `is_goal`. No other function that an app can call or a trigger runs
may write `matches` with its owner's rights (X2, and the rules test on the live database).

**What changes a finished match legitimately**, checked in the code: the session page (goals, winner, deleting), `finish_match` a second time
(it changes nothing), and the one-off clock repair of 2026-10-05 (a migration). `reopen_teams` works only while no match is over,
and `finish_awards` doesn't touch matches. `delete-league` uses the service login.

## 3. Scores that already disagree with their goals

**Installing changes no score** (I1 compares every row, its position and its transaction number). Such scores can exist: on 2026-10-04 the
app had, for eight minutes, buttons that changed a score without its goals (3b52ecf to b9c2951), and the failures of section 1 leave a
match with a goal too few.

They are counted the next time one of their goals changes, or, if the match is not over, when an app changes the match (L1 to L6).
That is what the session page and the match screen already do today, so nothing new happens to them. The census (plan, part A) shows
how many there are; a one-time repair of old scores would need a decision of its own.

**Rejected after the review:** a first version kept an old finished score until the timeline had all its goals, so that adding one goal
to an old 5-3 would not make it 1-0. But it depended on the order of the corrections: with a stored 5-3, a timeline of 5-2 and a true
4-3, removing the wrong goal first and then adding the missing one left 5-3 for good, without a sign on the page (L6 now gives 4-3 in
both orders). A rule that is right without knowing the census was preferred.

**Restoring a backup:** put back through the API, row by row, a finished match whose score was not its goals comes back counted (L4).
To put it back exactly, load it with the triggers off (`SET session_replication_role = replica`, as `postgres`).

## 4. What it does not solve

- **A late goal on a finished match still counts, and the winner stays the one that was sent** (F1: 1-1, winner green, in both orders). The
  same happens when a phone that was away sends or takes back a goal after the end: the score moves, the result doesn't. The result is
  the same as today; census line 3 counts such matches. Step 2 of #92 refuses such goals. Until then the coach corrects the match on the session page.
- **A running clock turned back by a late "pause"**, two swaps of one player, two ends of one match, two matches with one number: steps 1b and 2.
- **A card taken back doesn't reach a visitor's page** until something else changes (`state_version`, section 5).
- **Server work and an owner's undo in the same league** (rule 4) can still meet: Postgres ends one of them with `40P01` and it can be sent
  again (D5 sent it again). The same for goals saved while `delete-league` runs. Both need a league being deleted while it is recorded.

## 5. Differences from the prototype of #92

| Prototype | Now | Why |
|---|---|---|
| `matches.state_version`, raised by every change | left out | Nothing reads it. It costs one more write of the match and one more message to every visitor for each card, assist and swap. It belongs in the migration that comes with the page that reads it. |
| No protection between undo and the deletion of a match | rule 4 | Tried without: HTTP 500 and `40P01` every time (D1). |
| Every event locks its match | only goals do | Cards and assists have nothing to count. |
| Row by row triggers | once per statement | One lock and one count for a statement that changes several goals. |
| `score_of` callable by every account | not there | No new function for the API. |

## 6. Tests

```
node scripts/score-from-events/stack.mjs up      # a throwaway Supabase on this computer (Docker), ports 573xx
node scripts/score-from-events/check.mjs         # 34 tests, about three minutes (SECONDS=120 for a longer mixed run)
node scripts/score-from-events/mutate.mjs        # takes out 22 safeguards, one at a time; each must be noticed
node scripts/score-from-events/stack.mjs down
```

They refuse any server but that one, use no new package and are not part of `npm test`. With `APP_SRC=<folder>` the phones run
another version of `src/`. I4 applies the file with the Supabase CLI's own `db push` (to the local stack). The rules that need one
connection only are also in `supabase/tests/tenancy.test.sql`, which `scripts/rehearse.sh` runs in a transaction that is always rolled back.

The results are in the pull request. `scripts/outboxRealServer.mjs` (from #89) expected "the goal is saved, the score is still 0" in
one place, which two of its 24 tests share. With this migration the score is 1 at once, so that line now takes 0 or 1: it passes
with and without the migration.

## 7. What it costs

- **Messages to visitors:** a goal 3 instead of 2, with assist 4 instead of 3, an undone goal 2 instead of 1. Cards, clock and everything else stay the same (T1).
- **Time:** see the pull request; a card costs the same as before.

## 8. Assumptions, and what nobody has tested

1. Only a league's owner writes its matches, with one account. Rule 4 relies on it. Step 4 of #92 (referees) has to look at it again.
2. The security rules of `matches` and `match_events` stay the same as each other. The rules test fails if they don't.
3. A new event type that counts as a goal has to be added to `is_goal` and to `SCORING` in `src/utils/matchEdit.ts`.
4. No app writes a match's score when creating it or changes its teams. Neither is guarded.
5. Migrations and the SQL Editor run as `postgres` on the hosted Supabase too (checked locally: the CLI's functions belong to `postgres`).
6. Not tested: the hosted Supabase, the live data, and real phones. The local versions are Postgres 17.11, PostgREST 16.4 and the Supabase CLI 2.119.0.
