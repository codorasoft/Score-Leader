import { useEffect, useState } from 'react'

export type NotLoaded = { status: 'loading' } | { status: 'failed'; retry: () => void }
export type Loaded<T> = NotLoaded | { status: 'ready'; value: T }

/** Runs `load` again whenever it changes, so pass a memoized function. An answer to an older question is dropped. */
export function useLoad<T>(load: () => Promise<T>): Loaded<T> {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ of: () => Promise<T>; state: Loaded<T> } | null>(null)
  useEffect(() => {
    let current = true
    const retry = () => {
      setResult(null)
      setAttempt((n) => n + 1)
    }
    load().then(
      (value) => {
        if (current) setResult({ of: load, state: { status: 'ready', value } })
      },
      () => {
        if (current) setResult({ of: load, state: { status: 'failed', retry } })
      },
    )
    return () => {
      current = false
    }
  }, [load, attempt])
  return result?.of === load ? result.state : { status: 'loading' }
}
