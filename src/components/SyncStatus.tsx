import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Outbox } from '../lib/outbox'
import { describeRefused } from '../utils/refusedChange'

const readStatus = (outbox: Outbox, owner?: string) => ({
  pending: outbox.pending(owner).length, flushing: outbox.isFlushing(), rejected: outbox.rejected(owner), durable: outbox.isDurable(),
  others: !!owner && outbox.holdsOthers(owner), refused: outbox.refused(owner), keepsRefused: outbox.keepsRefused(owner),
})

export function useOutboxStatus(outbox: Outbox, owner?: string) {
  const [status, setStatus] = useState(() => readStatus(outbox, owner))
  useEffect(() => {
    const read = () => setStatus(readStatus(outbox, owner))
    read()
    return outbox.subscribe(read)
  }, [outbox, owner])
  return status
}

// Shown on the match screen while changes are waiting on this phone for a signal, and afterwards
// if the server refused any of them: that warning stays until the admin dismisses it. With an
// owner, only that account's changes; of another account's, no more than that some are waiting.
export function SyncStatus({ outbox, owner }: { outbox: Outbox; owner?: string }) {
  const { t } = useTranslation()
  const { pending, flushing, durable, others } = useOutboxStatus(outbox, owner)

  return (
    <>
      <RefusedChanges outbox={outbox} owner={owner} />
      {pending > 0 && <Waiting outbox={outbox} owner={owner} pending={pending} flushing={flushing} durable={durable} />}
      {others && <p className="mb-4 text-center text-xs text-gray-400">{t('offline.held')}</p>}
    </>
  )
}

// What the server refused, so the coach can enter it again where it is still missing. It is not sent
// again from here: the score, the clock or the teams have moved on since. There is no list of what an
// older app version had refused, only their number.
export function RefusedChanges({ outbox, owner }: { outbox: Outbox; owner?: string }) {
  const { t, i18n } = useTranslation()
  const { rejected, refused, keepsRefused } = useOutboxStatus(outbox, owner)
  if (rejected === 0) return null

  const when = (iso: string) => new Date(iso).toLocaleString(i18n.language, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  return (
    <div role="alert" className="mb-4 rounded-xl border border-red-500/70 bg-red-900/30 px-3 py-2.5 text-sm">
      <div className="flex items-center gap-3">
        <span className="text-xl" aria-hidden="true">⚠️</span>
        <span className="flex-1">
          <span className="block font-semibold text-red-200">{t('offline.rejected', { count: rejected })}</span>
          <span className="block text-xs text-red-100/80">{t('offline.rejectedCheck')}</span>
        </span>
      </div>
      {refused.length > 0 && (
        <ul className="mt-2 border-t border-red-500/40 divide-y divide-red-500/20">
          {refused.map((item) => {
            const { what, clock, why } = describeRefused(item, t)
            const about = item.ops[0]?.about
            return (
              <li key={item.id} className="py-1.5">
                <span className="font-semibold text-red-50">{what}</span>{' '}
                {clock && <span className="font-mono text-xs text-red-100/80" dir="ltr">{clock}</span>}
                <span className="block text-xs text-red-100/80">
                  {about && `${t('common.match', { number: about.number })} · `}{when(about?.at ?? item.at)} · {why}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {refused.length > 0 && (
        <details className="text-xs text-red-100/80">
          <summary className="py-1 cursor-pointer">{t('offline.refusedDetails')}</summary>
          <pre dir="ltr" className="max-h-48 overflow-auto whitespace-pre-wrap break-all select-all rounded-lg bg-black/30 p-2 text-start">{JSON.stringify(refused, null, 1)}</pre>
        </details>
      )}
      <div className="mt-1 flex items-center gap-3">
        <span className={`flex-1 text-xs ${keepsRefused ? 'text-red-100/80' : 'font-semibold text-red-50'}`}>
          {refused.length > 0 && t(keepsRefused ? 'offline.refusedOkHint' : 'offline.refusedUnsaved')}
        </span>
        <button onClick={() => outbox.dismissRejected(owner, refused)} className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold shrink-0">
          {t('offline.rejectedOk')}
        </button>
      </div>
    </div>
  )
}

function Waiting({ outbox, owner, pending, flushing, durable }: { outbox: Outbox; owner?: string; pending: number; flushing: boolean; durable: boolean }) {
  const { t } = useTranslation()
  return (
    <div role="status" className="mb-4 rounded-xl border border-orange-500/70 bg-orange-900/30 px-3 py-2.5 flex items-center gap-3">
      <span className="text-xl" aria-hidden="true">{flushing ? '🔄' : '📶'}</span>
      <span className="flex-1 text-sm">
        <span className="block font-semibold text-orange-200">
          {flushing ? t('offline.sending') : t('offline.noSignal')}
        </span>
        <span className={`block ${durable ? 'text-xs text-orange-100/80' : 'text-sm font-medium text-orange-100'}`}>
          {durable ? t('offline.saved', { count: pending }) : t('offline.memoryOnly')}
        </span>
      </span>
      {!flushing && (
        <button onClick={() => outbox.flush(owner)} className="px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-xs font-semibold shrink-0">
          {t('offline.retry')}
        </button>
      )}
    </div>
  )
}
