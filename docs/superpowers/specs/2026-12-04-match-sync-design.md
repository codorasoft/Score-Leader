# Cross-device Match Safety — Design Spec

**Date:** 2026-12-04, revised the same day after an independent review (section 12)
**Status:** Draft for the owner. Nothing here is deployed.
**Based on:** `main` at 2b84309. The outbox of pull request #89 (draft, at a0e8b8b) is taken into account.

How to read the claims: **[proven S3]** was seen on a real local server by that test of the prototype (section 11).
**[read]** follows from the code at the place named. **[reasoned]** is an argument nobody has tested.

## 1. Goal and recommendation

A coach records a match on one phone, often without signal. A second phone, a second tab or, later, the mobile app
must not be able to damage that record, and nothing a coach recorded may vanish silently.

Recommended is a path of small steps. Each is useful alone, and each can be taken back:

| Step | What | Size |
|---|---|---|
| 0 | Pull request #89 goes live. Two read-only questions to the live data. | written, not merged |
| 1 | **The database counts the score**, and a finished match stays finished. | one migration, no new app needed |
| 1b | A match number exists once in a session. | one index |
| 2 | **Four small functions** for what two phones can still spoil: swap, undo, clock, end of match. Two rules for late goals and wrong winners. | one migration, a small app change |
| — | *Stop and look for a month.* For coaches with two phones, this may be enough. | |
| 3 | **One recorder per match, and commands.** Needed for the mobile app and for referees. | the large step |
| 4 | Referees who don't own the league. | |
| 5 | The old way of writing is closed. | |

Steps 1 to 2 end ten of the eleven failures seen today on phones that have the new app, and seven of them for old open
tabs too (section 3). There is still only one way to write a match. Step 3 brings a second one beside the old, and that is its real cost.

## 2. What happens today

Every writer of a running match writes straight into the tables; the rule is "the owner writes in his league":

| What | Where | How |
|---|---|---|
| goal, own goal, card, interception, swap, undo | `src/utils/pitchOps.ts`, sent by `src/lib/outbox.ts` | 1 to 4 requests per action |
| score | `pitchOps.ts:31` | an absolute number from what that phone last saw |
| clock, periods | `src/hooks/useMatchTimer.ts:26-41` | absolute columns; `start` also writes `status: 'active'` |
| score repair | `src/hooks/useMatchData.ts:62-69` | after a reload, if goals and score disagree and the match is not over |
| end of match | `finish_match` (`20261014000001_atomic_match_steps.sql`) | result and next match worked out on the phone |
| early return from a red card | `src/components/SuspensionCountdown.tsx:30` | direct, and an error is not looked at |
| goals and winner of a finished match | `src/pages/admin/SessionDetailPage.tsx:132-167` | direct, several requests |

The match screen does not listen to other devices [read: `useMatchData` has no subscription, only the public page has].
Two phones go on from different pictures of the same match.

## 3. The failures, and which step ends them

Seen with the app's own `outbox.ts` and `pitchOps.ts` on two phones of one coach, and the same eleven with the outbox of #89
[proven, `today.mjs`].

| | Failure today | Old tabs | With the new app |
|---|---|---|---|
| T1 | Two goals from two phones: two goals on the timeline, score 1-0 until a reload repairs it | step 1 | step 1 |
| T2 | The same, for good, when the match is ended in between | step 1 | step 1 |
| T3 | Late goals on a finished match: score 1-2, recorded winner the team with 1 | step 2 | step 2 |
| T4 | A late "start" makes a finished match active again | step 1 | step 1 |
| T5 | A late "pause" turns a running match back from 5:00 to 2:00 | stays | step 2 |
| T6 | Two swaps of one player: teams of 3, 2 and 1 | stays | step 2 |
| T7 | Signal lost between a goal and its score: everybody sees the goal and 0-0 | step 1 | step 1 |
| T8 | A match is ended while another phone holds unsent goals | step 2 reports them | step 2 reports them |
| T9 | Both phones end the match differently: the second is told "saved" and shows its own result | stays | step 2 |
| T10 | "Start next match" on two devices makes two matches with one number | step 1b | step 1b |
| T11 | A card taken back never reaches a visitor's page | step 1 | step 1 |

Nobody can prevent T8: the goals are on a phone that can't be reached. But they are neither applied to a match that is over
nor lost: the phone lists them by name (#89), and the coach corrects the match on the booking's page.

#89 already stops one order of T6 (the first player of the late swap is gone) but not the other (the second one is gone)
[proven, `today.mjs` T6].

Two smaller ones: "Return early" without signal is lost [read], which step 2's app change ends. And an undo whose event is gone
already lowers the score from an old number until the repair [reasoned], which step 1 ends.

## 4. Step 1: the database counts the score

`1-score-from-events.sql`. No new app is needed, and old open tabs profit as well.

- **Locked first.** Before anything happens to an event, its match is locked. Then the goals are counted and `team1_score` and `team2_score` are set, in the same transaction.
- **What an app sends as the score is replaced by the count.** The row is still updated: an answer of "0 rows" would make #89 report a change as refused that was not [proven S1 with both outboxes].
- **A finished match stays finished, with its clock.** This holds for apps only. A migration, a repair or a service login may still change it [proven S5].
- **`matches.state_version`** goes up with every change of the match, its goals, cards and swaps. A reader can tell that it is behind.
- **The score is stored, not worked out by each reader.** About 15 files, the share images and open tabs read the two columns, and Realtime cannot publish a view.

**Old scores are safe.** Some old matches may have a score that never was their events. Installing step 1 changes no row [proven S0].
Only a goal that comes, goes or changes sides counts a match again, the same moment in which the booking's page does so today
(`recomputeResult`). A card on such a match, or a repair of `period`, `minute` or suspensions, leaves it alone [proven S5].

**Restoring a backup row by row is not safe by itself:** the goals put back would count the old match again (1-0 instead of 5-3
in the test). The trigger has to be switched off around it, as the file says at the top [proven S5, both ways]. A normal dump
loads the rows before it creates triggers [reasoned].

**More messages for visitors, until their page changes.** A goal with assist sends 3 changes to a page today. With step 1 it is
5, and a card 2 instead of 1. A page that listens to `matches` alone gets 3 and 1, and hears of everything, an undone card
included [proven S6]. So the public page drops its subscription to `match_events` in the same release. It also asks for
`id, state_version` every 60 seconds while a match is running: Realtime promises no delivery, and a deleted match is not announced.

**Undo:** `1-rollback.sql`. The scores stay as they are.

### Step 1b

A unique index on session and match number. It cannot be built while a session has a number twice, and the query at the top of
the file finds those [proven N0]. With it, "Start next match" on two phones makes one match. If the app ends a match at the very
moment the next one is being set up by hand, nothing is saved, the app says so, and a second tap works [proven N1].

## 5. Step 2: four functions and two rules

`2-interim.sql`. Each function does everything or nothing, and only if the match is still as the phone saw it. They run with the
caller's rights, like `finish_match`, so the existing rules decide who may. They can be sent twice.

| Function | Says what the phone saw | Refuses |
|---|---|---|
| `swap_players` | both players, with the teams they were in | if one has moved: "One of these players is in another team by now." |
| `undo_match_event` | the event, by its id | a swap whose players were swapped again. An event that is gone already is fine |
| `set_match_clock` | the clock before the tap, and the clock after it | if the clock was changed on another device meanwhile |
| `end_match` | the score | nothing: it answers `saved`, `score_differs` or `over_already`, **with the stored match**. The phone shows that, not its own idea |

**The clock needs no registered device.** The review proposed to take clock changes only from a device that has claimed the match.
Comparing with what the phone saw does the same without a claim, a table or a question. A phone that was away has seen an older
clock and is refused. A phone that was alone without signal sends "pause, go on, pause" one after the other, and all of them fit [proven I3].

Two rules in the database hold **for every app version**:

- **A match never ends with a winner its score doesn't have.** An old tab with an old score is refused, and the server's message says what the score is now [proven I5]. Today's app only sends results that fit its own score (`decideResult`) [read].
- **A goal, card or interception recorded at the pitch is refused when its match is over.** It can be told from a correction by hand: the match screen always sends the clock (`elapsed_seconds`), and the booking's page never does [read: `pitchOps.ts`, `SessionDetailPage.tsx:141-153`]. A goal that had been saved and is only sent again is not refused [proven I6]. **This needs #89 first:** the app on `main` would drop the goal and show a number, while #89 lists it by name.

**The app's part is small.** The outbox needs no new kind of change: an insert into `rpc/swap_players` *is* the call, and both
outboxes send it as it is [proven I1–I3]. An old tab that shares the queue can therefore send it too. What changes: the builders for
swap, undo and clock, how the screen shows them while they wait, the end of a match, the words for a refused swap or clock, and "Return early" through the outbox.

**An unknown function is not a refusal.** If step 2 is taken back while calls still wait on a phone, they are answered 404. #89 would
list them as refused; the app release of this step has to keep them instead. Going back means: first the app, then, days later, the functions.

**What step 2 does not solve:** an old tab's own four-request swap, its pause and its undo [proven I8]. And two people who both
enter the same goal, which only one recorder per match can prevent.

### Is that enough?

For the web app with one coach per league, perhaps yes. The questions after a month: are there still refused entries, and do two
phones really record one match? Step 3 is needed when

- the mobile app is to record (it has no reason to learn the old way), or
- somebody who does not own the league is to record, or
- two people do enter the same match, and goals appear twice.

## 6. Step 3, first version: one recorder, and commands

Apps send what the coach did ("goal by Sami"), not rows. One database function decides each command in one transaction while it
holds the match, and keeps it in a history. One device records a match at a time; taking over is a tap.

An earlier, larger version of this was tested (section 11). This section has the corrected rules. **It has not been built or tested in this form.**

### 6.1 The command

```ts
interface MatchCommand {
  v: 1                       // format of this command
  commandId: string          // uuid, made once at the tap, never changed
  matchId: string
  leagueId: string
  deviceId: string           // uuid of this installation
  leaseEpoch: number         // the claim it was recorded under (6.3)
  seq: number                // the order on this phone, for people who read the history. Nothing is decided by it
  type: CommandType
  payload: object
  occurredAt: string         // the tap, in server time as this device knows it
  clock: { period: number; elapsedSeconds: number }   // what the coach saw at the tap
}
```

| Type | Payload | Refused when |
|---|---|---|
| `goal` | `playerId`, `teamId`, `assistId?`, `assistTeamId?`, `penalty?` | the clock is stopped; the player is not in `teamId`; `teamId` does not play. **Never because of the assist** |
| `own_goal` | `playerId`, `teamId` | as goal |
| `card` | `playerId`, `teamId`, `card`, `suspensionMinutes?`, `suspensionStartedAt?` (red only: the confirm, in server time; stored as `suspension_started_at`, which is `occurredAt` when it is missing) | as goal; `cards` is off |
| `interception` | `playerId`, `teamId` | as goal |
| `suspension_end` | `target` | there is no such open suspension |
| `swap` | `playerA`, `teamA`, `playerB`, `teamB`: the teams they leave | one is no longer there; `swaps` is off |
| `undo` | `target`: the event, which has the id of its command | a swap whose players were swapped again |
| `clock_start`, `clock_pause`, `period_end`, `period_start`, `shootout_start` | `period` for `period_start` | not possible in this state |
| `finish` | the score the coach saw, and the shoot-out if there was one | another score; a shoot-out is missing |

- **`teamId` is the team the player was in at the tap.** Without it, a goal entered after a swap goes to the wrong side (review, M2).
- **Own goals.** In the command, `teamId` is the player's **own** team, the same meaning as everywhere else. In the table, `match_events.team_id` of an `own_goal` stays the team it **counts for**, because every reader relies on that. The server turns it round: `team_id` is the other one of `team1_id` and `team2_id`. The mobile track's convention is confirmed.
- **Assists.** The web app offers the players of both teams on the pitch, the scorer's own first (`GoalDialog.tsx`, `MatchTrackerPage.tsx:662`), and stores the assist with that player's own team. So the server accepts an assist by any player of the two teams except the scorer. If an assist can't be counted (the scorer himself, or not on the pitch), **the goal counts without it** and the answer says `assistIgnored`. The mobile app may go on offering the scorer's team only.
- **The event's id is the command's id.** A phone can undo a goal the server has never seen, and an old app's goal is recognised and not counted twice [proven earlier, M3].
- **The rules of `matchRotation.ts` exist a second time, in SQL.** A test compares both over 1800 cases [proven earlier, R1] and has to become part of the repo's tests.

**Why no checked sequence** (review, M5). The first design demanded 1, 2, 3 without gaps. Two tabs of one browser are one device,
both take 5, and a real goal is refused for good. Order does not need the number: a phone sends one request at a time and goes on
only when the first waiting command has been answered, and a copy that arrives late is recognised by its id. `seq` stays in the
envelope because the mobile app has it and it helps to read a history.

### 6.2 Answers, and when a command may leave the phone

| Status | Meaning | The phone |
|---|---|---|
| `accepted` | done now | done |
| `duplicate` | decided before; `original` has that decision | does what `original` says |
| `refused` | decided, and kept in the history | moves it to the list for a person. Never sends it again |
| `deferred` | nothing was decided | keeps it and everything after it |

**Only `accepted`, `duplicate` or `refused`, written by the function for this command, takes it out of the queue.** Every other
answer (400, 401, 403, 404, 409, 5xx, none) means: keep everything, stop, try again later, and show it if it lasts. A wrong
migration, a missing function or a gateway with a bad day must not be able to throw goals away.

**`deferred` has a way out.** Its reasons are `not_enabled`, `unknown_match` and `newer_version`. After a minute the screen says
which entries wait and why, in words with player and time, with **Copy** (to paste them into a message) and **Discard** (asks first).
Without that, a right that was taken away would block the queue for ever. The same list shows what an HTTP error holds up.

- **`unknown_match`** is one answer for "deleted", "never existed" and "not yours". The first design refused commands for a match it did not know and kept nothing of them (review, M4).
- **`v`:** a newer one than the server knows is `newer_version`, deferred. A missing or outdated one is refused as `app_too_old`, because waiting would not help.
- Bad values inside a command are that command's refusal (`invalid`), and the ones after it go on [proven earlier, C15]. A collision with another row is an error of the request instead, because another try can work.

### 6.3 Who records: the claim

1. **Opening a match claims nothing.** It shows the match and who records it. A coach who only looks must not send another one away (review, M1).
2. **The first recording tap claims it** ("Start", or a goal). The claim says which epoch the phone saw (0 for a match nobody has recorded) and is granted only if that is still so: `claim_match(match, device, label, seen_epoch)` gives epoch `seen + 1`. The same call sent twice gives the same answer.
3. **The claim may wait in the queue like any command.** The phone knows the number it will get. So a coach who opened the match with signal can start it without. If somebody else was first, his commands are late entries (6.4).
4. **Another phone records:** it is named, with its last contact. **Take over** is a second tap, needs signal, and claims from the epoch that was shown.
5. **Renewing never grants anything.** `renew_match(match, device, epoch)` says that this phone is still there and hears who the recorder is. In the first design a forgotten screen could get a released match back by renewing (review, S3). There is no release any more, because the question costs one tap.
6. **Time takes nothing away.** The last contact only decides whether the question says "is recording right now" or "last contact 6 minutes ago, it may be recording without signal". A phone without signal goes on for as long as it likes [proven earlier, C6].
7. **The question also comes** when this match, or the one before it in the session, was recorded the old way: an old tab may be about to start it.

The epoch is a fence: a command under an older epoch changes nothing [proven earlier, C7, C8]. Only the database's clock counts for "last contact".

**The trade-off, openly.** A phone without signal can always go on; the price is that its entries may not count if somebody took
over meanwhile. Nobody is locked out by a dead phone; the price is that a person has to say so. Ruled out is the worst case, both
records being applied.

### 6.4 Late entries

After a takeover the first phone still sends what it recorded. Those commands are `refused` as `taken_over` and kept. Both phones
show them, with player and time: "Not counted, from Ahmad's iPhone: ⚽ Sami 3:10".

**Nothing is counted by itself, and there is no "Count it" button in the first version.** "Enter again" opens the ordinary question
with that player and time filled in. What the coach confirms is a new command, with the team the player is in now. If he has changed
sides since, the coach corrects the match after its end, where he chooses the team. The button of the first design credited the wrong
team after a swap and needed rules of its own.

### 6.5 Times, undo, the end of a match

- **`occurredAt`** counts, but never as later than now, never as earlier than the command before it, and **never as earlier than the claim**. Without the last rule, a phone that is an hour slow starts the clock an hour ago (review, S2). An event shows the clock the coach saw.
- A claim that waited in the queue was made without the server's clock, so for it the limit is the moment the phone last heard from the server [reasoned].
- **Undo** takes back the event it names, with its assist. A second undo does nothing. Swaps are undone from the end of the chain [proven I2 with step 2].
- **The end of a match needs signal in the first version, as on the web today** (`withSettledScore` waits until everything is sent). `finish` carries the score the coach saw; the server works out the result and the next match.
- **So a pitch with no signal at all stops after the first match.** That is no step back from today, but it matters more for a referee app, and the owner should know. What the coach can do: record the whole first match, then find signal for a few seconds, or use another phone's hotspot, to end it and open the next one. From there he needs none until that match's end. If there is none all evening, he enters the other results afterwards on the booking's page. Ending without signal worked on the server in the earlier prototype (C13) and is the first thing to bring back (section 8).

### 6.6 The function

`apply_match_commands(p_commands jsonb)`: 1 to 50 commands of one match and one device, up to 4000 characters each.

- **The match row is locked first.** Then all commands are decided in order, each with its own savepoint. Everything is one transaction, so sending the list again is always safe.
- **`SECURITY DEFINER`, `search_path = ''`, for `authenticated` only**, with one helper that says who may record and is asked first. Its inner functions live in a schema the API does not expose.
- **Known id, same content:** the first decision again. **Known id, other content:** refused. Ids are unique per match [proven earlier, C3–C5].
- **History:** `match_commands` has every decided command as it arrived, with user, device, epoch, reason and effect. `matches`, `match_events` and `team_players` stay what everybody reads. An undo deletes the event row, as today, because a row marked "taken back" would be counted by every reader that does not know the mark.

### 6.7 Old app versions

An open page keeps its old code until it is loaded again [read: `registerType: 'autoUpdate'` without a reload]. So only the database
can keep old and new apart, and **a match is written either directly or with commands, never both**. `matches.recorded_by` says
which. It changes when a new app claims the match, in a league that is switched on.

- **The guard** refuses direct writes to a match recorded with commands. It looks first, and only locks a match that still seems free: without the lock a goal slips in during the switch, and without the first look there are deadlocks [proven earlier, M2, M4].
- **An app that says nothing about itself gets 503.** Both outboxes take it as "later" and keep the change [proven earlier, M1]. The honest cost: that phone says "No signal", its queue stands still for other matches as well, and it stays so until the page is loaded again. An old phone that has run into this does *not* take turns with a new one; the earlier test only showed that with a fresh phone each time (review, S6).
- **An app that can read it gets a specific answer.** From step 2's release on, the web app names its version in `x-client-info`, a header `supabase-js` sends anyway. It reaches the database [proven I9, locally]. Such an app is told "recorded on another device" and lists the entry. The header only chooses the words. It gives no rights.
- **The moment of the switch** can fall between the four requests of an old tab's swap and leave the teams uneven (review, S5). Step 2 makes a swap one request, which leaves only tabs from before. The claim warns when the two teams are not the size they started with.
- **A later function that runs with its owner's rights passes the guard.** A test lists all such functions that write these three tables, so a new one is noticed.
- **Order of checks:** "switched off" is answered before "match is over", so an app in a league that is off never sees a new message.

**Taking it back.** `switch_off` opens all matches of the league for the old way, finished ones included, so the booking's page works
again after the app has been rolled back (review, S4). Goals that old phones still hold for finished matches are refused by step 2's
rule. It is an emergency measure: what somebody entered again meanwhile is there twice. The history table is renamed and not dropped,
because it has entries nobody has looked at yet.

### 6.8 Corrections, and closing a booking

- **A finished match** recorded with commands is corrected with `correct_match(match, seen_version, change)`: add or remove a goal, choose the winner of a level match. It is for the owner only, needs no claim, has the team chosen by hand, is refused if the match changed meanwhile, and is kept in the history. **It has to exist before the first league is switched on.**
- **Closing a booking** while a match in it is being recorded asks: "Match 5 is being recorded on Ahmad's iPhone. Close anyway?" Afterwards its commands are refused as `session_closed` and listed. Today this passes silently (review, S9).

### 6.9 Who may do what

In the first version only the league's owner records, on any of his devices. The superadmin does not, as today. The commands of a
disabled owner wait, and go through when he is enabled again. `cards` and `swaps` are refused where they are off; today they are only hidden.

**Referees (step 4)** get a table `league_members`: account, league, one session or one match, an end time, and the time it was
revoked. **They get no table rights.** They record through the function only, and a right that is revoked ends at the next request
[proven earlier, P3]. The mobile track lists what the app side needs (accounts, the list of leagues, an invitation).

### 6.10 What changes for the mobile track

1. `teamId` in goals, cards and interceptions is required, as the mobile app has it. Own goals carry the player's own team. Assists: 6.1.
2. `seq` is never a reason for anything. The type `lost`, `payload.adopts` and the reasons about gaps are gone.
3. Opening claims nothing. The claim comes with the first recording tap and may wait in the queue. Renewing never grants. There is no release.
4. Only a decision of the function removes a command. Entries that wait for long need Copy and Discard.
5. `unknown_match` replaces `match_gone` and `not_allowed`, and it is deferred.
6. No end of a match without signal yet. `finish` has no `nextMatchId`.
7. In a league that is off (`off`) the mobile app watches. It never writes tables, and it does not use step 2's functions.
8. One request at a time, 1 to 50 commands of one match, and the queue first when the signal is back.

## 7. Getting there

A database step always comes before the app that needs it. Every step needs the owner's go-ahead.

| | Step | Who notices | Undo |
|---|---|---|---|
| 0 | #89 live for two weeks. Read-only on the live data: scores that aren't their events, match numbers used twice | refused entries are listed by name | the app before |
| 1 | `1-score-from-events.sql`; then the public page listens to `matches` only | T1, T2, T4, T7 and T11 are gone | `1-rollback.sql`; the page treats a missing version as "always load" |
| 1b | The index, once no number is used twice | T10 is gone | drop it |
| 2 | `2-interim.sql`, then the app that uses it | T3, T5, T6 and T9 are gone; late goals are listed | the app first, the functions days later |
| | **Look at it for a month** | | |
| 3a | Tables, functions and guard, every league **off**; `correct_match` | nobody | rename the history, drop the rest |
| 3b | The web app learns commands; on `off` it works as in step 2 | nobody, while off | switch off, **then** the app before |
| 3c | A test league, then one real league for three match days, then the others. Never while a match is open | those coaches | `switch_off` |
| 3d | The mobile app | | not offering it |
| 4 | Referees | owners | revoke all rights |
| 5 | Commands for every new match; the owner loses direct writing to `match_events` and most of `matches` | very old apps | put the rules back |

- **Backfill:** none. Old matches have no history, which is true. The switch per league is a table of its own that only the superadmin writes.
- **Watching it:** each night, the number of matches whose score isn't their events (expected: the old ones from step 0) and of finished matches whose winner the score doesn't have (expected: the old ones). From step 3 on, refusals by reason from the history. How many old tabs still write is in the API log as requests without the version header, for as long as the plan keeps that log.
- `scripts/backup.ts` has to learn the new tables of step 3. The note about restoring belongs next to it with step 1.

## 8. What was cut, and when it may come back

| Cut from the first version of step 3 | Comes back when |
|---|---|
| Ending a match without signal, with the next match's id chosen by the phone | first of all, if coaches report pitches without any signal |
| "Count it" for late entries | entering them again by hand turns out to be a burden |
| `seq` as a check, `lost`, gaps | not planned |
| A claim for the next match, given with the end of this one | not needed: the claim may wait in the queue |
| `league_members` | step 4 |
| 24 hours of grace for a right that ran out | a referee really loses a match that way |
| Deleting the history after 180 days | the table is large enough to matter; at under 1 KB a command that takes years [reasoned] |
| A history of claims | the command history has device and epoch; a separate one if disputes come up |
| Counting direct writes into a table | the log is not enough |
| `switch_off` as an ordinary tool in the middle of a match | not planned, emergency only |

## 9. Other ways, and why not

| | Why not |
|---|---|
| **Merging events from all devices** (CRDT) | Two people who enter the same goal make two. The clock, swaps and the end of a match depend on order. It solves the easy half. |
| **Last write wins, with a version number** | A phone that was away is behind by definition: all its work is rejected, or it overwrites. Step 2 uses the idea where it fits, for the clock and for the score at the end. |
| **Realtime messages between the phones** | Nothing is stored or ordered, and both need signal. Good for telling, not for deciding. |
| **An Edge Function** | The decision needs a row lock over several statements, so it would call a database function anyway, with one more hop and a key that bypasses the rules. |
| **Commands at once, without steps 1 and 2** | The way there has two kinds of writers on one database for months. Steps 1 and 2 take away most of the harm first and make the guard's job smaller. |
| **A lease that really expires** | It stops the recording exactly where the signal is bad. |

## 10. Realtime and load

- What is sent is in effect "this match is now at version 17": the `matches` row, which is published anyway. A page loads again when it sees a higher version than it has, when its channel is joined again, when it is online or visible again, and when the question every 60 seconds finds a difference.
- Supabase checks every change against every listener's rules. Its documentation lists 200 connections and 100 messages a second for the Free plan, and 500 and 500 for Pro. A goal with assist is 3 messages for each visitor today and stays 3 with the changed page. Which plan the project has was not looked up. Past some hundred visitors a small public broadcast ("match, version") is the next step.
- Claims and renewals are never published.

## 11. Evidence

`docs/superpowers/prototypes/match-sync/`: SQL on top of all real migrations, on a local Supabase (Postgres 17, PostgREST 14.18,
Realtime 2.140.3) with real logins. Nothing in it is a migration. The "old app" is the repo's own `outbox.ts` and `pitchOps.ts`;
everything about steps 1 to 2 was also run with the outbox of #89.

**Steps 1, 1b and 2** (`check.mjs`)

| | Claim | Result |
|---|---|---|
| S0 | Installing step 1 changes no row | held |
| S1 | Two phones with today's app lose no goal, half an action is enough, nothing is reported refused | held |
| S2 | Counting is safe without locking the match first | **no**: 1-0 instead of 2-0. Held with the lock |
| S3 | New goals, undos, changed goals, goals moved between two matches, old scores, clocks and row locks, in random order on ten connections | **deadlocks at first** (section 12). Held after the change: 588 requests in 6 rounds, no error, both scores right |
| S4 | A finished match keeps status and clock; correcting and deleting by hand work | held |
| S5 | Old scores survive repairs and a prepared restore; migrations may touch finished matches | held |
| S6 | Messages to a page: goal with assist, card, undo of the card | measured: 3, 1, 0 today; 5, 2, 1 after step 1; 3, 1, 1 with the changed page |
| N0, N1 | A number used twice stops the index; two "Start next match" make one | held |
| I1 | Two swaps at once: one fits, teams stay even; sent twice counts once | held |
| I2 | Undo with assist, twice at once, chains, and against an old tab's undo of the same goal | **deadlock at first** (section 12), held after the change |
| I3 | A late clock is refused; a phone alone without signal is not; two taps at once | held |
| I4 | End of a match: only on the score seen; the second phone gets the stored result | held |
| I5 | Goals against the end of the match, old app and new, 20 rounds | held: never a winner against the score |
| I6 | Late goals and cards are refused, also from an old app; corrections and lost answers are not | held |
| I7 | Other coaches, visitors and a disabled coach change nothing | held |
| I8 | What old tabs can still spoil | seen, as section 5 says |
| I9 | The version header reaches the database | held, locally |
| Z1 | The three rollbacks leave the whole schema dump, and every row of eight tables, as they were | held |

All 19 claims held in six runs of the final SQL, three with each outbox, one of them with Windows line endings. `today.mjs` shows
all 11 failures with both outboxes. With step 1 installed, the old app still shows T3, T5, T6, T8, T9 and T10; with steps 1, 1b and
2 it still shows T5, T6, T8 and T9. Both outboxes give the same answer.

To see whether the claims would notice a mistake, the SQL was changed for the worse in 14 ways, one at a time:

| Taken out or changed | Claims that failed |
|---|---|
| the lock before counting; the lock only while counting | S2 and S3, each |
| counting on any change of an event; counting for a card; a moved goal counted for one match only | S5; S5; S3 |
| finished matches frozen for every role | S5 |
| a swap without looking at the teams | I1 |
| an undo without looking at later swaps; an undo that locks the match first | I2, each |
| a clock without what the phone saw | I3 |
| an end without the score the coach saw; an end that may contradict the score | I4 and I5; I5 |
| late goals let in; a goal sent again taken for a late one | I6, each |

**The repo's database rules tests** (`supabase/tests/tenancy.test.sql`) pass on the database as it is, with step 1, and with steps 1
and 1b. With step 2 they stop, because two of them end a 0-0 match with a winner. With a goal added before each of the two, they
pass. The real migration of step 2 has to bring that change of the tests.

**The earlier command design** (`earlier-commands.sql`, `earlier-commands.check.mjs`) is kept as evidence and is *not* to be built
from. The flaws the review found are listed at its top. What it showed and this version relies on: commands under one lock, sending
twice, lost answers, epochs against a takeover, undo chains, the rights of a referee, the guard, and 1800 cases of SQL against TypeScript.
On top of the corrected step 1 its 31 claims still hold (three runs).

**Not tested:** anything of step 3 in its present form, above all a claim that waits in the queue; real phones, Safari and the
background behaviour of installed apps; the hosted gateway (whether it passes 503 and the header on) and the hosted Realtime; many
visitors; any screen; `correct_match`.

## 12. Independent review

**Who and how:** another model (Claude Fable 5.2) that had written none of this read the pull request. It only read: it ran nothing
and changed nothing. Its verdict: approve with changes; step 1 can be shipped alone once S1 is done; everything after it needs M1 to M5
and a smaller scope. Each point was then checked against the code here.

| | Finding | Verdict | Why, and what changed |
|---|---|---|---|
| M1 | Opening a pending match takes it | **accepted** | `acquire_match_lease` did that. Opening claims nothing (6.3) |
| M2 | "Count it" credits the team the player is in now | **accepted** | The server looked the team up. `teamId` as seen; the button is cut (6.1, 6.4) |
| M3 | HTTP errors turn into refused goals | **accepted** | Only the function's own decision removes a command (6.2). Step 2: an unknown function is kept, not listed (5) |
| M4 | Commands for an unknown match are refused and lost; deferred ones have no way out | **accepted**, without the tombstone | One answer, `unknown_match`, deferred, with Copy and Discard. Without an end offline, the server knows every match that an app records |
| M5 | `seq` refuses real goals of two tabs | **accepted** | Confirmed in the SQL. `seq` decides nothing (6.1) |
| S1 | Step 1 counts on any change and freezes for every role | **accepted** | Only goals that come, go or change sides, and only for apps [proven S5] |
| S2 | No earliest time for the first command | **accepted** | Never before the claim (6.5) |
| S3 | A renewal can grant | **accepted** | Claim and renewal are separate, and there is no release (6.3) |
| S4 | Finished matches can't be corrected after going back | **accepted** | `switch_off` opens them again. Possible because step 2 refuses late goals (6.7) |
| S5 | A switch inside an old four-request swap | **accepted, not closed** | Step 2 makes it rare, the claim warns (6.7) |
| S6 | M6 proves less than "take turns" | **accepted** | Said so in 6.7 and in the test file |
| S7 | 503 wedges and says "No signal" | **accepted** | A version header, and 503 only for apps that send none. `x-client-info` instead of a new header, because the client sends it already [proven I9] |
| S8 | Step 1 raises the traffic first | **accepted** | Measured: 3 becomes 5, and 3 again with the changed page [proven S6] |
| S9 | A session can be closed under an open match | **accepted** | 6.8 |
| Minor | `match_gone` tells which ids exist; a missing `v` waits for ever; a collision in `finish` is final; later definer functions pass the guard; `SuspensionCountdown` ignores errors; `off` comes too late; the rollback drops the history; a log can be short | **accepted** | 5, 6.2, 6.7 and 7. The first one is small, because visitors can read matches anyway |
| Tests | C14, M6, S3 and Z1 prove less than they say; the cases of M1 to M5 are not tested | **accepted** | S3 and Z1 are rebuilt. The limits of C14 and M6 are written at the top of the old file. The cases of M1 to M5 belong to code that will not be built |
| Scope | Cut the list in section 8 | **accepted, with one condition** | The next match's lease can only go because a claim may wait in the queue. Without that, a coach without signal could not start the next match (6.3, point 3) |
| Interim | A smaller step before commands | **accepted** | It is step 2 now |
| | … with clock changes only from a claimed device | **rejected** | Comparing with the clock the phone saw needs no claim and no table, and refuses the same late pause [proven I3] |
| | … an expected score at the end solves most of T3 | **partly** | It helps new apps only, and late goals would still change a finished match. Two rules in the database close it for every version [proven I5, I6] |

**Found while checking.** Mistakes of this work that the review did not name:

1. The trigger counted only one of the two matches when an event was moved from one to the other.
2. Locking the match only at the moment of counting can deadlock with a transaction that locks it as `finish_match` does: the event's foreign key has a weak lock by then. The mixed test hit it. The old one, goals first and undos after, never could.
3. `undo_match_event` locked the match before the event, and an old tab's undo does it the other way round. They blocked each other whenever they met.
4. "An old app's late goal can't be told from a correction by hand" was wrong: the clock tells them apart.
5. "The same eleven failures with #89" had been measured with a stand-in that took every change of 0 rows for already done. With an honest one, #89 does catch the order of swaps tested then. T6 now tests the other order, and all eleven are seen with both.

## 13. Decisions for the owner

| | Question | Recommendation |
|---|---|---|
| 1 | Do step 1 soon, on its own? | **Yes.** It is small, needs no new app, and five of the eleven failures are gone. |
| 2 | Then 1b and step 2, and look for a month before the big step? | **Yes.** It is the most safety for the least new machinery. |
| 3 | After step 2, a goal that arrives when the match is over is not counted but listed on that phone. All right? | **Yes.** Today it changes the score and leaves the wrong winner. |
| 4 | Must #89 be live before step 2? | **Yes.** Without it such a goal would only be a number on the screen. |
| 5 | Step 3: only one phone records a match at a time, and the others watch? | **Yes.** It is the only thing that stops two people entering the same goal. |
| 6 | Step 3: may anybody who can record take over, without the first person agreeing? | **Yes, after a clear question.** The first phone may be lost or empty. |
| 7 | Step 3: what the first phone recorded without signal before a takeover is shown and entered again by hand, not counted by itself? | **Yes.** Counting by itself doubles every goal the second person has entered already. |
| 8 | Ending a match still needs a few seconds of signal, on the web and in the mobile app. Good enough to start? | **Yes, but ask the coaches** how often a pitch has none at all. If often, this comes first after the first version. |
| 9 | When a league uses the mobile app, does the web match screen still work for the same match? | **Yes, as a watcher,** with "Take over". |
| 10 | Should the server also refuse cards and swaps where they are switched off? | **Yes,** with step 3. |
| 11 | Referees: for what, and how long? | **For one booking, ending by itself the next day.** Not before step 4. |

Open questions for the builders:

- The live data: scores that aren't their events, and numbers used twice (step 0).
- The Supabase plan, how long its API log is kept, and how many visitors a busy match has.
- Whether the hosted gateway passes 503 and `x-client-info` on unchanged. Only step 3 depends on it.
