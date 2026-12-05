# Score From Events — Census and Go-Live

**Spec:** `docs/superpowers/specs/2026-12-05-score-from-events-design.md`
**Who decides:** the owner, twice: after the census, and right before step 4 of part B. Nobody applies anything without that.

> Merging the pull request changes nothing in the live database. But from then on **the next `supabase db push`, for whatever reason, applies this
> migration too.** So merge it on the day it goes live, after step 4, not earlier. If it has to be merged before: run
> `supabase db push --linked --dry-run` before every push and stop if `20261205000001` is in the list.

## A. The census (the owner, 5 minutes, changes nothing)

It only counts. The first line of the file makes the database refuse every change, and the answer has no names, emails or ids.

1. Open `scripts/score-from-events/census.sql` on GitHub (in the pull request: "Files changed", the three dots beside the file, "View file"). Press the copy button.
2. Open supabase.com, sign in, choose the Score-Leader project, then **SQL Editor** on the left and **+** for a new query.
3. Paste everything. Check that the first line without dashes is `BEGIN TRANSACTION READ ONLY;`.
4. Press **Run**. After a few seconds there is a list with the columns `what`, `which`, `kind` and `how many`.
5. Send back the whole list: with **Export** above the list, or a screenshot of all lines.
6. If there is an error instead of a list, send the error. Nothing has been changed. "permission denied" means the wrong account; "statement timeout" means a busy moment: try again later.

The part at the end of the file that begins with `/* PART 2` gives the ids of the matches. It does nothing unless a developer asks for it.

| Line | Means | For going live |
|---|---|---|
| 2, total 0 | every score is its goals | go |
| 2, `completed`, "no goal at all" or "score is higher" | scores without (all) their goals | Go. They keep their score until the timeline has all the goals. Expected: a few, all in 2026-10. **Others, or more than about ten: first find out why** (part 2). |
| 2, `completed`, "score is lower" | a goal of a second phone was never counted | Go. They are put right the next time somebody corrects the match. |
| 2, `completed`, "higher for one team, lower for the other" | both | Go. Like "score is higher". |
| 2, `active` or `pending` | a match that was never ended | Go, but not while it is being played. The next goal counts it again, as opening it does today. |
| 3 | the winner doesn't fit the score | Not changed by this. Correct them on the session page if they matter. Keep the number to compare with later. |
| 4 | "Start next match" was tapped on two phones | Doesn't matter here. Step 1b of #92 needs 0. |
| 5, 6 | entries for a team that wasn't playing | They count for nobody, today and afterwards. |

## B. Going live (a developer, about 15 minutes)

**Before:** the census has been read, the owner has said yes, the pull request has been reviewed, and its checks are green. It helps if #89 is
live: it lists a refused clock change by name, while the app before it only shows a number. It is not a condition.

1. **A quiet time:** no booking is being played and none is about to start. This query must give 0:
   `SELECT count(*) FROM public.matches WHERE timer_status = 'running' AND timer_started_at > now() - interval '3 hours';`
2. **Backup:** `SUPABASE_SERVICE_ROLE_KEY=... node scripts/backup.ts`. Look at its last line for the number of matches and events.
3. **Rehearsal,** from a checkout of the pull request's branch: `bash scripts/rehearse.sh`. It must say "(1 migration file(s))" and end with `TENANCY TESTS PASSED`. It
   holds up writing for as long as it runs and rolls everything back.
4. **The owner says go. Apply:** `supabase db push --linked --dry-run` must list only `20261205000001_score_from_events.sql`. Then `supabase db push --linked`.
   It waits less than a second for each of the two tables. "lock timeout" means that somebody was writing: nothing has changed, try again.
5. **Verify:**
   - `SELECT tgname FROM pg_trigger WHERE tgenabled = 'O' AND tgname IN ('match_events_lock_match', 'match_events_take_turns', 'match_events_score_insert', 'match_events_score_delete', 'match_events_score_update', 'matches_take_turns', 'matches_score_is_counted', 'matches_stay_finished');` gives 8 rows.
   - The census again: the same list as before.
   - In a test league, with two phones on one match: a goal on each, without reloading in between. The live page shows both. End the match, add a goal on the session page, take it away again. Delete the booking.
6. **Merge the pull request,** so that `main` says what the database has. The website is deployed again without a change.

**Watch for two weeks:** the census after each match day. Line 2 must not grow. Line 3 may (a goal that arrives after the end). In Supabase under **Logs**, search the
Postgres log for `deadlock detected` and the API log for answers of 500 and above on `matches` and `match_events`: there should be none. "This match is over" in
the Postgres log is the new rule at work. Ask the coaches whether a phone said that changes could not be saved.

**Later rehearsals:** the rules tests delete matches inside their transaction. While one runs (about a second), an undo at a pitch waits for it.

## C. Taking it back

**When:** goals can't be saved, or scores are wrong on new matches. Any developer may do it at once and tell the owner afterwards.

1. Paste `scripts/score-from-events/rollback.sql` into the SQL Editor and run it (if it asks whether you are sure: yes, the file deletes triggers). It does everything or nothing.
   "lock timeout" means run it again.
   The scores stay as they are, and the app goes on as before, with the old failures.
2. The query of step 5 gives 0 rows.
3. Leave the migration's entry in the history. `db push` then doesn't apply it again by itself. To apply it later: `supabase migration repair --status reverted 20261205000001 --linked`, then part B.
4. Revert the pull request if it was merged: the rules tests expect the migration, so the next rehearsal would fail.

**A backup after this is live** can be put back as before: first `matches`, then `match_events`. Old scores stay (test L4). The one exception is a finished match with a
score that is too low: it comes back put right [reasoned].

The names of the buttons in Supabase are from memory and can have changed.
