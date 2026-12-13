import { supabase } from './supabase'

export type VoteCodeStatus = 'invalid' | 'scheduled' | 'open' | 'closed' | 'used'

export interface VoteCodeProject {
  id: string
  team_name: string
  authors: string
  title: string
  description: string
  download_url: string
  cover_url: string | null
  screenshots: string[]
}

export interface VoteCodeView {
  status: VoteCodeStatus
  team_name: string | null
  remaining: number
  projects: VoteCodeProject[]
  voted_project_ids: string[]
  own_project_id: string | null
  opens_at: string
  closes_at: string
  server_time: string
}

export type VoteCodeReceiptStatus =
  | 'recorded'
  | 'already_recorded'
  | 'unavailable'
  | 'quota_used'
  | 'own_work'
  | 'invalid'
  | 'scheduled'
  | 'closed'

export interface VoteCodeReceipt {
  status: VoteCodeReceiptStatus
  remaining: number | null
}

export interface AdminVoteCode {
  user_id: string
  name: string | null
  email: string | null
  team_id: string | null
  team_name: string | null
  code: string
  votes: number
  used_at: string | null
  last_vote_at: string | null
  created_at: string
}

export interface AdminVoteResult {
  project_id: string
  title: string
  team_name: string
  developer_votes: number
}

export interface AdminVoteSummary {
  codes: number
  used_codes: number
  votes: number
  voters: number
  opens_at: string
  closes_at: string
}

export async function loadVoteCode(code: string): Promise<VoteCodeView> {
  const { data, error } = await supabase.rpc('get_game_jam_vote_code', { p_code: code })
  if (error) throw error
  return data as VoteCodeView
}

export async function castVoteWithCode(
  code: string, projectId: string, ballotId: string,
): Promise<VoteCodeReceipt> {
  const { data, error } = await supabase.rpc('cast_game_jam_vote_with_code', {
    p_code: code, p_project_id: projectId, p_ballot_id: ballotId,
  })
  if (error) throw error
  return data as VoteCodeReceipt
}

export async function loadAdminVoteCodes(): Promise<AdminVoteCode[]> {
  const { data, error } = await supabase.rpc('admin_game_jam_vote_codes')
  if (error) throw error
  return (data ?? []) as AdminVoteCode[]
}

export async function loadAdminVoteResults(): Promise<AdminVoteResult[]> {
  const { data, error } = await supabase.rpc('admin_game_jam_vote_results')
  if (error) throw error
  return (data ?? []) as AdminVoteResult[]
}

export async function loadAdminVoteSummary(): Promise<AdminVoteSummary> {
  const { data, error } = await supabase.rpc('admin_game_jam_vote_summary')
  if (error) throw error
  return data as AdminVoteSummary
}

export async function issueVoteCodes(): Promise<AdminVoteCode[]> {
  const { data, error } = await supabase.rpc('issue_game_jam_vote_codes')
  if (error) throw error
  return (data ?? []) as AdminVoteCode[]
}
