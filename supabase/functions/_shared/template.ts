// Pure HTML helpers shared by email templates. No Deno APIs here, so the same
// module can render previews under Node.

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
