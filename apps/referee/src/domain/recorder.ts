import type { CommandLog } from '../ports.ts'
import { elapsedAt } from './clock.ts'
import { refusal, replay, type MatchState, type Refusal } from './match.ts'
import type { Action, MatchSetup, Moment } from './types.ts'

export interface RecorderDeps {
  setup: MatchSetup
  accountId: string
  deviceId: string
  leaseEpoch: number
  log: CommandLog
  /** Server time in milliseconds. */
  now: () => number
  newId: () => string
  /** Called after a command is saved, to send it on. */
  onSaved: () => void
}

/**
 * One open match. Buttons, and later voice, record through here and nowhere else.
 * The state always comes from what is on the disk, so the screen never shows something that was not saved.
 */
export class MatchRecorder {
  private readonly deps: RecorderDeps
  private readonly listeners = new Set<() => void>()
  private state: MatchState

  constructor(deps: RecorderDeps) {
    this.deps = deps
    this.state = this.load()
  }

  readonly getState = (): MatchState => this.state

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly elapsed = (): number => elapsedAt(this.state.clock, this.deps.now())

  /** Server time in milliseconds: the clock that `occurredAt` is read from, for what is counted from it, such as a suspension. */
  readonly now = (): number => this.deps.now()

  /** Taken when the referee starts an action. Passing the same one twice records it once. */
  moment(): Moment {
    const now = this.deps.now()
    return {
      commandId: this.deps.newId(),
      occurredAt: new Date(now).toISOString(),
      clock: { period: this.state.clock.period, elapsedSeconds: elapsedAt(this.state.clock, now) },
    }
  }

  /** Null once it is saved, otherwise why it can't be. Throws when the phone could not save it; then nothing has changed. */
  record(action: Action, moment: Moment = this.moment()): Refusal | null {
    const problem = refusal(this.deps.setup, this.state, action)
    if (problem) return problem
    const { setup, accountId, deviceId, leaseEpoch, log, onSaved } = this.deps
    log.append(accountId, { v: 1, ...action, ...moment, matchId: setup.matchId, leagueId: setup.leagueId, deviceId, leaseEpoch })
    this.state = this.load()
    for (const listener of this.listeners) listener()
    onSaved()
    return null
  }

  private load(): MatchState {
    const { setup, accountId, log } = this.deps
    return replay(setup, log.read(accountId, setup.matchId))
  }
}
