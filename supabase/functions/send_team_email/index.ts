// Edge Function: send_team_email
// 组队相关事务邮件（SMTP）。
//
// 安全模型（重要）：
//   客户端只能声明「发生了什么事件」（kind + invite_id / team_id / user_id），
//   收件人、正文变量一律由服务端从数据库解析。
//   禁止客户端传入 to / data —— 否则任何注册用户都能借活动邮箱向任意人发信。

import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const SMTP_HOST = Deno.env.get("SMTP_HOST") ?? "smtp.163.com"
const SMTP_PORT = Number(Deno.env.get("SMTP_PORT") ?? "465")
// SMTP_TLS=false 时使用明文 SMTP（本地 Mailpit 等无 TLS 的收信器）；生产保持默认 true
const SMTP_TLS = (Deno.env.get("SMTP_TLS") ?? "true") !== "false"
const SMTP_USER = Deno.env.get("SMTP_USER") ?? "" // 完整邮箱地址
const SMTP_PASS = Deno.env.get("SMTP_PASS") ?? "" // 163「客户端授权码」，不是登录密码
// 发件人地址：默认与登录账号一致（163 等要求 From 必须等于认证账号）；
// 测试环境用无认证 SMTP 时可单独指定 SMTP_FROM。
const SMTP_FROM = Deno.env.get("SMTP_FROM") || SMTP_USER
// 服务端密钥：新版 Supabase 项目可能只提供 SUPABASE_SECRET_KEY，
// 这里两者都兼容，并在缺失时明确报错（否则会静默降级成"查不到数据"）。
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY") || ""
const SITE_URL = Deno.env.get("SITE_URL") ?? "https://68.64.183.239"
const SITE_ORIGIN = new URL(SITE_URL).origin

const ALLOWED_ORIGINS = new Set([SITE_ORIGIN, "http://localhost:5173", "http://127.0.0.1:5173"])

const KINDS = [
  "invite",
  "accepted",
  "declined",
  "join_request",
  "join_approved",
  "join_rejected",
] as const
type Kind = (typeof KINDS)[number]
const KIND_SET: Set<string> = new Set(KINDS)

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

// ---------- 模板 ----------

function wrap(title: string, innerHtml: string, cta: { url: string; label: string }): string {
  return `<div style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;max-width:520px;margin:0 auto;padding:40px 24px;background:#0a0a0a;color:#e5e5e5">
  <h1 style="font-size:24px;font-weight:700;color:#ffffff;margin:0 0 20px;line-height:1.4">${title}</h1>
  <div style="font-size:15px;line-height:1.8;color:#cfcfcf">${innerHtml}</div>
  <div style="text-align:center;margin:32px 0">
    <a href="${cta.url}" style="display:inline-block;padding:13px 30px;background:#d4a017;color:#000;font-weight:700;font-size:14px;text-decoration:none;letter-spacing:0.08em">${cta.label}</a>
  </div>
  <hr style="border:none;border-top:1px solid #222;margin:28px 0"/>
  <p style="color:#666;font-size:12px;line-height:1.7;text-align:center;margin:0">
    本邮件由 2026 Game Jam 报名系统自动发送，请勿直接回复。<br/>如需帮助，请在活动群内联系组织者。
  </p>
</div>`
}

const esc = (s: string) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const P = (t: string) => `<p style="margin:0 0 16px">${t}</p>`
const B = (t: string) => `<strong style="color:#ffffff">${esc(t)}</strong>`

// ---------- 主题头编码（绕开 denomailer 的缺陷）----------
// denomailer 的 quotedPrintableEncodeInline 会把整串塞进单个 =?utf-8?Q?...?=，
// 且内部的 quotedPrintableEncode 会插入 QP 软换行（=\r\n）。
// RFC 2047 禁止编码字内部出现软换行 → 中文主题在 163/QQ 等客户端显示为原始乱码。
// 这里自行按 RFC 2047 做 base64 分片：每片 ≤75 字符、按 4 字符边界切分、空格分隔。
// denomailer 对「纯 ASCII 且不以 =? 开头」的主题会原样透传，因此该结果不会被二次编码。
function encodeSubject(subject: string): string {
  if (!/[^\u0000-\u007f]/.test(subject)) return subject // 纯 ASCII 无需编码

  // 保留开头的 ASCII 片段（如 "[Game Jam] "），避免结果以 =? 开头触发二次编码
  const prefix = (subject.match(/^[\u0000-\u007f]+/)?.[0]) ?? ''
  const rest = subject.slice(prefix.length)
  if (!rest) return subject

  const bytes = new TextEncoder().encode(rest)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  const b64 = btoa(binary)

  const WRAP = 75 - '=?utf-8?B?'.length - '?='.length // 63
  const SIZE = WRAP - (WRAP % 4) // 60，必须是 4 的倍数才能保证每片独立可解码
  const words: string[] = []
  for (let i = 0; i < b64.length; i += SIZE) {
    words.push(`=?utf-8?B?${b64.slice(i, i + SIZE)}?=`)
  }
  return prefix + words.join(' ')
}

interface Ctx {
  teamName: string
  leaderName: string
  applicantName: string
  inviteeName: string
  message: string
}

function compose(kind: Kind, d: Ctx): { subject: string; html: string; text: string } {
  const teamsUrl = `${SITE_URL}/#teams`
  if (kind === "invite") {
    return {
      subject: `[Game Jam] ${d.leaderName} 邀请你加入队伍「${d.teamName}」`,
      html: wrap(
        "你收到一条组队邀请",
        P(`${B(d.leaderName)} 邀请你加入队伍 ${B(d.teamName)}。`) +
          (d.message ? P(`邀请留言：<em>${esc(d.message)}</em>`) : "") +
          P("如果你愿意加入，请前往报名站接受邀请。"),
        { url: teamsUrl, label: "查看邀请" },
      ),
      text: `${d.leaderName} 邀请你加入队伍「${d.teamName}」。请前往 ${teamsUrl} 处理。`,
    }
  }
  if (kind === "join_request") {
    return {
      subject: `[Game Jam] ${d.applicantName} 申请加入你的队伍「${d.teamName}」`,
      html: wrap(
        "有新的入队申请",
        P(`你好，${B(d.leaderName)}。`) +
          P(`${B(d.applicantName)} 刚刚申请加入你的队伍 ${B(d.teamName)}。`) +
          (d.message ? P(`申请人留言：<span style="color:#ffffff">${esc(d.message)}</span>`) : "") +
          P("请前往报名站查看对方资料，并决定通过或婉拒。"),
        { url: teamsUrl, label: "处理申请" },
      ),
      text: `${d.applicantName} 申请加入队伍「${d.teamName}」。`
        + (d.message ? `留言：${d.message}。` : "")
        + `请前往 ${teamsUrl} 处理。`,
    }
  }
  if (kind === "join_approved") {
    return {
      subject: `[Game Jam] 你已加入队伍「${d.teamName}」`,
      html: wrap(
        "入队申请已通过",
        P(`你好，${B(d.applicantName)}。`) +
          P(`${B(d.leaderName)} 已通过你的申请，你正式成为队伍 ${B(d.teamName)} 的一员。`) +
          P("接下来可以和大家一起讨论选题、分工和开发计划了。"),
        { url: teamsUrl, label: "查看我的队伍" },
      ),
      text: `你已加入队伍「${d.teamName}」。请前往 ${teamsUrl} 查看。`,
    }
  }
  if (kind === "join_rejected") {
    return {
      subject: `[Game Jam] 「${d.teamName}」的入队申请未通过`,
      html: wrap(
        "入队申请结果",
        P(`你好，${B(d.applicantName)}。`) +
          P(`很遗憾，队伍 ${B(d.teamName)} 这次没有通过你的申请。`) +
          P("不必灰心，站内还有其他队伍在招人，也可以自己发起组队。"),
        { url: teamsUrl, label: "浏览其他队伍" },
      ),
      text: `「${d.teamName}」未通过你的入队申请。请前往 ${teamsUrl} 浏览其他队伍。`,
    }
  }
  if (kind === "accepted") {
    return {
      subject: `[Game Jam] ${d.inviteeName} 接受了你在「${d.teamName}」的邀请`,
      html: wrap(
        "你的队伍有新成员了",
        P(`你好，${B(d.leaderName)}。`) +
          P(`${B(d.inviteeName)} 接受了你的邀请，加入了队伍 ${B(d.teamName)}。`) +
          P("记得和 TA 确认分工与联系方式。"),
        { url: teamsUrl, label: "查看队伍" },
      ),
      text: `${d.inviteeName} 已加入队伍「${d.teamName}」。请前往 ${teamsUrl} 查看。`,
    }
  }
  return {
    subject: `[Game Jam] ${d.inviteeName} 婉拒了你在「${d.teamName}」的邀请`,
    html: wrap(
      "邀请结果",
      P(`你好，${B(d.leaderName)}。`) +
        P(`${B(d.inviteeName)} 婉拒了加入队伍 ${B(d.teamName)} 的邀请。`) +
        P("可以继续在站内寻找其他队友。"),
      { url: teamsUrl, label: "寻找队友" },
    ),
    text: `${d.inviteeName} 婉拒了加入「${d.teamName}」的邀请。请前往 ${teamsUrl} 寻找队友。`,
  }
}


// ---------- 最简 SMTP 客户端 + MIME 组装 ----------
// 不依赖 denomailer：其 1.6.0 的 quoted-printable 编码器会把软换行插进 =XX 三元组内部，
// 既破坏中文主题（RFC 2047）也破坏正文。这里改用 base64 传输，base64 的分行是安全的。

const CRLF = "\r\n"
const enc8 = new TextEncoder()

function toBase64(bytes: Uint8Array): string {
  let bin = ""
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

function wrap76(b64: string): string {
  const out: string[] = []
  for (let i = 0; i < b64.length; i += 76) out.push(b64.slice(i, i + 76))
  return out.join(CRLF)
}

function buildMessage(opts: { to: string; subject: string; text: string; html: string }): string {
  const boundary = `----jam-${crypto.randomUUID()}`
  const body = (s: string) => wrap76(toBase64(enc8.encode(s)))
  return [
    `Subject: ${encodeSubject(opts.subject)}`,
    `From: 2026 Game Jam <${SMTP_FROM}>`,
    `To: <${opts.to}>`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@68.64.183.239>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    body(opts.text),
    `--${boundary}`,
    "Content-Type: text/html; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    body(opts.html),
    `--${boundary}--`,
    "",
  ].join(CRLF)
}

class SmtpSession {
  #conn: Deno.TlsConn | Deno.Conn
  #rx = ""
  #dec = new TextDecoder()

  private constructor(conn: Deno.TlsConn | Deno.Conn) {
    this.#conn = conn
  }

  static async open(): Promise<SmtpSession> {
    const conn = SMTP_TLS
      ? await Deno.connectTls({ hostname: SMTP_HOST, port: SMTP_PORT })
      : await Deno.connect({ hostname: SMTP_HOST, port: SMTP_PORT })
    return new SmtpSession(conn)
  }

  close(): void {
    try { this.#conn.close() } catch (_) { /* ignore */ }
  }

  async #cmd(line: string): Promise<void> {
    await this.#conn.write(enc8.encode(line + CRLF))
  }

  async #read(): Promise<{ code: number; text: string }> {
    let data = ""
    for (let guard = 0; guard < 500; guard++) {
      const idx = this.#rx.indexOf(CRLF)
      if (idx === -1) {
        const buf = new Uint8Array(8192)
        const n = await this.#conn.read(buf)
        if (n === null) break
        this.#rx += this.#dec.decode(buf.subarray(0, n), { stream: true })
        continue
      }
      const line = this.#rx.slice(0, idx)
      this.#rx = this.#rx.slice(idx + 2)
      data += line + "\n"
      const m = /^(\d{3})([ -])/.exec(line)
      if (m && m[2] === " ") return { code: Number(m[1]), text: data.trim() }
    }
    return { code: -1, text: data.trim() }
  }

  async #expect(ok: number[], what: string): Promise<void> {
    const r = await this.#read()
    if (!ok.includes(r.code)) throw new Error(`${what} 失败：${r.text}`)
  }

  async send(opts: { to: string; subject: string; text: string; html: string }): Promise<void> {
    await this.#expect([220], "SMTP 握手")
    await this.#cmd("EHLO game-jam"); await this.#expect([250], "EHLO")
    if (SMTP_USER && SMTP_PASS) {
      await this.#cmd("AUTH LOGIN"); await this.#expect([334], "AUTH LOGIN")
      await this.#cmd(toBase64(enc8.encode(SMTP_USER))); await this.#expect([334], "AUTH 用户名")
      await this.#cmd(toBase64(enc8.encode(SMTP_PASS))); await this.#expect([235], "AUTH 认证")
    }
    await this.#cmd(`MAIL FROM:<${SMTP_USER}>`); await this.#expect([250], "MAIL FROM")
    await this.#cmd(`RCPT TO:<${opts.to}>`); await this.#expect([250, 251], "RCPT TO")
    await this.#cmd("DATA"); await this.#expect([354], "DATA")
    const stuffed = buildMessage(opts).split(CRLF).map((l) => (l.startsWith(".") ? "." + l : l)).join(CRLF)
    await this.#conn.write(enc8.encode(stuffed + CRLF + "." + CRLF))
    await this.#expect([250], "投递")
    try { await this.#cmd("QUIT") } catch (_) { /* ignore */ }
  }
}

async function sendMail(opts: { to: string; subject: string; text: string; html: string }): Promise<void> {
  const session = await SmtpSession.open()
  try {
    await session.send(opts)
  } finally {
    session.close()
  }
}

// ---------- 主流程 ----------

Deno.serve(async (req) => {
  const cors = corsFor(req)
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, cors)

  if (!SERVICE_KEY) {
    return json({ error: "服务端未配置 service key（SUPABASE_SERVICE_ROLE_KEY / SUPABASE_SECRET_KEY 均为空）" }, 500, cors)
  }

  if (SMTP_TLS && (!SMTP_USER || !SMTP_PASS)) {
    return json({ error: "SMTP 未配置：请设置 SMTP_USER 与 SMTP_PASS（163 需用客户端授权码）" }, 500, cors)
  }

  try {
    const authHeader = req.headers.get("Authorization")
    if (!authHeader) return json({ error: "缺少登录凭证" }, 401, cors)

    // 校验调用者有合法登录态
    const caller = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    )
    const { data: { user } } = await caller.auth.getUser()
    if (!user) return json({ error: "登录状态无效" }, 401, cors)

    const body = await req.json().catch(() => ({})) as {
      kind?: string
      invite_id?: string
      team_id?: string
      user_id?: string
    }

    const kind = body.kind
    if (!kind || !KIND_SET.has(kind)) {
      return json({ error: `不支持的邮件类型：${kind ?? "(空)"}` }, 400, cors)
    }
    const k = kind as Kind

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      SERVICE_KEY,
    )

    // ---- 解析收件人与正文变量（全部服务端解析，客户端无法指定）----
    let targetUserId = ""
    let dedupeKey = ""
    const ctx: Ctx = { teamName: "", leaderName: "", applicantName: "", inviteeName: "", message: "" }

    if (k === "invite" || k === "accepted" || k === "declined") {
      const inviteId = body.invite_id
      if (!inviteId) return json({ error: "缺少 invite_id" }, 400, cors)

      const { data: inv, error: invErr } = await admin
        .from("team_invitations")
        .select("id, team_id, invited_user_id, invited_by, message, status")
        .eq("id", inviteId)
        .maybeSingle()
      if (invErr) {
        return json({ error: "读取邀请失败", detail: invErr.message,
                      code: (invErr as { code?: string }).code ?? null }, 500, cors)
      }
      if (!inv) return json({ error: "邀请不存在" }, 404, cors)

      if (k === "invite") {
        if (inv.invited_by !== user.id) return json({ error: "只有邀请人可以发送该通知" }, 403, cors)
        if (inv.status !== "pending") return json({ error: "该邀请已失效" }, 409, cors)
        targetUserId = inv.invited_user_id
      } else {
        if (inv.invited_user_id !== user.id) return json({ error: "只有被邀请人可以发送该通知" }, 403, cors)
        targetUserId = inv.invited_by
      }

      const [{ data: team }, { data: inviter }, { data: invitee }] = await Promise.all([
        admin.from("teams").select("name").eq("id", inv.team_id).maybeSingle(),
        admin.from("profiles").select("name").eq("id", inv.invited_by).maybeSingle(),
        admin.from("profiles").select("name").eq("id", inv.invited_user_id).maybeSingle(),
      ])

      ctx.teamName = team?.name ?? "队伍"
      ctx.leaderName = inviter?.name ?? "队长"
      ctx.inviteeName = invitee?.name ?? "队友"
      ctx.message = inv.message ?? ""
      dedupeKey = `${k}:${inviteId}`
    } else {
      const teamId = body.team_id
      if (!teamId) return json({ error: "缺少 team_id" }, 400, cors)

      const { data: team, error: teamErr } = await admin
        .from("teams")
        .select("id, name, leader_id, pending_joins, pending_join_notes")
        .eq("id", teamId)
        .maybeSingle()
      if (teamErr) {
        // 权限不足 / service key 无效 / 表不存在 都会走到这里，必须暴露真实原因
        return json({
          error: "读取队伍失败",
          detail: teamErr.message,
          code: (teamErr as { code?: string }).code ?? null,
          hint: "若为 42501 或 JWT 错误，说明函数的 service key 无效或权限不足",
        }, 500, cors)
      }
      if (!team) return json({ error: "队伍不存在" }, 404, cors)

      if (k === "join_request") {
        // 调用者必须是申请人本人，且确实存在待处理申请
        if (team.pending_joins?.includes(user.id) !== true) {
          return json({ error: "没有待处理的入队申请" }, 409, cors)
        }
        // 申请人随申请一起提交的留言（可选）
        const notes = (team as { pending_join_notes?: Record<string, string> }).pending_join_notes
        ctx.message = notes?.[user.id] ?? ""
        targetUserId = team.leader_id
      } else {
        // 通过/婉拒只有队长可发
        if (team.leader_id !== user.id) return json({ error: "只有队长可以发送该通知" }, 403, cors)
        const applicantId = body.user_id
        if (!applicantId) return json({ error: "缺少 user_id" }, 400, cors)

        const { data: decision, error: decisionError } = await admin.from("team_notices")
          .select("id,user_id,result").eq("team_id", teamId).eq("user_id", applicantId)
          .in("result", ["approved", "rejected"])
          .order("created_at", { ascending: false }).limit(1).maybeSingle()
        if (decisionError) return json({ error: "无法确认申请决定" }, 500, cors)
        if (!decision || k !== "join_" + decision.result) {
          return json({ error: "没有对应的入队决定" }, 409, cors)
        }
        targetUserId = decision.user_id
        const { data: applicant } = await admin.from("profiles")
          .select("name").eq("id", decision.user_id).maybeSingle()
        ctx.applicantName = applicant?.name ?? "队友"
        dedupeKey = `decision:${decision.id}`
      }

      if (!ctx.applicantName || k === "join_request") {
        const { data: applicantProfile } = await admin
          .from("profiles").select("name").eq("id", user.id).maybeSingle()
        ctx.applicantName = ctx.applicantName || applicantProfile?.name || "队友"
      }
      if (!ctx.leaderName) {
        const { data: leaderProfile } = await admin
          .from("profiles").select("name").eq("id", team.leader_id).maybeSingle()
        ctx.leaderName = leaderProfile?.name ?? "队长"
      }
      ctx.teamName = team.name ?? "队伍"
      if (k === "join_request") dedupeKey = `join_request:${teamId}:${user.id}`
      if (k === "join_approved" || k === "join_rejected") ctx.inviteeName = ctx.applicantName
    }

    if (!targetUserId) return json({ error: "无法确定收件人" }, 400, cors)

    const { data: targetAuth } = await admin.auth.admin.getUserById(targetUserId)
    const toEmail = targetAuth?.user?.email
    if (!toEmail) return json({ error: "收件人没有可用邮箱" }, 409, cors)

    // ---- 幂等：已发送过则直接返回 ----
    const { data: existing } = await admin
      .from("email_log")
      .select("id, status, attempts")
      .eq("dedupe_key", dedupeKey)
      .maybeSingle()

    if (existing?.status === "sent") {
      return json({ ok: true, deduped: true }, 200, cors)
    }
    const attempts = (existing?.attempts ?? 0) + 1
    if (existing && attempts > MAX_ATTEMPTS) {
      return json({ error: "该通知已达到重试上限" }, 409, cors)
    }

    const { subject, html, text } = compose(k, ctx)

    const claim = existing
      ? await admin.from("email_log").update({ status: "pending", attempts })
          .eq("id", existing.id).eq("status", "failed").eq("attempts", attempts - 1).select("id").maybeSingle()
      : await admin.from("email_log").insert({ kind: k, dedupe_key: dedupeKey, to_user_id: targetUserId,
          to_email: toEmail, subject, status: "pending", attempts }).select("id").single()
    if (claim.error && claim.error.code !== "23505") return json({ error: "无法登记通知" }, 500, cors)
    if (!claim.data) return json({ ok: true, deduped: true }, 200, cors)

    // ---- 发送 ----
    try {
      await sendMail({ to: toEmail, subject, text, html })
    } catch (sendErr) {
      await admin.from("email_log").upsert({
        kind: k,
        dedupe_key: dedupeKey,
        to_user_id: targetUserId,
        to_email: toEmail,
        subject,
        status: "failed",
        attempts,
        last_error: String(sendErr).slice(0, 500),
      }, { onConflict: "dedupe_key" })
      return json({ error: "邮件发送失败", detail: String(sendErr).slice(0, 300) }, 502, cors)
    }

    await admin.from("email_log").upsert({
      kind: k,
      dedupe_key: dedupeKey,
      to_user_id: targetUserId,
      to_email: toEmail,
      subject,
      status: "sent",
      attempts,
      last_error: null,
      sent_at: new Date().toISOString(),
    }, { onConflict: "dedupe_key" })

    return json({ ok: true, kind: k, to: toEmail.replace(/^(.).*(@.*)$/, "$1***$2") }, 200, cors)
  } catch (err) {
    return json({ error: "服务异常", detail: String(err).slice(0, 300) }, 500, cors)
  }
})
