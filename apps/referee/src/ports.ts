import type { Answer, Command, MatchSetup } from './domain/types.ts'

/** Everything the screens need from outside. Today each has one implementation that never leaves the phone. */

export interface Account {
  id: string
  name: string
}

export interface League {
  id: string
  name: string
}

export interface AuthGateway {
  /** Works offline: the account that signed in last on this phone, or null. */
  current(): Account | null
  signIn(email: string, password: string): Promise<Account>
  signOut(): Promise<void>
}

export interface LeagueRepository {
  /** Only the leagues this account may record matches in. */
  leagues(accountId: string): Promise<League[]>
  matches(accountId: string, leagueId: string): Promise<MatchSetup[]>
}

/**
 * What the referee did, on this phone. Commands are only ever added; the server's answers are kept beside them.
 * Every call is finished when it returns, so a goal is on the disk before the screen shows it.
 */
export interface CommandLog {
  /** Gives the command its number and saves it. A commandId that is already there is left as it is. Throws when nothing was saved. */
  append(accountId: string, command: Omit<Command, 'seq'>): void
  /** This account's commands of a match, oldest first, without the refused ones. */
  read(accountId: string, matchId: string): Command[]
  /** This account's commands that nothing is decided about, oldest first. */
  waiting(accountId: string): Command[]
  /** Refused commands, kept for a person to look at. They are never sent again. */
  refused(accountId: string): { command: Command; reason: string }[]
  /** Keeps a decision, and the first one is final. Only this ends the waiting of a command. A deferred one goes on waiting. */
  answer(answer: Answer): void
}

export interface CommandSender {
  /**
   * Sends in this order and returns the answers it got. No answer means: not known, send again later.
   * Throws on any error of the connection or the whole request: every command stays. How to send is in the sync design.
   */
  send(commands: readonly Command[]): Promise<Answer[]>
}

/** Small things kept between two starts of the app. */
export interface Settings {
  get(key: string): string | null
  set(key: string, value: string | null): void
}
