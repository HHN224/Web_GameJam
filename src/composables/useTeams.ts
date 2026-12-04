import { ref, computed, onMounted } from 'vue'
import type { User } from './useAuth'
import { supabase } from '../lib/supabase'

export interface Team {
  id: string
  name: string
  leaderId: string
  avatar: string
  githubRepo: string
  themes: string[]
  model: string
  projectIdea: string
  locked: boolean
  contact: string
  memberCount: number
  maxSize: number
  likes: number
  members: User[]
  pendingJoins?: string[]
  pendingUsers?: User[]
  pendingJoinNotes?: Record<string, string>
  createdAt: string
}

const teams = ref<Team[]>([])
const users = ref<User[]>([])
const loading = ref(false)
const error = ref('')
const lastUpdated = ref<Date | null>(null)

let realtimeSetup = false
let latestTeamRequest = 0

function profileRowToUser(row: Record<string, any>): User {
  return {
    id: row.id,
    name: row.name,
    email: '',
    githubId: row.github_id ?? '',
    role: row.role ?? '',
    avatar: row.avatar ?? '',
    themes: row.themes ?? [],
    preferredModel: row.preferred_model ?? '',
    bio: row.bio ?? '',
    discord: row.discord ?? '',
    twitter: row.twitter ?? '',
    telegram: row.telegram ?? '',
    linkedin: row.linkedin ?? '',
    website: row.website ?? '',
    teamId: row.team_id ?? null,
    lookingForTeam: row.looking_for_team ?? false,
    passwordChanged: row.password_changed ?? false,
    confirmedAttendance: row.confirmed_attendance ?? null,
    checkedIn: row.checked_in ?? false,
    createdAt: row.created_at ?? '',
  }
}

function teamRowToTeam(row: Record<string, any>, allUsers: User[]): Team {
  const members = allUsers.filter(u => u.teamId === row.id)
  const pendingUsers = allUsers.filter(u => (row.pending_joins ?? []).includes(u.id))
  return {
    id: row.id,
    name: row.name,
    leaderId: row.leader_id,
    avatar: row.avatar ?? '',
    githubRepo: row.github_repo ?? '',
    themes: row.themes ?? [],
    model: row.model ?? '',
    projectIdea: row.project_idea ?? '',
    locked: row.locked ?? false,
    contact: row.contact_email ?? '',
    memberCount: Number(row.member_count ?? members.length),
    maxSize: Number.POSITIVE_INFINITY,
    likes: row.likes ?? 0,
    members,
    pendingJoins: row.pending_joins ?? [],
    pendingUsers,
    pendingJoinNotes: row.pending_join_notes ?? {},
    createdAt: row.created_at ?? '',
  }
}

export function useTeams() {
  const totalMembers = computed(() => users.value.filter(u => u.teamId).length)
  const totalRegistered = computed(() => users.value.length)
  const modelStats = computed(() => {
    const stats: Record<string, number> = { MiniMax: 0, Kimi: 0, GLM: 0 }
    teams.value.forEach((t) => {
      if (t.model && t.model in stats) stats[t.model]++
    })
    return stats
  })

  async function fetchTeams() {
    const request = ++latestTeamRequest
    const { data: { session } } = await supabase.auth.getSession()
    const [{ data: profileRows }, { data: teamRows }] = await Promise.all([
      session ? supabase.from('game_jam_participant_directory').select('*') : { data: [] },
      supabase.from('game_jam_team_directory').select('*').order('created_at'),
    ])
    if (request !== latestTeamRequest) return
    const allUsers = (profileRows ?? []).map(profileRowToUser)
    users.value = allUsers
    teams.value = (teamRows ?? []).map(r => teamRowToTeam(r, allUsers))
    lastUpdated.value = new Date()
  }

  async function runTeamAction(name: string, args: Record<string, string | null>) {
    loading.value = true
    error.value = ''
    try {
      const { error: requestError } = await supabase.rpc(name, args)
      if (requestError) {
        error.value = requestError.message
        return false
      }
      await fetchTeams()
      return true
    } catch {
      error.value = '网络连接失败，请重试'
      return false
    } finally {
      loading.value = false
    }
  }

  type TeamForm = { name: string; contact: string; projectIdea: string }

  function editTeam(teamId: string | null, form: TeamForm) {
    return runTeamAction('save_game_jam_team', {
      p_team_id: teamId,
      p_name: form.name.trim(),
      p_contact: form.contact.trim(),
      p_project_idea: form.projectIdea.trim(),
    })
  }

  function createTeam(form: TeamForm) {
    return editTeam(null, form)
  }

  // 组队邮件通知：由服务端解析收件人，这里只声明"发生了什么事件"。
  // 失败不阻塞主流程（RPC 已成功），但必须留痕，便于事后补发。
  async function notifyTeamEmail(kind: 'join_request' | 'join_approved' | 'join_rejected',
                                 teamId: string, userId?: string | null) {
    try {
      const { error: mailErr } = await supabase.functions.invoke('send_team_email', {
        body: { kind, team_id: teamId, user_id: userId ?? undefined },
      })
      if (mailErr) console.warn('[notifyTeamEmail] 通知邮件未送达:', kind, mailErr)
    } catch (e) {
      console.warn('[notifyTeamEmail] 调用异常:', kind, e)
    }
  }

  async function updateJoinRequest(teamId: string, action: string, userId: string | null = null) {
    const ok = await runTeamAction('update_game_jam_join_request', {
      p_team_id: teamId, p_action: action, p_user_id: userId,
    })
    if (ok) {
      const kind = action === 'request' ? 'join_request'
        : action === 'approve' ? 'join_approved'
        : action === 'reject' ? 'join_rejected'
        : null
      if (kind) await notifyTeamEmail(kind, teamId, userId)
    }
    return ok
  }

  // 申请加入（可带留言）。走独立 RPC，避免与 update_game_jam_join_request 重载冲突。
  async function joinTeam(teamId: string, message?: string) {
    const ok = await runTeamAction('request_game_jam_team_join', {
      p_team_id: teamId,
      p_message: (message ?? '').trim() || null,
    })
    if (ok) await notifyTeamEmail('join_request', teamId, null)
    return ok
  }
  const cancelJoin = (teamId: string) => updateJoinRequest(teamId, 'cancel')
  const approveJoin = (teamId: string, userId: string) => updateJoinRequest(teamId, 'approve', userId)
  const rejectJoin = (teamId: string, userId: string) => updateJoinRequest(teamId, 'reject', userId)
  const kickMember = (teamId: string, userId: string) => updateJoinRequest(teamId, 'kick', userId)
  const leaveTeam = (teamId: string) => runTeamAction('leave_team', { p_team_id: teamId })

  async function inviteToTeam(teamId: string, userId: string, message: string = '') {
    loading.value = true
    error.value = ''
    try {
      const { data: inviteId, error: fnError } = await supabase.rpc('invite_to_team', {
        p_team_id: teamId, p_user_id: userId, p_message: message || null,
      })
      if (fnError) { error.value = fnError.message; return null }
      const { error: mailErr } = await supabase.functions.invoke('send_team_email', {
        body: { kind: 'invite', invite_id: inviteId },
      })
      if (mailErr) console.warn('[inviteToTeam] email failed:', mailErr)
      await fetchInvitations()
      return inviteId
    } catch (e) { error.value = 'Network error'; console.error('[inviteToTeam]', e); return null }
    finally { loading.value = false }
  }

  async function respondToInvite(inviteId: string, accept: boolean) {
    loading.value = true
    error.value = ''
    try {
      const { error: fnError } = await supabase.rpc('respond_to_invite', { p_invite_id: inviteId, p_accept: accept })
      if (fnError) { error.value = fnError.message; return false }
      const { error: mailErr } = await supabase.functions.invoke('send_team_email', {
        body: { kind: accept ? 'accepted' : 'declined', invite_id: inviteId },
      })
      if (mailErr) console.warn('[respondToInvite] email failed:', mailErr)
      await Promise.all([fetchTeams(), fetchInvitations()])
      return true
    } catch (e) { error.value = 'Network error'; console.error('[respondToInvite]', e); return false }
    finally { loading.value = false }
  }

  async function cancelInvite(inviteId: string) {
    loading.value = true
    error.value = ''
    try {
      const { error: fnError } = await supabase.rpc('cancel_invite', { p_invite_id: inviteId })
      if (fnError) { error.value = fnError.message; return false }
      await fetchInvitations()
      return true
    } catch { error.value = 'Network error'; return false }
    finally { loading.value = false }
  }

  const myInvitations = ref<any[]>([])
  const sentInvitations = ref<any[]>([])

  async function fetchInvitations() {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) { myInvitations.value = []; sentInvitations.value = []; return }
    const { data } = await supabase
      .from('team_invitations')
      .select('id, team_id, invited_user_id, invited_by, message, status, created_at')
      .eq('status', 'pending')
    const all = data || []
    myInvitations.value = all.filter(i => i.invited_user_id === session.user.id)
    sentInvitations.value = all.filter(i => i.invited_by === session.user.id)
  }

  async function likeTeam(teamId: string) {
    const team = teams.value.find(t => t.id === teamId)
    if (!team) return false
    const { error: updateError } = await supabase.from('teams').update({ likes: team.likes + 1 }).eq('id', teamId)
    if (updateError) return false
    team.likes++
    return true
  }

  onMounted(() => {
    fetchTeams()
    if (!realtimeSetup) {
      realtimeSetup = true
      supabase
        .channel('teams-realtime')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'teams' }, fetchTeams)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, fetchTeams)
        .subscribe()
    }
  })

  return {
    teams, users, totalMembers, totalRegistered,
    modelStats, loading, error, lastUpdated, myInvitations, sentInvitations,
    fetchTeams, createTeam, editTeam, joinTeam, cancelJoin, leaveTeam, likeTeam, approveJoin, rejectJoin, kickMember,
    inviteToTeam, respondToInvite, cancelInvite, fetchInvitations,
  }
}
