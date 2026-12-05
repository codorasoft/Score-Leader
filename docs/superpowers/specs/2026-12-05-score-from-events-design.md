# The Database Counts the Score — Design Spec

**Date:** 2026-12-05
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
| 1 | A goal, penalty goal or own goal that comes, goes, changes team or match, or becomes one or stops being one, sets its match's score in the same transaction. | Nobody sees a goal without its score any more. | S1, S4 |
| 2 | Cards, assists, swaps, and other columns of a goal don't touch the match. | No extra messages, no extra waiting, and an old score survives a card. | S4, D3, L1 |
| 3 | The match is locked before a goal is saved. | Without it, two goals saved at the same moment each miss the other. | S2, S3, F5, R1 |
| 4 | Taking back or moving a goal, and deleting a match, take turns per account. | One locks the goal and then the match, the other the match and then its goals. Without turns Postgres ends one of them with an error after a second. | D1, D2 |
| 5 | In a match that is not over, the number an app sends as the score is replaced by the count. | Any order of old numbers is harmless. The row is still updated: "0 rows" would make the outbox of #89 report a refusal. | S1, S3, L3 |
| 6 | A finished match can't be started again, and its clock and periods don't change. The app gets an error. | A phone must not be told "saved" when it was not. | F2 |
| 7 | In a finished match, a score or result that doesn't fit the stored score is accepted and changes nothing. A winner alone, or a result for the stored score, is saved. | Corrections on the session page work as before. Of two pages, the one that has seen all goals decides. | F3, L1 |
| 8 | Rules 5 to 7 hold for apps only (the roles `anon` and `authenticated`). | Migrations, repairs and the service login must be able to change anything. | F4, I1 |
| 9 | An old finished score that has more goals than its timeline stays until the timeline has them all. | Section 3. | L1, L4 |

**Rights.** No security rule changes, and nobody can do more than before: four kinds of account get exactly the answers they got
without the migration (X1). One function is `SECURITY DEFINER`, the one that saves the count. That is how rule 5 tells the database's count from
an app's number. It runs after the security rules have accepted the goal and sets nothing but two columns of that goal's match.
The lock uses the rights of whoever sends the goal, so a stranger can't hold up a match. All functions are closed to the API,
except `is_goal`, which only says whether an event type counts.

**What changes a finished match legitimately**, checked in the code: the session page (goals, winner, deleting), `finish_match` a second time
(it changes nothing), and the one-off clock repair of 2026-10-05 (a migration). `reopen_teams` works only while no match is over,
and `finish_awards` doesn't touch matches. `delete-league` uses the service login.

## 3. Scores that already disagree with their goals

**Installing changes no score** (I1 compares every row, its position and its transaction number).

They can exist for two reasons. On 2026-10-04 the app had, for eight minutes, buttons that changed a score without its goals
(3b52ecf to b9c2951). And the failures of section 1 leave a finished match with a goal too few in its score.

| Old match | What counts it again | Why this is right |
|---|---|---|
| Not finished | The next goal, or the next score an app sends | The match screen does the same today when it opens (`useMatchData.load`). |
| Finished, the timeline has at least the goals of the score | The next goal that comes, goes or moves | The goals are there as evidence. The session page does the same today. |
| Finished, goals are missing on the timeline | Only once the timeline has all of them, for both teams | See below. |

**The third row is stricter than today, on purpose.** With an old 5-3 without goals, the session page today turns the score into 1-0 as soon
as somebody adds one of the goals. Now it stays 5-3, with its winner, while the goals are added one by one. The eighth
makes both agree, and from there the match is like any other. It is decided from the rows at that moment, so it needs no marker, no
column and no decision in advance. It also makes a backup safe to put back row by row (L4), which it was not in the prototype.

**The price:** if such a match really has a wrong score, adding or removing one goal doesn't move it. The coach adds the missing goals
first and then removes what is wrong. The census says whether there are any such matches at all.

**Not done:** a one-time repair of old scores. It would rewrite results people have seen, so it needs the census and a decision of its own.

## 4. What it does not solve

- **A late goal on a finished match still counts, and the winner stays the one that was sent** (F1: 1-1, winner green, in both orders). The
  result is the same as today. If the old number happened to hide the goal, today's error is a wrong score, and now it is a
  winner who doesn't fit the score. Step 2 of #92 refuses such goals. Until then the coach corrects the match on the session page.
- **A running clock turned back by a late "pause"**, two swaps of one player, two ends of one match, two matches with one number: steps 1b and 2.
- **A card taken back doesn't reach a visitor's page** until something else changes. #92 wanted to solve this here with `state_version`. See section 5.

## 5. Differences from the prototype of #92

| Prototype | Now | Why |
|---|---|---|
| `matches.state_version`, raised by every change | left out | Nothing reads it. It costs one more write of the match and one more message to every visitor for each card, assist and swap, and it makes assists wait for the match. It belongs in the migration that comes with the page that reads it. |
| Every goal change recounts an old finished match | rule 9 | One goal re-added turned 5-3 into 1-0. |
| A finished match's result is taken from the app in any case | rule 7 | With rule 9 the score could stay 3-5 while the app sent the winner of a 0-1. |
| No protection between undo and the deletion of a match | rule 4 | Tried without: HTTP 500 and `40P01` every time (D1). |
| Every event locks its match | only goals do | Cards and assists have nothing to count. |
| Row by row triggers | the count runs once per statement | Rule 9 has to know the score before the change, also when several goals are removed at once. |
| `score_of` callable by every account | not there | No new function for the API. |
| Restoring a backup needs the triggers off | it doesn't | L4 |

## 6. Tests

```
node scripts/score-from-events/stack.mjs up      # a throwaway Supabase on this computer (Docker), ports 573xx
node scripts/score-from-events/check.mjs         # 26 tests, about two minutes
node scripts/score-from-events/mutate.mjs        # takes out 21 safeguards, one at a time; each must be noticed
node scripts/score-from-events/stack.mjs down
```

They refuse any server but that one, use no new package and are not part of `npm test`. With `APP_SRC=<folder>` the phones run
another version of `src/`. The rules that need one connection only are also in `supabase/tests/tenancy.test.sql`, which `scripts/rehearse.sh` runs
in a transaction that is always rolled back.

The results are in the pull request. With the outbox of `main` and with that of #89 all tests pass. Of the 24 tests that #89 brings for a real
server, two fail on one line they share ("the goal is saved, the score is still 0"). It has to say 1 once this is live.

**Installing and taking back** both wait less than a second for each table, and phones can go on recording meanwhile (I2, I3). The order of the two tables
is not the same in both, because without the migration a writer takes them in another order than with it. With one order for both, the test ended in a deadlock.

## 7. What it costs

- **Messages to visitors:** a goal 3 instead of 2, with assist 4 instead of 3, an undone goal 2 instead of 1. Cards, clock and everything else stay the same (T1). The live page groups them into one reload (200 ms).
- **Time:** on this computer a goal with its score takes about 6 ms longer, a card the same.

## 8. Assumptions, and what nobody has tested

1. Only a league's owner writes its matches, with one account. Rule 4 relies on it. Step 4 of #92 (referees) has to look at it again.
2. The security rules of `matches` and `match_events` stay the same as each other. The rules test fails if they don't.
3. A new event type that counts as a goal has to be added to `is_goal` and to `SCORING` in `src/utils/matchEdit.ts`.
4. No app writes a match's score when creating it, changes its teams, or sends goals of several matches in one request [read]. The first two are not guarded. In the third, two such requests could block each other; Postgres ends one with an error, and both outboxes send it again.
5. Not tested: the hosted Supabase, the live data, and real phones. The local versions are Postgres 17.11 and PostgREST 16.4.
