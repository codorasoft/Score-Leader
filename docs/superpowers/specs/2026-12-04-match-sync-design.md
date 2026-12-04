# Cross-device Match Safety — Design Spec

**Date:** 2026-12-04
**Status:** Draft for review. Nothing here is deployed. A prototype of the risky parts ran on a
throwaway local database (section 15).
**Based on:** `main` at 2b84309; the outbox of pull request #89 (draft) is taken into account.

How to read the claims: **[proven T4]** was seen happening on a real local server by that test of the
prototype. **[read]** follows from the code at the place named. **[reasoned]** is an argument nobody has tested.

## 1. Goal

A coach records a match on one phone, often without signal. A second phone, a second tab, or soon the
mobile app must not be able to damage that record, and nothing a coach recorded may vanish silently.

Recommended, in five sentences:

- **One device records a match at a time.** The server gives it a lease with a number, the *epoch*,
  that only goes up. Everyone else watches, or a person takes over.
- **Apps send commands** ("goal by Sami"), not table rows or scores. One database function decides each
  command in one transaction while it holds the match row, and keeps it in a history.
- **The score is counted by the database** from the events, for old and new app versions alike.
- **A device without signal goes on recording.** Its lease is not lost by time, only by a person taking
  over. What it then still sends is refused, kept, and shown to a person, who counts it or not.
- **Older app versions and commands never write to the same match.** The switch is per match, and an old
  phone's late writes are held on that phone, not applied and not lost.

Not in scope: the mobile app itself, the screens' final wording, accounts for referees (only their rights
are designed here), players recording anything.

## 2. What happens today

Writers of a running match, all straight into the tables under the rule "the owner writes in his league":

| What | Where | How |
|---|---|---|
| goal, own goal, card, interception, swap, undo | `src/utils/pitchOps.ts`, sent by `src/lib/outbox.ts` | 1 to 4 requests per action |
| score | `pitchOps.ts:31` | an absolute number from what that phone last saw |
| clock, periods | `src/hooks/useMatchTimer.ts:26-41` | absolute columns, `start` also writes `status: 'active'` |
| score repair | `src/hooks/useMatchData.ts:62-69` | after a reload, if the goals disagree with the score and the match is not over |
| end of match | `finish_match` (`20261014000001_atomic_match_steps.sql`) | result and next match worked out on the phone |
| early return from a red card | `src/components/SuspensionCountdown.tsx:30` | direct, not through the outbox |
| goals and winner of a finished match | `src/pages/admin/SessionDetailPage.tsx:132-167` | direct, several requests |

The match screen does not listen to other devices [read: `useMatchData` has no subscription; only the public
page has]. Two coaches' phones therefore go on from different pictures of the same match.

Failures, seen with the app's own `outbox.ts` and `pitchOps.ts` from two phones of one coach. They are the
same with the outbox of pull request #89, whose text lists them as remaining limits:

| | Failure | Evidence |
|---|---|---|
| T1 | Two goals from two phones: two goals on the timeline, score 1-0. The next reload repairs it. | proven |
| T2 | The same when the match is ended in between: wrong score for good, because the repair skips finished matches. | proven |
| T3 | Late goals on a finished match: final score 1-2, recorded winner the team with 1. | proven |
| T4 | A late "start" from another phone makes a finished match active again, with a winner and a running clock, next to the match that follows it. | proven |
| T5 | A late "pause" turns a running match back from 5:00 to 2:00. | proven |
| T6 | Two swaps of the same player: teams of 3, 2 and 1 instead of 2, 2, 2. | proven |
| T7 | Signal lost between a goal and its score: every visitor sees the goal and 0-0 until that phone is back. | proven |
| T8 | The match is ended on one phone while another holds two unsent goals; nothing notices. | proven |
| T9 | Both phones end the match with different winners: the first counts, the second gets a success answer and shows its own result. | proven |
| T10 | "Start next match" on two devices makes two matches with the same number; nothing in the database forbids it. | proven |
| T11 | Taking back a card reaches no visitor's page: a delete is not delivered to a filtered subscription and `matches` does not change. | proven |
| T12 | "Return early" tapped without signal is lost. | read |
| T13 | An unsent undo finds its event gone and lowers the score again from an old number. The repair covers it until the match ends. | reasoned |

## 3. The shape

```
 phone                                    database
 ─────                                    ────────
 tap → command saved on the phone   →     apply_match_commands([...])
       shown at once, on top of             1. may this person record this match?
       the last server state                2. lock the match row
                                            3. per command: seen before? in order? from the
 answer per command:                           device that holds the lease? possible now?
   accepted / duplicate  → done             4. write events, clock, teams, result
   refused               → to the list      5. the score follows from the events
   deferred              → keep, later      6. keep the command and its decision
                                          commit → `matches` changes → visitors are told
```

### New tables and columns

| Table | What |
|---|---|
| `matches.state_version` bigint | goes up with every change to the match or its events |
| `matches.recorded_by` | `direct` (as today) or `commands`; set by the server only |
| `match_commands` | every decided command: match, command id, user, device, seq, the whole body, accepted or refused, reason, effect, the time it happened, the time it arrived, the state version after it |
| `match_leases` | one row per match: epoch, user, device, a label such as "Ahmad's iPhone", last contact, expiry, released |
| `match_lease_history` | one row per epoch: who, which device and label, when, and whether it was a takeover. Names the phone in the list of uncounted entries. Not in the prototype, which keeps only the current lease |
| `match_sync_leagues` | the leagues switched on |
| `league_members` | people who may record without owning the league (section 11) |

`match_events`, `matches` and `team_players` stay what every page, statistic and share image reads. There is no
second copy of the truth: the history says *how* the match got there, the old tables say *what it is*.

**The id of the event is the id of the command** (the goal of a goal with assist, the first row of a swap).
A phone without signal can therefore undo a goal the server has never seen, and a goal an old app version had
already saved is recognised instead of being counted twice [proven M3].

## 4. Commands

```ts
interface MatchCommand {
  v: 1                       // format of this command
  commandId: string          // uuid, made once at the tap, never changed
  matchId: string
  leagueId: string
  deviceId: string           // uuid of this installation (browser storage or app)
  leaseEpoch: number
  seq: number                // per match and device, 1, 2, 3 … without gaps
  type: CommandType
  payload: object
  occurredAt: string         // the tap, in server time as this device knows it
  clock: { period: number; elapsedSeconds: number }   // what the coach saw at the tap
}
```

| Type | Payload | Refused when |
|---|---|---|
| `goal` | `playerId`, `assistId?`, `penalty?` | clock stopped; player not in one of the two teams; assist by himself or the other team |
| `own_goal` | `playerId` | as goal. The server credits the other team |
| `card` | `playerId`, `card`: yellow or red, `suspensionMinutes?` | as goal; `cards` is off for the league |
| `interception` | `playerId` | as goal |
| `swap` | `playerA`, `teamA`, `playerB`, `teamB` (where the phone saw them) | one of them is no longer there; `swaps` is off |
| `undo` | `target`: command or event id | see section 8 |
| `suspension_end` | `target` | no such open suspension (not in the prototype) |
| `clock_start`, `clock_pause`, `period_end`, `period_start` | `period` for the last | the period is over, or not the next one |
| `shootout_start` | none | score not level (not in the prototype) |
| `finish` | `team1Score`, `team2Score` (what the coach saw), `penalties1?`, `penalties2?`, `nextMatchId` | another score; level and no shoot-out given although the format needs one |
| `lost` | none | never: it only fills a gap in `seq` (section 9) |

Every type is also refused with `match_finished` once the match is over.

The phone names players. It never sends a team for a goal, a score to store, a winner or the next two teams:
the server works them out from `team_players`, the events and the session's format. The rules of
`matchRotation.ts` therefore exist a second time, in SQL. A test compares both over every combination of
format, score, shoot-out and queue [proven R1, 1800 cases] and has to become part of the repo's tests.

### One function, not one per type

```sql
apply_match_commands(p_commands jsonb) RETURNS jsonb                          -- 1 to 50, one match, one device
acquire_match_lease(p_match_id, p_device_id, p_device_label, p_take_over)     -- also the renewal
release_match_lease(p_match_id, p_device_id)
```

- **One function**, because a list recorded without signal must be applied in order and under one lock. With one
  function per type, order and the lock would be the client's problem again.
- **`SECURITY DEFINER`, `search_path = ''`, execute for `authenticated` only.** `finish_match` and
  `confirm_teams` are invoker functions because the table rules decide. Here a referee has no table rights at all,
  and direct writing is to be closed later. The price: this function must check every right itself, so the
  check is one shared helper (`can_record_match`) and the first thing that happens. What only the function itself
  needs lives in a schema the API does not expose [proven P2].
- **The transaction** is the request. `SELECT … FOR UPDATE` on the match row comes first; `finish_match` takes the
  same lock, and an event inserted by an old app needs a share of it for its foreign key. All commands on one match
  therefore happen one after the other; different matches do not wait for each other.
- **Inside a list every command has its own savepoint.** One that can never be saved (a bad id, a negative time) is
  refused as `invalid` and the ones after it go on [proven C15]. A lock that could not be had, a timeout or a full disk is
  an error of the whole request: nothing is kept and the phone sends the same list again.

### Answers are data

A command's fate is never an exception. An exception rolls back the history as well, and the answer would be
an error text the app has to interpret.

| Status | Meaning | What the phone does |
|---|---|---|
| `accepted` | done now | removes it from the queue |
| `duplicate` | decided before; that decision is in `original` | acts on `original` |
| `refused` | decided, final, kept in the history | moves it to the list for the coach; **never sends it again** |
| `deferred` | **nothing was decided** | keeps it and everything after it, tries again later |

`deferred` is an addition to the shared contract. Without it "your account is disabled", "a command before
this one is missing" and "this database is older than your app" would have to be refusals, and a goal would end
up in a list although it could have been saved an hour later.

| Reason | Status | Coach sees |
|---|---|---|
| `seq_gap`, `after_deferred` | deferred | nothing; the phone closes the gap itself |
| `not_allowed` | deferred | "This account can't record this match any more. 3 entries are kept on this phone." |
| `not_enabled` | deferred | "Recording this way is switched off. 3 entries are kept on this phone." |
| `unsupported_version` | deferred | "Waiting for an update on the server." |
| `taken_over` | refused | "Recorded here while another phone had taken over. Not counted." |
| `no_lease` | refused | should not happen; shown like the one above |
| `match_finished` | refused | "The match had already been ended." |
| `match_gone` | refused, not stored | "This match was deleted." |
| `clock_not_running`, `player_not_playing`, `assist_not_possible`, `swap_outdated`, `later_swap`, `score_differs`, `needs_penalties`, `feature_off`, `event_unknown`, `not_undoable`, `period_over` | refused | one sentence each, naming the player and the time |
| `id_reused`, `seq_reused`, `invalid` | refused | "Couldn't be saved", with the details for support |

Over HTTP: no answer, 401, 408, 429 and 5xx mean *keep and try again*, as in the outbox of today. 400 means the
list itself is malformed, a mistake in the app: it sends the commands one at a time and puts the one that fails
aside like a refused one.

### What this adds to the contract agreed with the mobile track

The agreed envelope is unchanged. Added, with the reason in the section named:

1. `v`, the format of the command (below).
2. A fourth answer, `deferred`: nothing was decided, keep the command (above).
3. The event's id is the command's id; an undo may name either, because they are the same (section 3).
4. `payload.adopts`: counting a refused command later is a new command that names the old one (section 7).
5. The type `lost`, for a number in `seq` whose command no longer exists on the phone (section 9).
6. Opening a match asks for the lease and can be answered `off`. The web app then records as today; **the mobile app never writes to the tables** and can only watch.
7. After being away a phone sends its queue first and asks for the lease second, and it never takes over without a tap (section 7).
8. One request holds 1 to 50 commands of one match and one device, each up to 4000 characters.

### Versions

`v` is per command, not per app, because a queue outlives an update. The server lists the versions it knows; a
newer one is `deferred`, not refused. A field that older servers may ignore needs no new `v`; a new meaning does.
A version is dropped from the server only when no command with it has arrived for 90 days.

## 5. Sending twice, and lost answers

- The id is made at the tap and saved with the command before anything is sent.
- Known id, same content: `duplicate` with the first decision, also for a refusal. Ten copies at the same moment give one
  goal and ten equal answers [proven C3]. A request the phone had given up on is recognised when it is sent again [proven C4].
- Known id, other content: `id_reused`, nothing changes [proven C5]. "Same content" compares the whole command as `jsonb`, so
  the order of the fields does not matter.
- The id is unique **per match**. A global one would tell a stranger whether an id exists in another league.
- **How long ids are kept:** the history of a match stays 180 days after its end. Afterwards a very late copy of a command is not
  recognised any more, and does no harm, because a finished match refuses every command. Rough size: under 1 KB per
  command, 20 to 60 per match, so a league that plays weekly uses some tens of MB a year [reasoned].

## 6. The score

**Stored and maintained, not worked out by each reader.** A trigger on `match_events` sets `team1_score` and
`team2_score` in the same transaction; a trigger on `matches` replaces any score an app sends with the counted one.

- Every reader stays as it is (about 15 files, the share images, open tabs). A view or a computed column would
  need all of them changed, and Realtime cannot publish a view.
- It already helps the app of today: with this step alone, T1, T2, T4, T7 and T11 are gone with the unchanged web client
  [proven S1–S4 and a second run of the failures]. T3, T5, T6, T8, T9 and T10 remain.
- **The lock has to come before the count.** An `UPDATE` that counts by itself loses a goal when two inserts overlap, because
  after waiting it still uses the count from before [proven S2, both ways].
- What counts: `goal`, `penalty_goal`, `own_goal` (its `team_id` is the team it counts for), as in `scoreFromGoals`. A shoot-out
  never counts; it stays in `penalties_team1/2`.
- **An undo deletes the event row**, as today. A row marked "taken back" would be counted as a goal by every reader that
  does not know the mark, open tabs first of all. The history keeps both commands and the removed row.
- **Awarded results** (3-0 because a team did not show up) do not exist in the app. If wanted later, they are a result with
  a reason, not invented goals: statistics count goals per player.

**Old matches whose score disagrees with their events** are not touched by the trigger until somebody edits them. Before
this step goes live a read-only query lists them, and the owner decides about each.

**Finished matches** keep their status and clock whatever arrives late [proven S4]. Editing one by hand is a different thing
from recording: no lease, the owner only, from the session page. It becomes
`correct_match(p_match_id, p_expected_version, p_change)`: add a goal, remove a goal, choose the winner of a
level match. One transaction, the result worked out by the same rules as `recomputeResult`, refused when
`state_version` is not the one the page showed, and kept in the history. As today it does not change the matches that
followed. **Not in the prototype; it has to exist before the first league is switched on** (section 13).

## 7. The lease

A lease is a row: this match, epoch 4, this account on this device. Rules:

1. **Opening a match** asks for it. Free, or released by the one before: granted at once.
2. **Held by another device:** the answer says which one and when it was last heard from. Nothing is taken without a
   person, not even after the lease has run out.
3. **Taking over** is a button. The epoch goes up by one; from that moment the server refuses the old epoch.
4. **The same account on the same device keeps its epoch**, also after an hour without signal [proven C6]. The epoch
   changes only when the recorder changes.
5. **Renewal** every 20 seconds while the match is open and there is signal, and with every list of commands. Expiry is 60 seconds
   after the last contact. It decides which question is asked, not who may record:

| | Question on the second phone |
|---|---|
| last heard from under 60 s ago | "Ahmad's iPhone is recording this match right now. Take over?" |
| longer ago | "Ahmad's iPhone is recording this match. Last contact 6 minutes ago: it may still be recording without signal. If you take over, what it recorded since then will be shown to you and not counted by itself." |
| an older app version recorded something | "This match is being recorded with an older version of the app. Take over?" |

6. **Handing over** (leaving the match with nothing waiting) releases it, so the next device is not asked [proven C16].
7. **The end of a match** gives the same device the next match's lease with epoch 1.

Two phones that ask at the same moment: one is granted, one is told who has it [proven C2]. A takeover during a running list:
the list is applied whole before it, or refused whole after it [proven C8].

**Why expiry does not free the match.** With an ordinary lease, a phone that has been away for a minute has lost the right
to write. Here that is the normal case: the coach stands on a pitch without signal and records. The trade-off, openly:

- *A phone without signal can always go on.* The price is that the server cannot promise it will count what is
  recorded there: somebody may take over meanwhile.
- *Nobody is locked out by a dead phone.* The price is that a person has to say so, and may have to sort out a few
  events afterwards.
- What is ruled out is the worst case: both records being applied, and goals counted twice.

**Whose time decides.** Phone clocks were a minute wrong in practice (`src/lib/serverClock.ts`). Expiry and epochs use only the
database's clock. The lease answer carries the server's time, so each recorder measures its own difference when it opens a match.

**The old phone comes back after a takeover.** It sends its queue first, then asks for the lease.

1. Every command carries the old epoch, so all of them are `taken_over` and kept in the history. Nothing is applied [proven C7].
2. The old phone lists them and turns into a watching screen.
3. The recording phone shows: "2 entries from Ahmad's iPhone aren't counted: ⚽ Sami 3:10, 🟥 Omar 4:02." Clock changes are not
   offered; the new recorder has run the clock since.
4. **Count it** sends a *new* command that names the old one (`payload.adopts`). It gets the time and place on the
   timeline the event had. Each can be counted once, whoever taps [proven C7]. **Leave it out** hides it on that phone.

Why they are not applied by themselves, even those from before the takeover: the person who took over saw 0-0 and may have entered
the missing goal himself. The server cannot tell "the same goal entered twice" from "two goals". A person who was
there can, and the screen helps him by pointing out an equal entry ("same player, 40 seconds apart").

## 8. Undo

An undo names the event it takes back. Today it means "the last one on my screen".

- **Goal with assist:** both rows go, the score follows [proven C10].
- **After later events:** allowed for goals, cards and interceptions [proven C10]. The button goes on offering the last event; the timeline
  can offer the others.
- **Twice** (two taps, two screens): the second is accepted and does nothing. It never reaches the event before [proven C10].
- **Something that was refused:** accepted, does nothing, and the phone drops the refused command together with its undo. Nobody has to look at either.
- **Swaps** move players, so a later swap may build on an earlier one. Undoing is possible only while both players are still where
  *this* swap put them; otherwise `later_swap`: "Undo the later swap first" [proven C11]. A goal scored in between stays with the team it counted for.
- **Clock commands** are not undoable, as today; the coach pauses or starts again.
- **After the end of the match:** refused; the session page corrects.

## 9. Recording without signal

- The queue belongs to the account and the device, as in pull request #89, and is saved before anything is sent. Shown is
  *last state from the server + the commands still waiting*, as `overlayPending` does today.
- **Order:** one list at a time, in the order of `seq`. Matches of one session go in order too, because the next
  match exists only once the one before has been ended. Sessions and leagues do not hold each other up.
- **A gap** (`seq` 7 arrives, 6 never did) holds everything from 7 on; the answer names the number expected [proven C9]. It
  happens when two requests overtake each other, and solves itself.
- **A gap that cannot be closed** (the phone's storage was damaged) would hold the queue for ever. The phone then sends `lost` for the
  missing number and tells the coach that one entry was lost on this phone [proven C9].
- **Partial lists:** a list is one transaction. Either its decisions are all saved or none is, and sending it again is always safe.
- **Size:** up to 50 commands, each up to 4000 characters. Fifty took 0.1 to 0.2 seconds on the test computer, one under 15 ms [measured L2, no network].
  On a weak signal a small list gets through more often: start with 10, and double after each success.
- **Late commands for a finished match** are refused as `match_finished` and listed. If the match should have had that goal, the owner
  corrects it, and sees the result change while he does.
- **The clock.** `occurredAt` is used, but never as later than now and never as earlier than the last accepted command. Ten minutes recorded without
  signal give the right clock afterwards; a phone an hour fast or slow moves nothing by an hour [proven C14]. A command that came too late keeps its own time,
  or an event counted later would land at the wrong place on the timeline.
- **The end of a match without signal** works on the server: the phone chooses the next match's id and can send the end and the next
  match's first goals together [proven C13]. Today the app insists on signal there. Recommended: keep that in the first version, allow it later (decision 4).

## 10. Conflicts in plain words, and what visitors see

The recorder's screen never asks a technical question. Beyond the texts in sections 4 and 7:

- **On top of the match:** "Recording on this phone" / "Watching: Ahmad's iPhone is recording" with **Take over** / "Recording without signal, 4 entries waiting".
- **Ending a match with another score than the server's:** "The score is now 2-1, not 1-1. Please check and end the match again." A goal and the end of the
  match racing each other end either with the goal counted and that message, or with the match ended and the goal in the list, never with a
  winner that contradicts the score [proven C12].

### Realtime

Published today: `matches` and `match_events` with all columns, `sessions` with id and status. The public page listens
to all three and loads the whole session again 200 ms after anything arrives.

- **What is sent: "something changed, the match is now at version 17".** In practice this is the `matches` row, which is published anyway
  and changes with every command, a card and its undo included [proven L1]. The page stops listening to `match_events`, which saves
  a message per event and ends T11.
- **Order and loss.** Realtime promises no delivery. The version makes that harmless: a page ignores a version it already has, and loads the state
  when it sees a higher one. Versions may skip; only the state counts, never a sum of messages.
- **Reconnecting:** `useRealtime` already loads again when the channel is (re)joined, the browser is online again, or the page is visible again. New: while a match
  is running, ask for `id, state_version` every 60 seconds and load only when it differs. That also covers deleted matches.
- **Load.** Supabase checks every change against every listener's rules, and its documentation lists 200 connections and 100 messages a second for the Free plan, 500 and 500
  for Pro. A goal sends two messages per visitor today, so a hundred visitors are already 200 at one moment. Which plan the project has was not looked up. Past some hundred visitors
  the answer is a small public broadcast from the database ("match, version"), fed by the same number; nothing else in this design would change.
- **Lease renewals are never published.** `match_leases` is a table of its own for that reason, and because who records on which phone is nobody else's business.

## 11. Who may do what

| | Record | Take over | Correct a finished match | Read the history |
|---|---|---|---|---|
| owner of the league | yes | yes | yes | yes |
| referee with a right to the match, its session or the league | yes | yes | no | yes, of those matches |
| superadmin | no, as today | no | no | no |
| other coaches, visitors | no | no | no | no |

**`league_members`:** account, league, and optionally one session or one match; an end time; the time it was revoked. The owner
writes it. A referee gets **no table rights**: he records through the function only, and the rows he may touch are the function's business
[proven P3]. Reading the session works through the public rules.

- **Revoked while without signal:** the next request is answered `not_allowed`, at once, although the login is still valid. Nothing is stored. His entries stay on his phone, and the
  screen says so; if he gets the right back, they go through [proven P3].
- **A right that simply ran out:** proposed is that commands under an epoch granted *before* the end still count for 24 hours, so a referee who recorded the last
  match without signal does not lose it at midnight. Taking over or opening another match is not possible in that time. Not in the prototype, which stops at the end time.
- **Disabled accounts** (the owner's, or the referee's): nobody records in that league; commands wait and go through when the account is enabled again [proven P4].
- **Features:** `cards` and `swaps` are today only hidden in the app. The function refuses them. This is new and deliberate.
- A stranger gets the same answer for a match that exists and one that does not [proven P1].

**Direct table writes** by the owner stay possible for matches recorded the old way. For a match recorded with commands a guard (triggers on `matches`, `match_events`,
`team_players`) refuses them, also from the owner's own login, and also `finish_match` [proven M1]. It tells an app from the server's own functions by the database role, not by a flag an app could set.
Deleting a whole match or session stays the owner's right.

## 12. Old and new app versions on one match

This is the hardest part. An installed web app or an open tab can run for days with code from before. `registerType: 'autoUpdate'` replaces the service worker, but an
open page keeps its old code until it is loaded again [read]. No flag in the new app can stop the old one; only the database can.

**The rule: a match is written either directly or with commands, never both.** Merging the two on one match was considered and rejected: an old phone's score and clock are absolute values
without a place in the order, and its undo says "the last one", not which one.

**The moment of the switch** is the first time a new app opens the match, in a league that is switched on:

- Match not started, no events: switched silently.
- Already being recorded: the new app asks first (section 7). Until a person says yes, the old app goes on as before [proven M3].
- An old app's goal arriving in that very moment: if the match still seems free, the guard takes its lock and looks again. A guard that looks only once lets that goal in, into a
  match that is already recorded with commands [proven M2, both ways].
- In one session, old and new may take turns, match by match [proven M6].

**What the old phone does then.** The guard answers with HTTP 503. The outbox of `main`, and that of pull request #89, take that as "the server can't just now": they keep the change and everything
behind it on the phone [proven M1 with both]. Any ordinary refusal would make the version on `main` **delete** the goal and show a number. The honest cost:

- The old screen goes on showing its own goals and says "No signal", which is not the reason. The message for the real one ("Reload the page") reaches only the actions outside the outbox.
- Its queue stands still, also for other matches, until the page is loaded again.
- "End match" does not work there.

**After the reload** the new version finds old entries for a match with commands. It does not send them. It lists them like entries after a takeover: goals, cards and interceptions can be counted with one tap, under their
old id, so one that had reached the server before is not counted twice [proven M3 for the id; the screen is not built]. Old scores and clock values are dropped, because the server has its own. Old swaps and undos are shown in words, to do again by hand.

**Back to the old way** (`switch_off` for a league): open matches accept direct writes again and an old app goes on at once [proven M5, M6]. What it had held then goes through as well [proven M6], so a goal that somebody entered again meanwhile is there twice; the coach of that match has to look at the timeline once. Commands still on phones are `not_enabled` and stay there.
When the league is switched on again, the epoch goes up even for the same phone, so nothing from before slips in [proven M5]. Finished matches stay guarded, because an old phone may still hold goals for one of them [proven M6].

**What the rule does not solve:** a match that is recorded by two *old* phones keeps T3, T5, T6, T8 and T9 until its league is switched on and the phones have the new version.

## 13. Getting there

Each step is released, watched and undone by itself. A database step always comes before the app that needs it, as in earlier releases. Every step needs the owner's go-ahead.

| | Step | Who notices | Undo |
|---|---|---|---|
| 0 | Pull request #89 live for two weeks. Read-only queries on the live data: scores that disagree with their events, match numbers used twice in a session. The app offers "New version: reload" outside a running match. | coaches: refused entries are listed | the previous app version |
| 1 | **The database counts the score**, finished matches stay finished, `state_version`. The public page then listens to `matches` only and asks every 60 s. | T1, T2, T4, T7 and T11 are gone, also for old tabs | drop two triggers and the column; the scores stay as they are. The public page must treat a missing version as "always load" |
| 1b | Match numbers unique per session, once step 0 has shown that none is used twice. `finish_match` and "Start next match" take the match that is there already. | T10 is gone | drop the index |
| 2 | Tables, functions and guard, with every league **off**. | nobody: the app works as before and the existing database rules tests pass [proven C1 and section 15] | `2-rollback.sql` |
| 3 | The web app learns commands: it asks for a lease, and on `off` it works as today. `correct_match`, the list of uncounted entries, the handling of old queues. | nobody, while off | switch off what is on, **then** the previous app version |
| 4 | Switched on for a test league, then one real league for three match days, then one after the other. | the coaches concerned | `switch_off` for the league, in the middle of a match if need be |
| 5 | The mobile app. It knows commands **only**. In a league that is off it can watch but not record. | | not offering it |
| 6 | Referees: `league_members`, accounts, screens. | owners | revoke all rights |
| 7 | Closing the old way: 30 days without a direct write, then commands for every new match. Later the owner loses insert, update and delete on `match_events` and most of the update on `matches`, and `finish_match` goes. | an app version months old | put the rules back |

- **Backfill:** none. Old matches stay `direct` and have no history, which is true: nobody recorded one. `state_version` starts at 0.
- **The switch is a table, not a feature key and not a column of `leagues`.** Feature keys belong to the account, and an owner may update his own `leagues` row, so he could switch himself on by accident. Only the superadmin writes the table.
- **Switch a league on while no match is open.** The guard takes no lock at all for leagues that are off, so a write that started a few milliseconds before the switch could otherwise slip past it [reasoned].
- **The order in step 3's undo matters.** Going back to an app without commands while leagues are on would leave coaches with an app the guard refuses.
- `scripts/backup.ts` lists its tables and has to learn `match_commands`, `match_lease_history` and `league_members`. Deleting a league or a match removes its history with it.

**Watching it work:**

- each night, a count of finished and open matches whose score differs from their events; expected 0;
- from the history: refusals per reason and day, takeovers, entries never counted, the time between `at` and `received_at` (how long phones are really without signal);
- direct writes still happening, per league and day, counted by the guard into a small table, as the measure for step 7;
- held old writes cannot be counted there, because the refusal rolls its own count back. They are in the API log as 503 on `match_events`, `matches` and `team_players`.

## 14. Other ways, and why not

| | Why not |
|---|---|
| **Merging events from all devices** (CRDT): goals are a set, the score its size | Two people who enter the same goal make two. The clock, swaps, "end of match" and the next match depend on order and cannot be merged. It solves the easy half. |
| **Last write wins, with a version number** | Fine between two phones with signal. A phone that was away is behind by definition: either all its work is rejected, or it overwrites, which is T1 to T6. |
| **A version check on every command instead of a lease** | The same problem, and the coach is asked again and again. The lease asks once. |
| **Realtime messages between the phones** | Nothing is stored, nothing is ordered, and it needs signal on both sides. Good for telling, not for deciding. |
| **An Edge Function** instead of SQL | It could share the TypeScript rules. But the decision needs a row lock over several statements, so it would call a database function anyway, with one more network hop, one more thing to deploy and a service key that bypasses the rules. The comparison test (R1) gives most of the benefit. |
| **One function per command type** | Order and the lock over a list recorded without signal would be back in the client. |
| **Strict lease: expired means not allowed** | Stops the recording exactly where the signal is bad. |
| **Counting late commands from before the takeover by themselves** | Double goals whenever the person who took over had already entered what was missing. |

## 15. What the prototype showed

`docs/superpowers/prototypes/match-sync/`: SQL on top of all real migrations, on a local Supabase with Postgres 17, PostgREST 14.18, real logins and Realtime 2.140.3. `today.mjs` shows the failures of section 2, `check.mjs` the claims below. Requests that have to collide are held at a lock by another connection and then let go together. The
"old app" is the repo's own `outbox.ts` and `pitchOps.ts`; everything was also run with the outbox of pull request #89. The last version of the code ran four times, twice with each outbox: 36 of 36 claims of `check.mjs` each time, and 11 of 11 failures of `today.mjs` once with each.

| | Claim | Result |
|---|---|---|
| S1 | With the database counting, two phones with today's app lose no goal, and half an action is enough | held |
| S2 | Counting inside the `UPDATE` is enough | **did not hold**: 1-0 instead of 2-0. Held with the lock first |
| S3 | 40 goals and 15 undos at once from ten connections: no error, right score | held |
| S4 | A finished match keeps status and clock; correcting by hand and deleting still work | held |
| S5 | Step 1 also fixes the winner after a late goal | **does not**: an old app's late goal cannot be told from a correction by hand |
| C1 | Switched off, nothing changes | held |
| C2 | Two leases at the same moment: one granted, one held | held |
| C3 | One command ten times at once | held: one goal, ten equal decisions |
| C4 | Answer lost, request abandoned by the phone, sent again | held |
| C5 | Same id, other content | held: refused, nothing changed |
| C6 | A phone without signal goes on after expiry | held |
| C7 | After a takeover nothing old is applied; each event can be counted once, at its own time | the time **did not hold** at first (section 16), held after the change |
| C8 | Takeover during a list: before or after it, never in the middle | held, both orders seen in 12 rounds |
| C9 | Gaps hold, overtaking requests recover, `lost` closes a gap | held |
| C10 | Undo with assist, after later events, twice at once, of something refused | held |
| C11 | Swap chains; a swap from an old screen | held |
| C12 | A goal against the end of the match, 10 rounds | held: never a winner against the score |
| C13 | The end of a match and the next one's first goal, sent together later | held |
| C14 | Clock recorded without signal; a phone an hour wrong | held |
| C15 | Values that can never be saved do not block the queue | held after the change in section 16 |
| C16, C17 | Handing over; periods, extra time, shoot-out leave today's columns | held |
| M1 | Old app against a match with commands: nothing gets in, its phone keeps all | held, with both outboxes |
| M2 | A guard that looks once, without a lock, is enough | **did not hold**. Held with the lock |
| M3 | A match an old app records is not switched unasked; its ids are recognised | held |
| M4 | Old swaps, goals and ends of match while the recorder swaps | teams right, but **5 deadlocks in 15 rounds** at first; none in 40 after the change |
| M5, M6 | Back and forth in the middle of a match; taking turns match by match | held |
| P1–P4 | Visitors, strangers, superadmin, owner by hand, referee, revoked, disabled | held |
| R1 | SQL and TypeScript rules agree | held, 1800 cases |
| L1 | Visitors hear every command through `matches` alone | held, after about half a second |
| L2 | Speed | one command 6–12 ms, fifty 110–220 ms, on this computer |
| Z1 | Both undo scripts leave the tables as they were | held |

The repo's database rules tests (`supabase/tests/tenancy.test.sql`) pass on the local database as it is, with step 1, and with steps 1 and 2.

To see whether the claims would notice a mistake, single safeguards were taken out of the SQL, one at a time, and the checks run again:

| Taken out or changed | Claims that failed |
|---|---|
| the lock on the match in the apply function | C3, C9, C10, C12 |
| the epoch check | C7, C16, M5 |
| the `seq` gap check | C9 |
| the score the coach saw, at the end of a match | C12 |
| comparing the content of a known id | C5 |
| the check for a later swap in an undo | C11 |
| the permission check | P1, P3, P4 |
| a new epoch after switching off and on | M5 |
| the guard looks once, without a lock | M2 |
| the guard always locks, without a first look | M2, M4 |

**Not tested:** real phones, Safari and the background behaviour of installed apps; the hosted gateway and the hosted Realtime (their versions, and how they pass on a 503, may differ); many visitors at once; any screen; `correct_match`; `suspension_end` and `shootout_start`; the history of leases; the 24 hours after a right ran out; the list of old entries; the clean-up after 180 days; counting direct writes; two tabs of one browser sharing one `seq` (needs the lock that pull request #89 has); a session closed while a match in it is still open.

## 16. What the prototype changed in this design

1. **Count after the lock, in a statement of its own** (S2).
2. **The guard decides under the match's lock** (M2). A plain look at `recorded_by` lets a write through that arrives during the switch.
3. **The guard looks first, and only locks a match that still seems free** (M4). An old app's swap or undo already holds its own row when the guard runs. If the guard then waits for the match while the recorder holds the match and wants that row, the database has to break a deadlock; that took a second each time and the recorder's command was the victim in two of five cases. A refusal after a plain look needs no lock. An extra rule for this case (never wait, refuse at once) was tried too and taken out again, because leaving it out changed nothing.
4. **Late commands keep their own time.** The rule "never earlier than the last accepted command" moved a goal from 0:50 to the moment after the new recorder's last goal, and so to the wrong place on the timeline (C7).
5. **Epoch 0 is not "taken over"** (C2). A device that never had a lease must not show up in somebody's list of uncounted entries.
6. **Bad values anywhere in a command are that command's refusal.** At first a malformed `occurredAt` was an error of the whole list, and would have come back for ever (C15).
7. **Switching a league off leaves finished matches guarded** (M6). Otherwise old phones' held goals would have rushed into matches long over.
8. **`state_version` moved from the commands to step 1**, because T11 showed that visitors already miss changes today.

## 17. Decisions for the owner

| | Question | Recommendation |
|---|---|---|
| 1 | Should only one phone record a match at a time, while the others watch? | **Yes.** It is the one rule that makes everything else safe, and it is how matches are recorded in practice. |
| 2 | Someone takes over, and later the first phone comes back with goals it recorded without signal. Count them automatically? | **No: show them, and let the coach tap "Count it".** Automatic counting would double every goal the second person had already entered. |
| 3 | May anyone who can record the match take it over without the first person agreeing? | **Yes, after a clear question.** The first phone may be flat or lost. The history shows who took over and when. |
| 4 | Should ending a match work without signal? | **Later.** First as today, with signal. The server is ready for it, so it can be allowed once the rest has proven itself. |
| 5 | Should the server also refuse cards and swaps in leagues where they are switched off? | **Yes.** Today they are only hidden. |
| 6 | A referee's right: for how long, and for what? | **For one session, ending by itself the next day**, or for a single match. For the whole league only as an assistant coach. |
| 7 | How long to keep the history of who recorded what? | **180 days.** Long enough for any dispute; the match itself stays for ever. |
| 8 | Do the first step (the database counts the score) soon, without waiting for the rest? | **Yes.** It is small, ends five of the eleven proven failures, and needs no new app. |
| 9 | During the change, an old open tab on a match recorded the new way will say "No signal" until it is loaded again. Acceptable? | **Yes, with a word to the coaches of the first leagues.** The alternative is an error that makes the old version throw the goal away. |
| 10 | Awarded results (a team did not show up)? | **Not now.** They can be added later without changing this design. |

Open questions for the builders:

- Which Supabase plan the project has, and how many visitors a busy match has.
- Whether any live match has a score that differs from its events, or a number used twice (step 0).
- Whether a session may be closed while a match in it is still being recorded. Today it may, and this design leaves it.
- Whether the hosted gateway passes 503 on unchanged. If it did not, M1 would fail in production, so this is the first thing to try in the test league.
