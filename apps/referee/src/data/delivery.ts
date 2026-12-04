import type { CommandLog, CommandSender } from '../ports.ts'

/** Sends what waits and keeps the decisions. When sending fails nothing changes, and the same commands are sent again next time. */
export async function deliver(accountId: string, log: CommandLog, sender: CommandSender): Promise<void> {
  const waiting = log.waiting(accountId)
  if (waiting.length === 0) return
  for (const answer of await sender.send(waiting)) log.answer(answer)
}

/** The only sender there is today. It has no network code: everything stays on the phone and waits. */
export const noServer: CommandSender = { send: async () => [] }
