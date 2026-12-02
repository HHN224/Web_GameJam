import { isShowcaseDemo, supabase } from './supabase'

export type VoteKind = 'player' | 'developer'
export type VotingPhase = 'scheduled' | 'open' | 'closed'
type VoteStatus = 'recorded' | 'already_recorded' | 'unavailable' | Exclude<VotingPhase, 'open'>

export interface ShowcaseProject {
  id: string
  team_id: string | null
  team_name: string
  title: string
  description: string
  download_url: string
  cover_url: string | null
  screenshots: string[]
}

export interface ShowcaseResult {
  project_id: string
  player_votes: number
  developer_votes: number
  total_votes: number
  player_rank: number
  developer_rank: number
  total_rank: number
}

export interface Showcase {
  phase: VotingPhase
  opens_at: string | null
  closes_at: string | null
  server_time: string
  projects: ShowcaseProject[]
  ballots: { project_id: string; kind: VoteKind }[]
  results: ShowcaseResult[] | null
}

export function httpUrl(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href
  } catch {
    return undefined
  }
}

export function showcaseUrl(value: string | null) {
  if (!value) return undefined
  if (isShowcaseDemo && /^\/showcase-demo\/[a-z.-]+$/.test(value)) return value
  return httpUrl(value)
}

export async function loadShowcase(voterId?: string) {
  const { data, error } = await supabase.rpc('get_game_jam_showcase', { p_voter_id: voterId ?? null })
  if (error) throw error
  return data as Showcase
}

export async function castVote(projectId: string, kind: VoteKind, voterId: string) {
  const { data, error } = await supabase.rpc('cast_game_jam_vote', {
    p_project_id: projectId, p_kind: kind, p_voter_id: voterId,
  })
  if (error) throw error
  return data as VoteStatus
}
