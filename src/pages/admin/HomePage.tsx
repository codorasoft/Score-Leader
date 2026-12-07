import { useEffect, useRef, useState, type RefObject } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { format } from 'date-fns'
import { ar, enUS } from 'date-fns/locale'
import { supabase } from '../../lib/supabase'
import { useAdminPath, useFeature, useLeague } from '../../contexts/LeagueContext'
import { formatMatchClock, MATCH_DURATION_SECONDS } from '../../utils/matchClock'
import { periodLength } from '../../utils/matchFormat'
import { NewSessionDialog } from '../../components/NewSessionDialog'
import { NextUp } from '../../components/NextUp'
import TodayList from '../../components/TodayList'
import { waitingQueue } from '../../utils/matchRotation'
import { liveState, matchElapsed, staleSessions, todoItems, type LiveState, type OpenVote, type TodoItem } from '../../utils/homeStatus'
import type { AwardVote, Match, Session, Team } from '../../lib/types'
import { styleMap } from '../../lib/teamColors'
import { serverNow } from '../../lib/serverClock'
import { fetchToday } from '../../lib/scheduleApi'
import { useLocalToday } from '../../hooks/useLocalToday'
import type { TodayRow } from '../../utils/schedule'
import PageSkeleton from '../../components/PageSkeleton'
import { backTo } from '../../components/BackLink'

const colorDot = styleMap('dot')
const AWARD_LABEL: Record<AwardVote['award_type'], string> = { mvp: 'awards.mvp', fair_play: 'awards.fairPlay', best_goalkeeper: 'awards.bestGk' }
const card = 'bg-gray-800 rounded-xl p-3.5'
const bigButton = 'min-h-[48px] rounded-xl font-bold text-[15px] flex items-center justify-center gap-2 px-4'
const heading = 'text-sm font-bold text-gray-200 mb-2.5'

// A white plus, so it reads on the blue button (the ➕ emoji draws dark grey on some phones)
const PlusIcon = ({ className = 'w-4 h-4' }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
)
// Points to the trailing side: right in English, left in Arabic
const Chevron = () => (
  <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0 ms-auto text-gray-500 rtl:rotate-180" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
)

interface Board { id: string; name: string; updated_at: string }
interface HomeData { live: LiveState; teams: Team[]; todo: TodoItem[]; board: Board | null; today: TodayRow[] }
type Count = { count: number }[]
interface OpenSession extends Pick<Session, 'period_count' | 'period_minutes' | 'extra_time_minutes' | 'penalties' | 'goal_limit' | 'draw_rule'> { id: string; status: Session['status']; matches: Match[]; teams: Team[]; session_players: Count }
interface VoteRow { id: string; award_type: AwardVote['award_type']; session_id: string; award_vote_entries: { id: string }[] }

const todayString = () => format(new Date(), 'yyyy-MM-dd')

export default function HomePage() {
  const league = useLeague()
  const voting = useFeature('voting')
  const photos = useFeature('photos')
  const coachBoard = useFeature('coach_board')
  const schedule = useFeature('schedule')
  const training = useFeature('training')
  // Today for the Today card; a Home left open past midnight reads again on the new day
  const { today: day } = useLocalToday()
  const [data, setData] = useState<{ leagueId: string; value: HomeData } | null>(null)

  // Latest league, so a slow response for a league we have left is dropped
  const currentLeague = useRef(league.id)
  currentLeague.current = league.id

  useEffect(() => {
    const forLeague = league.id
    const load = async () => {
      // Every question goes out at once; none waits for another's answer
      const [sessionRes, openRes, voteRes, photoRes, boardRes, todayRows] = await Promise.all([
        supabase.from('sessions').select('*').eq('league_id', forLeague).order('date', { ascending: false }),
        // What the live card needs, for unfinished sessions only, so old history is not downloaded
        supabase.from('sessions').select('id, status, period_count, period_minutes, extra_time_minutes, penalties, goal_limit, draw_rule, matches(*), teams(*), session_players(count)').eq('league_id', forLeague).neq('status', 'completed'),
        // Ballots are counted here, not by the database: the coach may read each ballot's id but not its voter id
        voting
          ? supabase.from('award_votes').select('id, award_type, session_id, award_vote_entries(id)').eq('league_id', forLeague).eq('status', 'open')
          : Promise.resolve({ data: [] }),
        photos
          ? supabase.from('players').select('id', { count: 'exact', head: true }).eq('league_id', forLeague).eq('is_active', true).eq('is_guest', false).is('photo_url', null)
          : Promise.resolve({ count: 0 }),
        coachBoard
          ? supabase.from('lineups').select('id, name, updated_at').eq('league_id', forLeague).order('updated_at', { ascending: false }).limit(1)
          : Promise.resolve({ data: [] }),
        // What the coach's schedule has on today; Home shows without the card when it cannot be read
        schedule ? fetchToday(forLeague, day, training).catch((): TodayRow[] => []) : Promise.resolve<TodayRow[]>([]),
      ])
      if (forLeague !== currentLeague.current) return

      const sessions = (sessionRes.data ?? []) as Session[]
      const open = (openRes.data ?? []) as OpenSession[]
      const openVotes = (voteRes.data ?? []) as VoteRow[]
      const dateOf = (id: string) => sessions.find((s) => s.id === id)?.date ?? ''
      const votes: OpenVote[] = openVotes.map((v) => ({
        id: v.id, sessionId: v.session_id, sessionDate: dateOf(v.session_id), awardType: v.award_type, votes: v.award_vote_entries.length,
      }))
      const draftsWithPlayers = open.filter((s) => s.status === 'draft' && (s.session_players[0]?.count ?? 0) > 0).map((s) => s.id)
      setData({
        leagueId: forLeague,
        value: {
          live: liveState(sessions, open.flatMap((s) => s.matches), draftsWithPlayers),
          teams: open.flatMap((s) => s.teams),
          todo: todoItems({ votes, stale: staleSessions(sessions, todayString()), missingPhotos: photoRes.count ?? 0, voting, photos }),
          board: ((boardRes.data ?? []) as Board[])[0] ?? null,
          today: todayRows,
        },
      })
    }
    load()
  }, [league.id, voting, photos, coachBoard, schedule, training, day])

  if (!data || data.leagueId !== league.id) return <PageSkeleton />
  const { live, teams, todo, board, today } = data.value

  return (
    <div className="flex flex-col gap-3">
      <LiveBlock live={live} teams={teams} />
      {today.length > 0 && <TodayBlock rows={today} />}
      <TodoBlock items={todo} />
      {coachBoard && <BoardBlock board={board} />}
    </div>
  )
}

function useDateLabels() {
  const { i18n } = useTranslation()
  const locale = i18n.language === 'ar' ? ar : enUS
  const day = (date: string) => format(new Date(`${date}T00:00:00`), 'd MMM', { locale })
  const ago = (date: string) => {
    const days = Math.round((Date.parse(`${todayString()}T00:00:00`) - Date.parse(`${date}T00:00:00`)) / 86_400_000)
    return new Intl.RelativeTimeFormat(i18n.language, { numeric: 'auto' }).format(-days, 'day')
  }
  return { day, ago }
}

// The live / start card plus the new-session popup. A new session can be started in any state,
// so a session left unfinished never blocks the next one; old /sessions/new links arrive as ?new=1.
function LiveBlock({ live, teams }: { live: LiveState; teams: Team[] }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [creating, setCreating] = useState(() => searchParams.get('new') === '1')
  const startRef = useRef<HTMLButtonElement>(null)
  const closeDialog = () => {
    setCreating(false)
    if (searchParams.has('new')) setSearchParams({}, { replace: true })
    startRef.current?.focus()
  }
  return (
    <>
      <LiveCard live={live} teams={teams} onStart={() => setCreating(true)} startRef={startRef} />
      {creating && <NewSessionDialog onClose={closeDialog} />}
    </>
  )
}

function LiveCard({ live, teams, onStart, startRef }: {
  live: LiveState; teams: Team[]; onStart: () => void; startRef: RefObject<HTMLButtonElement | null>
}) {
  const { t } = useTranslation()
  const adminPath = useAdminPath()
  const { day, ago } = useDateLabels()
  const startAnother = (
    <button type="button" ref={startRef} onClick={onStart} className="mt-2 w-full min-h-[40px] rounded-xl text-[13px] font-semibold text-blue-300 border border-blue-800/60 hover:bg-blue-900/30 flex items-center justify-center gap-1.5">
      <PlusIcon className="w-3.5 h-3.5" /> {t('home.start')}
    </button>
  )

  if (live.kind === 'match') {
    const team = (id: string) => teams.find((x) => x.id === id)
    return (
      <section className={`${card} border border-green-700/60`} aria-label={t('home.liveNow')}>
        <div className="flex items-center justify-between text-xs mb-3">
          <span className="flex items-center gap-2 font-semibold text-green-400">
            <span className="w-2 h-2 rounded-full bg-green-400 animate-pulse" aria-hidden="true" />
            {t('home.liveNow')}
          </span>
          <span className="text-gray-400">{t('home.matchNumber', { n: live.match.match_number })}</span>
        </div>
        <div className="flex items-center justify-center gap-4 mb-1" dir="ltr">
          <TeamDot team={team(live.match.team1_id)} />
          <span className="text-3xl font-bold tabular-nums">{live.match.team1_score} – {live.match.team2_score}</span>
          <TeamDot team={team(live.match.team2_id)} />
        </div>
        <MatchClock match={live.match} limit={periodLength(live.match.period, live.session) ?? MATCH_DURATION_SECONDS} />
        <NextUp queue={waitingQueue(live.match)} teams={teams} className="text-center text-xs text-gray-400 mt-1" />
        <Link to={adminPath(`/sessions/${live.session.id}/match/${live.match.id}`)} className={`${bigButton} mt-3 bg-green-600 hover:bg-green-500`}>
          <span aria-hidden="true">▶</span> {t('home.resume')}
        </Link>
        {startAnother}
      </section>
    )
  }

  if (live.kind === 'setup' || live.kind === 'open') {
    const to = live.kind === 'setup'
      ? `/sessions/${live.session.id}/${live.hasPlayers ? 'teams' : 'players'}`
      : `/sessions/${live.session.id}`
    return (
      <section className={card}>
        <p className="text-sm font-semibold mb-2.5">
          {t(live.kind === 'setup' ? 'home.setupTitle' : 'home.openTitle', { date: day(live.session.date) })}
        </p>
        <Link to={adminPath(to)} className={`${bigButton} bg-blue-600 hover:bg-blue-500`}>{t('home.continue')}</Link>
        {startAnother}
      </section>
    )
  }

  return (
    <section className={card}>
      <button type="button" ref={startRef} onClick={onStart} className={`${bigButton} w-full bg-blue-600 hover:bg-blue-500`}>
        <PlusIcon /> {t('home.start')}
      </button>
      <p className="text-xs text-gray-400 text-center mt-2">
        {live.lastPlayed ? t('home.lastPlayed', { when: ago(live.lastPlayed) }) : t('home.neverPlayed')}
      </p>
    </section>
  )
}

function TeamDot({ team }: { team: Team | undefined }) {
  const { t } = useTranslation()
  if (!team) return <span className="w-5 h-5 rounded-full bg-gray-600" aria-hidden="true" />
  return (
    <span className={`w-5 h-5 rounded-full ${colorDot[team.color] ?? 'bg-gray-500'}`}
      role="img" aria-label={t('common.teamName', { color: t(`common.teamColor.${team.color}`) })} />
  )
}

function MatchClock({ match, limit }: { match: Match; limit: number }) {
  const [now, setNow] = useState(() => serverNow())
  useEffect(() => {
    if (match.timer_status !== 'running') return
    const id = setInterval(() => setNow(serverNow()), 1000)
    return () => clearInterval(id)
  }, [match.timer_status])
  return <p className="text-center text-sm text-gray-300 tabular-nums" dir="ltr">{formatMatchClock(matchElapsed(match, now), limit)}</p>
}

// What the coach's schedule has on today; the popup of the day shows the same rows once
function TodayBlock({ rows }: { rows: TodayRow[] }) {
  const { t } = useTranslation()
  const adminPath = useAdminPath()

  return (
    <section className={card} aria-label={t('today.title')}>
      <div className="flex items-baseline justify-between gap-3 mb-2.5">
        <h2 className="text-sm font-bold text-gray-200">
          <Link to={adminPath('/schedule')} className="hover:underline">{t('today.title')}</Link>
        </h2>
        <span className="text-xs text-gray-400">{t('today.count', { count: rows.length })}</span>
      </div>
      <TodayList rows={rows} label={t('today.title')} />
    </section>
  )
}

function TodoBlock({ items }: { items: TodoItem[] }) {
  const { t } = useTranslation()
  const adminPath = useAdminPath()
  const { day } = useDateLabels()
  const row = 'flex items-center gap-2.5 min-h-[44px] rounded-lg bg-gray-700/60 hover:bg-gray-700 px-3 py-2 text-[13px]'

  return (
    <section className={card}>
      <h2 className={heading}>{t('home.todo')}</h2>
      {items.length === 0 ? (
        <p className="text-sm text-green-400">{t('home.allDone')}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {items.map((item) => (
            <li key={item.kind === 'vote' ? item.vote.id : item.kind === 'stale' ? item.session.id : 'photos'}>
              {item.kind === 'vote' && (
                <Link to={adminPath(`/sessions/${item.vote.sessionId}`)} state={backTo({ to: adminPath('/home'), labelKey: 'nav.home' })} className={row}>
                  <span aria-hidden="true">🗳️</span>
                  <span className="min-w-0">{t('home.todoVote', { award: t(AWARD_LABEL[item.vote.awardType]), date: day(item.vote.sessionDate), votes: t('awards.votesCount', { count: item.vote.votes }) })}</span>
                  <Chevron />
                </Link>
              )}
              {item.kind === 'stale' && (
                <Link to={adminPath(`/sessions/${item.session.id}`)} state={backTo({ to: adminPath('/home'), labelKey: 'nav.home' })} className={row}>
                  <span aria-hidden="true">⏱️</span>
                  <span className="min-w-0">{t('home.todoStale', { date: day(item.session.date) })}</span>
                  <Chevron />
                </Link>
              )}
              {item.kind === 'photos' && (
                <Link to={adminPath('/players')} className={row}>
                  <span aria-hidden="true">📷</span>
                  <span className="min-w-0">{t('home.todoPhotos', { count: item.count })}</span>
                  <Chevron />
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function BoardBlock({ board }: { board: Board | null }) {
  const { t, i18n } = useTranslation()
  const adminPath = useAdminPath()
  const edited = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' })

  return (
    <section className={card}>
      <h2 className={heading}>{t('nav.lineup')}</h2>
      {board ? (
        <div className="flex items-stretch gap-2">
          <Link to={adminPath(`/lineups/${board.id}`)} state={backTo({ to: adminPath('/home'), labelKey: 'nav.home' })} className="flex-1 min-w-0 flex items-center gap-2 rounded-lg bg-gray-700/60 hover:bg-gray-700 px-3 py-2">
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold truncate">{board.name}</span>
              <span className="block text-[11px] text-gray-400">{t('home.boardEdited', { date: edited(board.updated_at) })}</span>
            </span>
            <Chevron />
          </Link>
          <Link to={adminPath('/lineups/new')} className="shrink-0 flex items-center rounded-lg bg-blue-600 hover:bg-blue-500 px-3 text-[13px] font-semibold whitespace-nowrap">
            {t('home.newBoard')}
          </Link>
        </div>
      ) : (
        <Link to={adminPath('/lineups/new')} className={`${bigButton} bg-gray-700 hover:bg-gray-600 text-[13px]!`}>{t('home.firstBoard')}</Link>
      )}
    </section>
  )
}
