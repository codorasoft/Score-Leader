import { supabase } from './supabase'
import type { AwardVote } from './types'

// The public vote page works through two database functions (supabase/migrations/20261207000001_vote_functions.sql),
// found by the vote link's token.

export interface VotePageInfo {
  id: string
  league_id: string
  award_type: AwardVote['award_type']
  status: 'open' | 'closed'
  nominees: string[]
  voted: boolean
}

export type CastResult = 'saved' | 'already' | 'closed' | 'not_found' | 'not_nominated' | 'full'
const RESULTS: readonly string[] = ['saved', 'already', 'closed', 'not_found', 'not_nominated', 'full']

// Throws when the request fails; null means no such vote (or its league is unavailable).
// `voter` is null when only the vote's league is needed.
export async function fetchVotePage(token: string, voter: string | null): Promise<VotePageInfo | null> {
  const { data, error } = await supabase.rpc('vote_page', { p_token: token, p_voter: voter })
  if (error) throw error
  return (data as VotePageInfo | null) ?? null
}

// Throws when the request fails, so the choice can be kept for a retry.
export async function castVote(token: string, voter: string, player: string): Promise<CastResult> {
  const { data, error } = await supabase.rpc('cast_vote', { p_token: token, p_voter: voter, p_player: player })
  if (error) throw error
  if (typeof data !== 'string' || !RESULTS.includes(data)) throw new Error('unexpected vote answer')
  return data as CastResult
}
