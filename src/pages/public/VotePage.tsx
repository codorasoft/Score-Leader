import { useState, useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase } from '../../lib/supabase'
import { castVote, fetchVotePage, type VotePageInfo } from '../../lib/votes'
import { getVoterId } from '../../utils/voterId'
import { useFeature } from '../../contexts/LeagueContext'
import { serverErrorKey } from '../../lib/errorText'
import type { Player } from '../../lib/types'
import PageSkeleton from '../../components/PageSkeleton'
import LoadFailed from '../../components/LoadFailed'

export default function VotePage() {
  const { voteToken } = useParams<{ voteToken: string }>()
  return <VoteBallot key={voteToken} voteToken={voteToken} />
}

function VoteBallot({ voteToken }: { voteToken: string | undefined }) {
  const { t } = useTranslation()
  const votingOn = useFeature('voting')
  const [vote, setVote] = useState<VotePageInfo | null>(null)
  const [nominees, setNominees] = useState<Player[]>([])
  const [chosen, setChosen] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [alreadyVoted, setAlreadyVoted] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadFailed(false)
    setVote(null)
    setNominees([])
    setChosen(null)
    setSubmitted(false)
    setAlreadyVoted(false)
    setSendError('')
    const init = async () => {
      if (!voteToken) return
      // One call: the vote, its nominees and whether this phone has voted
      const info = await fetchVotePage(voteToken, getVoterId())
      if (cancelled) return
      if (!info) return
      setVote(info)
      if (info.status === 'closed' || !votingOn) return
      if (info.voted) { setAlreadyVoted(true); return }

      if (info.nominees.length > 0) {
        const { data: pData, error: playerError } = await supabase.from('players').select('*').in('id', info.nominees)
        if (cancelled) return
        if (playerError) throw playerError
        setNominees((pData ?? []) as Player[])
      }
    }
    void init().catch(() => {
      if (!cancelled) setLoadFailed(true)
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => { cancelled = true }
  }, [voteToken, votingOn, attempt])

  const handleSubmit = async () => {
    if (!chosen || !vote || !voteToken || sending) return
    setSending(true)
    setSendError('')
    try {
      const result = await castVote(voteToken, getVoterId(), chosen)
      // The vote was closed (or voting switched off, or the link replaced) after the page loaded
      if (result === 'closed' || result === 'not_found') { setVote({ ...vote, status: 'closed' }); return }
      if (result === 'full') { setSendError(t('vote.full')); return }
      // The nominees changed under this page: nothing was saved, so keep the choice and ask to retry
      if (result === 'not_nominated') { setSendError(t(serverErrorKey(undefined))); return }
      // saved, or already: this phone's vote is in
      setSubmitted(true)
    } catch (e) {
      // Not saved, so keep the choice for a retry
      setSendError(t(serverErrorKey((e as { message?: string } | null)?.message)))
    } finally {
      setSending(false)
    }
  }

  if (loading) return <PageSkeleton />
  if (loadFailed) return <LoadFailed onRetry={() => setAttempt((value) => value + 1)} />
  if (!vote) return <div className="p-4 text-red-400 text-center">{t('vote.notFound')}</div>
  if (vote.status === 'closed' || !votingOn) return <div className="p-4 text-center"><p className="text-gray-400">{t('vote.closed')}</p></div>
  if (alreadyVoted || submitted) return (
    <div className="p-4 text-center">
      <div className="text-4xl mb-3">✓</div>
      <p className="text-gray-300">{t('vote.recorded')}</p>
    </div>
  )

  const awardLabel = t(`vote.awardType.${vote.award_type}` as const, { defaultValue: vote.award_type })

  return (
    <div className="max-w-sm mx-auto p-6">
      <h1 className="text-xl font-bold mb-1">{awardLabel}</h1>
      <p className="text-sm text-gray-400 mb-4">{t('vote.selectOne')}</p>

      <div className="space-y-2 mb-6">
        {nominees.map((p) => (
          <button key={p.id} onClick={() => setChosen(p.id)}
            className={`w-full px-4 py-3 rounded-lg text-left font-semibold ${
              chosen === p.id ? 'bg-green-600' : 'bg-gray-700 hover:bg-gray-600'
            }`}>
            {p.name}
          </button>
        ))}
      </div>

      {sendError && <p role="alert" className="text-red-400 text-sm text-center mb-3">{sendError}</p>}

      <button
        onClick={handleSubmit}
        disabled={!chosen || sending}
        className="w-full py-3 bg-blue-600 rounded-xl font-bold disabled:opacity-50"
      >
        {t('vote.submit')}
      </button>
    </div>
  )
}
