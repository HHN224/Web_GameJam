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
import { hasSmtpCredentials, sendMail } from "../_shared/smtp.ts"
import { composeVoteEmail, type CodeRow } from "./template.ts"

const SERVICE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY") || ""
const SITE_URL = (Deno.env.get("SITE_URL") ?? "https://68.64.183.239").replace(/\/+$/, "")
const SITE_ORIGIN = new URL(SITE_URL).origin

const ALLOWED_ORIGINS = new Set([SITE_ORIGIN, "http://localhost:5173", "http://127.0.0.1:5173"])
const MAX_ATTEMPTS = 3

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

      const { subject, text, html } = composeVoteEmail(row, SITE_URL)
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
