// Shared SMTP client for Game Jam edge functions.
//
// Copied from send_team_email's proven implementation (163 SMTP, base64 MIME,
// RFC 2047 subject encoding). Keep the wire format identical; the team-email
// function still owns its own copy so a change here cannot break live mail.

const SMTP_HOST = Deno.env.get("SMTP_HOST") ?? "smtp.163.com"
const SMTP_PORT = Number(Deno.env.get("SMTP_PORT") ?? "465")
const SMTP_TLS = (Deno.env.get("SMTP_TLS") ?? "true") !== "false"
const SMTP_USER = Deno.env.get("SMTP_USER") ?? ""
const SMTP_PASS = Deno.env.get("SMTP_PASS") ?? ""
const SMTP_FROM = Deno.env.get("SMTP_FROM") || SMTP_USER

export function hasSmtpCredentials(): boolean {
  return !SMTP_TLS || Boolean(SMTP_USER && SMTP_PASS)
}

export const esc = (s: string) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

export function wrap(title: string, innerHtml: string, cta?: { url: string; label: string }): string {
  return `<div style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;max-width:520px;margin:0 auto;padding:40px 24px;background:#0a0a0a;color:#e5e5e5">
  <h1 style="font-size:24px;font-weight:700;color:#ffffff;margin:0 0 20px;line-height:1.4">${title}</h1>
  <div style="font-size:15px;line-height:1.8;color:#cfcfcf">${innerHtml}</div>
  ${cta ? `<div style="text-align:center;margin:32px 0">
    <a href="${cta.url}" style="display:inline-block;padding:13px 30px;background:#d4a017;color:#000;font-weight:700;font-size:14px;text-decoration:none;letter-spacing:0.08em">${cta.label}</a>
  </div>` : ""}
  <hr style="border:none;border-top:1px solid #222;margin:28px 0"/>
  <p style="color:#666;font-size:12px;line-height:1.7;text-align:center;margin:0">
    本邮件由 2026 Game Jam 报名系统自动发送，请勿直接回复。<br/>如需帮助，请在活动群内联系组织者。
  </p>
</div>`
}

// RFC 2047 base64 chunks. denomailer's quoted-printable encoder inserts soft
// line breaks inside encoded words, which QQ/163 render as mojibake.
function encodeSubject(subject: string): string {
  if (!/[^\u0000-\u007f]/.test(subject)) return subject
  const prefix = (subject.match(/^[\u0000-\u007f]+/)?.[0]) ?? ""
  const rest = subject.slice(prefix.length)
  if (!rest) return subject
  const bytes = new TextEncoder().encode(rest)
  let binary = ""
  for (const b of bytes) binary += String.fromCharCode(b)
  const b64 = btoa(binary)
  const WRAP = 75 - "=?utf-8?B?".length - "?=".length
  const SIZE = WRAP - (WRAP % 4)
  const words: string[] = []
  for (let i = 0; i < b64.length; i += SIZE) words.push(`=?utf-8?B?${b64.slice(i, i + SIZE)}?=`)
  return prefix + words.join(" ")
}

const CRLF = "\r\n"
const enc8 = new TextEncoder()

function toBase64(bytes: Uint8Array): string {
  let bin = ""
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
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
    const stuffed = buildMessage(opts).split(CRLF).map(l => (l.startsWith(".") ? "." + l : l)).join(CRLF)
    await this.#conn.write(enc8.encode(stuffed + CRLF + "." + CRLF))
    await this.#expect([250], "投递")
    try { await this.#cmd("QUIT") } catch (_) { /* ignore */ }
  }
}

export async function sendMail(opts: { to: string; subject: string; text: string; html: string }): Promise<void> {
  const session = await SmtpSession.open()
  try {
    await session.send(opts)
  } finally {
    session.close()
  }
}
