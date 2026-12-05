// Edge Function: announce_theme
// 比赛主题群发。由生产服务器的 systemd timer 在公布时刻触发。
// 收件人范围：仅已组队成员（team_id is not null），未组队报名者多半是测试账号。
//
// 安全与幂等：
//   · 以 game_jam_schedule.theme_published_at 作为时间闸门，未到点一律拒绝——
//     即使有人提前手动调用也发不出去；
//   · 每位收件人以 email_log.dedupe_key = 'theme:<user_id>' 去重，
//     重复触发不会重复发信；
//   · verify_jwt 保持开启（网关侧校验），函数内部用 service role 读数据与写日志。
//
// 这是一次性公告能力，因此 SMTP 部分自成一套，不与 send_team_email 共用，
// 避免改动已经在生产验证过的组队通知函数。

import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const CRLF = "\r\n"
const enc8 = new TextEncoder()

const SMTP_HOST = Deno.env.get("SMTP_HOST") ?? "smtp.163.com"
const SMTP_PORT = Number(Deno.env.get("SMTP_PORT") ?? "465")
const SMTP_TLS = (Deno.env.get("SMTP_TLS") ?? "true") !== "false"
const SMTP_USER = Deno.env.get("SMTP_USER") ?? ""
const SMTP_PASS = Deno.env.get("SMTP_PASS") ?? ""
const SMTP_FROM = Deno.env.get("SMTP_FROM") || SMTP_USER
const SITE_URL = Deno.env.get("SITE_URL") ?? "https://68.64.183.239"
const SERVICE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  Deno.env.get("SUPABASE_SECRET_KEY") ||
  ""

// 明显的测试/无效域名，不参与群发（避免退信拉低发信信誉）
const SKIP_DOMAINS = [".test", ".invalid", ".local", "cdef.com", "example.com"]

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })

function toBase64(bytes: Uint8Array): string {
  let bin = ""
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

const wrap76 = (b64: string) => {
  const out: string[] = []
  for (let i = 0; i < b64.length; i += 76) out.push(b64.slice(i, i + 76))
  return out.join(CRLF)
}

function encodeSubject(subject: string): string {
  if (!/[^\u0000-\u007f]/.test(subject)) return subject
  const prefix = (subject.match(/^[\u0000-\u007f]+/)?.[0]) ?? ""
  const rest = subject.slice(prefix.length)
  if (!rest) return subject
  const bytes = enc8.encode(rest)
  let bin = ""
  for (const b of bytes) bin += String.fromCharCode(b)
  const b64 = btoa(bin)
  const WRAP = 75 - "=?utf-8?B?".length - "?=".length
  const SIZE = WRAP - (WRAP % 4)
  const words: string[] = []
  for (let i = 0; i < b64.length; i += SIZE) {
    words.push(`=?utf-8?B?${b64.slice(i, i + SIZE)}?=`)
  }
  return prefix + words.join(" ")
}

const esc = (s: string) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

export function buildMessage(to: string, theme: string): string {
  const boundary = `----theme-${crypto.randomUUID()}`
  const body = (s: string) => wrap76(toBase64(enc8.encode(s)))
  const html = `<div style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;max-width:560px;margin:0 auto;padding:40px 24px;background:#0a0a0a;color:#e5e5e5">
  <p style="margin:0 0 14px;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#8b8b8b">2026 Game Jam · 比赛主题</p>
  <h1 style="margin:0 0 20px;font-size:30px;line-height:1.35;color:#ffffff;font-weight:800">${esc(theme)}</h1>
  <p style="margin:0 0 22px;font-size:15px;line-height:1.8;color:#cfcfcf">
    主题已经正式公布，现在可以开始组队、构思与开发了。<br/>
    祝你们玩得开心，做出一个能跑起来的小游戏。
  </p>
  <div style="text-align:center;margin:26px 0">
    <a href="${SITE_URL}" style="display:inline-block;padding:13px 30px;background:#d4a017;color:#000;font-weight:700;font-size:14px;text-decoration:none;letter-spacing:.08em">进入报名站</a>
  </div>
  <hr style="border:none;border-top:1px solid #222;margin:26px 0"/>
  <p style="margin:0;color:#666;font-size:12px;line-height:1.7;text-align:center">
    本邮件由 2026 Game Jam 报名系统发送给所有报名选手。
  </p>
</div>`
  const text = `2026 Game Jam 比赛主题：${theme}\n\n主题已公布，可以开始组队与开发。\n报名站：${SITE_URL}\n`

  return [
    `Subject: ${encodeSubject(`[Game Jam] 主题公布：${theme}`)}`,
    `From: 2026 Game Jam <${SMTP_FROM}>`,
    `To: <${to}>`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@68.64.183.239>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    body(text),
    `--${boundary}`,
    "Content-Type: text/html; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    body(html),
    `--${boundary}--`,
    "",
  ].join(CRLF)
}

export class SmtpSession {
  #conn: Deno.TlsConn | Deno.Conn
  #rx = ""
  #dec = new TextDecoder()
  private constructor(conn: Deno.TlsConn | Deno.Conn) { this.#conn = conn }
  static async open() {
    const conn = SMTP_TLS
      ? await Deno.connectTls({ hostname: SMTP_HOST, port: SMTP_PORT })
      : await Deno.connect({ hostname: SMTP_HOST, port: SMTP_PORT })
    return new SmtpSession(conn)
  }
  close() { try { this.#conn.close() } catch (_) { /* ignore */ } }
  async #cmd(line: string) { await this.#conn.write(enc8.encode(line + CRLF)) }
  async #read(): Promise<{ code: number; text: string }> {
    let data = ""
    for (let g = 0; g < 500; g++) {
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
  async #expect(ok: number[], what: string) {
    const r = await this.#read()
    if (!ok.includes(r.code)) throw new Error(`${what} 失败：${r.text}`)
  }
  async send(to: string, theme: string) {
    await this.#expect([220], "SMTP 握手")
    await this.#cmd("EHLO game-jam"); await this.#expect([250], "EHLO")
    if (SMTP_USER && SMTP_PASS) {
      await this.#cmd("AUTH LOGIN"); await this.#expect([334], "AUTH LOGIN")
      await this.#cmd(toBase64(enc8.encode(SMTP_USER))); await this.#expect([334], "AUTH 用户名")
      await this.#cmd(toBase64(enc8.encode(SMTP_PASS))); await this.#expect([235], "AUTH 认证")
    }
    await this.#cmd(`MAIL FROM:<${SMTP_FROM}>`); await this.#expect([250], "MAIL FROM")
    await this.#cmd(`RCPT TO:<${to}>`); await this.#expect([250, 251], "RCPT TO")
    await this.#cmd("DATA"); await this.#expect([354], "DATA")
    const stuffed = buildMessage(to, theme)
      .split(CRLF).map(l => (l.startsWith(".") ? "." + l : l)).join(CRLF)
    await this.#conn.write(enc8.encode(stuffed + CRLF + "." + CRLF))
    await this.#expect([250], "投递")
    try { await this.#cmd("QUIT") } catch (_) { /* ignore */ }
  }
}

if (import.meta.main) Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok")

  if (!SERVICE_KEY) return json({ error: "服务端未配置 service key" }, 500)
  if (!SMTP_FROM || (SMTP_TLS && !SMTP_PASS)) return json({ error: "SMTP 未配置" }, 500)

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    SERVICE_KEY,
    { auth: { persistSession: false } },
  )

  // 1) 时间闸门
  const { data: sched, error: schedErr } = await admin
    .from("game_jam_schedule")
    .select("theme, theme_published_at")
    .single()
  if (schedErr) return json({ error: "读取主题失败", detail: schedErr.message }, 500)

  const theme = (sched?.theme ?? "").trim()
  if (!theme) return json({ error: "主题尚未设置" }, 400)
  if (!sched?.theme_published_at) return json({ error: "未设置公布时间" }, 409)

  const publishAt = new Date(sched.theme_published_at)
  if (Number.isNaN(publishAt.getTime()) || publishAt.getTime() > Date.now()) {
    return json({
      error: "未到公布时间，拒绝发送",
      published_at: sched.theme_published_at,
      now: new Date().toISOString(),
    }, 409)
  }

  // 2) 收件人
  // 只发给已组队成员：未组队的注册里有大量测试/虚假邮箱（EVA 驾驶员之类），
  // 已入队的人至少经过了组队流程，可信度高得多。
  const { data: people, error: peopleErr } = await admin
    .from("profiles")
    .select("id, email, name, team_id")
    .not("email", "is", null)
    .neq("email", "")
    .not("team_id", "is", null)
  if (peopleErr) return json({ error: "读取收件人失败", detail: peopleErr.message }, 500)

  const recipients = (people ?? []).filter((p) => {
    // 双保险：即便查询条件失效，也绝不发给未组队或可疑域名
    if (!p.team_id) return false
    const email = String(p.email ?? "").toLowerCase()
    if (!email.includes("@")) return false
    return !SKIP_DOMAINS.some((d) => email.endsWith(d))
  })

  // 3) 幂等：已发过的跳过
  const { data: sentLogs } = await admin
    .from("email_log")
    .select("dedupe_key")
    .eq("kind", "theme")
    .eq("status", "sent")
  const alreadySent = new Set((sentLogs ?? []).map((r) => r.dedupe_key))

  let sent = 0, skipped = 0, failed = 0
  const errors: string[] = []

  for (const p of recipients) {
    const key = `theme:${p.id}`
    if (alreadySent.has(key)) { skipped++; continue }

    try {
      const session = await SmtpSession.open()
      try {
        await session.send(p.email, theme)
      } finally {
        session.close()
      }
      await admin.from("email_log").upsert({
        kind: "theme",
        dedupe_key: key,
        to_user_id: p.id,
        to_email: p.email,
        subject: `[Game Jam] 主题公布：${theme}`,
        status: "sent",
        attempts: 1,
        last_error: null,
        sent_at: new Date().toISOString(),
      }, { onConflict: "dedupe_key" })
      sent++
    } catch (e) {
      failed++
      const msg = String(e).slice(0, 300)
      errors.push(`${p.email}: ${msg}`)
      await admin.from("email_log").upsert({
        kind: "theme",
        dedupe_key: key,
        to_user_id: p.id,
        to_email: p.email,
        subject: `[Game Jam] 主题公布：${theme}`,
        status: "failed",
        attempts: 1,
        last_error: msg,
      }, { onConflict: "dedupe_key" })
    }
  }

  return json({
    ok: failed === 0,
    theme,
    audience: "team-members",
    recipients: recipients.length,
    sent,
    skipped,
    failed,
    errors: errors.slice(0, 10),
  })
})
