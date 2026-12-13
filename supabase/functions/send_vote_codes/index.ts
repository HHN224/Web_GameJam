// Edge Function: send_vote_codes
//
// 管理员专用：把已经生成的选手票邀请码逐封发给队员。
// 收件人、姓名、队伍、邀请码全部由数据库解析，客户端不能指定 to。
//
// 安全模型：
//   * 调用者必须登录且是活动管理员；
//   * 只发送 admin_game_jam_vote_codes() 返回的码，不接受任意 code；
//   * 邮箱发送记录写入 public.email_log，用 vote_code:<code> 做幂等。

import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { esc, hasSmtpCredentials, sendMail, wrap } from "../_shared/smtp.ts"

const SERVICE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY") || ""
const SITE_URL = (Deno.env.get("SITE_URL") ?? "https://68.64.183.239").replace(/\/+$/, "")
const SITE_ORIGIN = new URL(SITE_URL).origin

const ALLOWED_ORIGINS = new Set([SITE_ORIGIN, "http://localhost:5173", "http://127.0.0.1:5173"])
const MAX_ATTEMPTS = 3

interface CodeRow {
  user_id: string
  name: string | null
  email: string | null
  team_id: string | null
  team_name: string | null
  code: string
  votes: number
  used_at: string | null
}

function corsFor(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? ""
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : SITE_ORIGIN,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  }
}

function json(body: unknown, status: number, cors: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  })
}

const maskEmail = (email: string) => email.replace(/^(.).*(@.*)$/, "$1***$2")

function compose(row: CodeRow): { subject: string; text: string; html: string } {
  const name = row.name?.trim() || "同学"
  const team = row.team_name?.trim() || "你的队伍"
  const link = `${SITE_URL}/vote/${row.code}`
  const subject = "[Game Jam] 你的选手票邀请码"

  const html = wrap(
    "选手票邀请码",
    [
      `<p style="margin:0 0 16px">${esc(name)}，你好：</p>`,
      `<p style="margin:0 0 16px">2026 Game Jam 投票已开放。你是队伍 <strong style="color:#fff">「${esc(team)}」</strong> 的成员，这是你的选手票邀请码：</p>`,
      `<p style="font-size:26px;letter-spacing:.12em;font-weight:700;color:#fff;margin:20px 0">${esc(row.code)}</p>`,
      `<p style="margin:0 0 16px">打开投票页：<br/><a href="${link}" style="color:#d4a017;word-break:break-all">${link}</a></p>`,
      `<p style="margin:0 0 16px">每位选手最多投 3 件作品，每件作品最多 1 票；不能投本队作品。邀请码一次性使用，提交后失效，请勿转发。</p>`,
      `<p style="margin:0 0 16px">投票截止：12 月 16 日（周三）24:00（北京时间）。投票期间不公布票数。</p>`,
      `<hr style="border:none;border-top:1px solid #222;margin:24px 0"/>`,
      `<p style="font-size:12px;line-height:1.7;color:#8a8a8a;margin:0">补充说明（规则解释）：本届选手票以专属邀请码发放，作为《活动规则》第八条“在队成员的票计为选手票”的执行方式；网站公布的规则不变。邀请码按发码时仍在队伍中的成员一人一枚发放，无队伍的注册用户按第八条计入玩家票。选手票与玩家票分别统计；玩家票请以问卷页说明为准。</p>`,
    ].join(""),
    { url: link, label: "打开投票页" },
  )

  const text = [
    `${name}，你好：`,
    "",
    `2026 Game Jam 投票已开放。你是队伍「${team}」的成员，这是你的选手票邀请码：`,
    "",
    row.code,
    "",
    `打开投票页：${link}`,
    "",
    "每位选手最多投 3 件作品，每件作品最多 1 票；不能投本队作品。邀请码一次性使用，提交后失效，请勿转发。",
    "投票截止：12 月 16 日（周三）24:00（北京时间）。投票期间不公布票数。",
    "",
    "补充说明（规则解释）：本届选手票以专属邀请码发放，作为《活动规则》第八条“在队成员的票计为选手票”的执行方式；网站公布的规则不变。邀请码按发码时仍在队伍中的成员一人一枚发放，无队伍的注册用户按第八条计入玩家票。选手票与玩家票分别统计；玩家票请以问卷页说明为准。",
  ].join("\n")

  return { subject, text, html }
}

Deno.serve(async (req) => {
  const cors = corsFor(req)
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, cors)

  if (!SERVICE_KEY) {
    return json({ error: "服务端未配置 service key（SUPABASE_SERVICE_ROLE_KEY / SUPABASE_SECRET_KEY）" }, 500, cors)
  }
  if (!hasSmtpCredentials()) {
    return json({ error: "SMTP 未配置：请设置 SMTP_USER 与 SMTP_PASS（163 需用客户端授权码）" }, 500, cors)
  }

  try {
    const authHeader = req.headers.get("Authorization")
    if (!authHeader) return json({ error: "缺少登录凭证" }, 401, cors)

    const caller = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    )
    const { data: { user } } = await caller.auth.getUser()
    if (!user) return json({ error: "登录状态无效" }, 401, cors)

    const { data: isAdmin, error: adminError } = await caller.rpc("is_game_jam_admin")
    if (adminError || isAdmin !== true) {
      return json({ error: "只有活动管理员可以发送选手票" }, 403, cors)
    }

    const body = await req.json().catch(() => ({})) as { dry_run?: boolean }
    const { data, error } = await caller.rpc("admin_game_jam_vote_codes")
    if (error) return json({ error: "读取邀请码失败", detail: error.message }, 500, cors)

    const recipients = ((data ?? []) as CodeRow[]).filter(row => row.code && row.email)
    if (body.dry_run) {
      return json({
        ok: true,
        dry_run: true,
        total: recipients.length,
        recipients: recipients.map(row => ({
          code: row.code,
          name: row.name,
          email: maskEmail(row.email!),
          team_name: row.team_name,
          votes: row.votes,
        })),
      }, 200, cors)
    }

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, SERVICE_KEY)
    let sent = 0
    let skipped = 0
    const failed: Array<{ code: string; error: string }> = []

    for (const row of recipients) {
      const dedupeKey = `vote_code:${row.code}`
      const { data: existing } = await admin
        .from("email_log")
        .select("id, status, attempts")
        .eq("dedupe_key", dedupeKey)
        .maybeSingle()

      if (existing?.status === "sent") { skipped++; continue }
      const attempts = (existing?.attempts ?? 0) + 1
      if (existing && attempts > MAX_ATTEMPTS) { skipped++; continue }

      const { subject, text, html } = compose(row)
      const claim = existing
        ? await admin.from("email_log")
          .update({ status: "pending", attempts })
          .eq("id", existing.id).eq("status", "failed").eq("attempts", attempts - 1)
          .select("id").maybeSingle()
        : await admin.from("email_log")
          .insert({
            kind: "vote_code", dedupe_key: dedupeKey, to_user_id: row.user_id,
            to_email: row.email, subject, status: "pending", attempts,
          })
          .select("id").single()

      if (claim.error && claim.error.code !== "23505") {
        failed.push({ code: row.code, error: "无法登记邮件记录" })
        continue
      }
      if (!claim.data) { skipped++; continue }

      try {
        await sendMail({ to: row.email!, subject, text, html })
        await admin.from("email_log").update({
          status: "sent", attempts, last_error: null, sent_at: new Date().toISOString(),
        }).eq("id", claim.data.id)
        sent++
      } catch (sendError) {
        await admin.from("email_log").update({
          status: "failed", attempts, last_error: String(sendError).slice(0, 500),
        }).eq("id", claim.data.id)
        failed.push({ code: row.code, error: String(sendError).slice(0, 200) })
      }

      // Be gentle to 163's rate limiter.
      await new Promise(resolve => setTimeout(resolve, 300))
    }

    return json({ ok: true, total: recipients.length, sent, skipped, failed }, 200, cors)
  } catch (err) {
    return json({ error: "服务异常", detail: String(err).slice(0, 300) }, 500, cors)
  }
})
