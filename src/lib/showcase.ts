import { isShowcaseDemo, supabase } from './supabase'

export type VotingPhase = 'scheduled' | 'open' | 'closed'
type VoteStatus = 'recorded' | 'already_recorded' | 'unavailable' | 'quota_used' | 'own_work' | Exclude<VotingPhase, 'open'>

interface VoteReceipt {
  status: VoteStatus
  remaining: number | null
}

export interface ShowcaseProject {
  revision?: number
  id: string
  team_name: string
  authors: string
  title: string
  description: string
  download_url: string
  cover_url: string | null
  screenshots: string[]
}

export interface ShowcaseResult {
  title?: string
  project_id: string
  player_votes: number
  developer_votes: number
}

export interface Showcase {
  phase: VotingPhase | 'paused'
  survey_url?: string | null
  survey_qr_url?: string | null
  gallery_opens_at: string | null
  gallery_open: boolean
  opens_at: string | null
  closes_at: string | null
  server_time: string
  projects: ShowcaseProject[]
  results: ShowcaseResult[] | null
  voting_test?: boolean
  remaining_votes?: number | null
  voted_project_ids?: string[]
  own_project_id?: string | null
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

export async function loadShowcase() {
  const { data, error } = await supabase.rpc('get_game_jam_showcase', {})
  if (error) throw error
  return data as Showcase
}

export async function loadWorkSubmissionsEnabled() {
  const { data, error } = await supabase.rpc('get_game_jam_work_submissions_enabled')
  if (error) throw error
  return data === true
}

export async function loadMyWork(teamId: string) {
  const { data, error } = await supabase.rpc('get_my_game_jam_work', { p_team_id: teamId })
  if (error) throw error
  return data as ShowcaseProject | null
}

export async function castVote(projectId: string, ballotId: string): Promise<VoteReceipt> {
  const { data, error } = await supabase.rpc('cast_game_jam_vote', {
    p_project_id: projectId, p_ballot_id: ballotId, ...(isShowcaseDemo ? { p_kind: 'player' } : {}),
  })
  if (error) throw error
  return isShowcaseDemo ? { status: data as VoteStatus, remaining: null } : data as VoteReceipt
}
