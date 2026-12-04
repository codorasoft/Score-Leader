// The match screen's waiting changes as they are saved on this phone, for what must know about
// them without loading the outbox itself (see outbox.ts)
export const OUTBOX_KEY = 'scoreleader.outbox'

export function parseChanges(raw: string | null): { id: string; owner?: string }[] {
  try {
    const saved = JSON.parse(raw ?? '[]')
    return Array.isArray(saved) ? saved.filter((op) => op && typeof op.id === 'string') : []
  } catch { return [] }
}

export function savedChanges() {
  try { return parseChanges(localStorage.getItem(OUTBOX_KEY)) } catch { return [] }
}

// The changes the server refused, until their account has seen them
export const refusedKey = (owner?: string) => `${OUTBOX_KEY}.refused${owner ? `.${owner}` : ''}`

export function hasRefused(owner?: string) {
  try { return parseChanges(localStorage.getItem(refusedKey(owner))).length > 0 } catch { return false }
}
