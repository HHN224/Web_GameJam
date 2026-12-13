import { esc, wrap } from "../_shared/template.ts"

export interface CodeRow {
  user_id: string
  name: string | null
  email: string | null
  team_id: string | null
  team_name: string | null
  code: string
  votes: number
  used_at: string | null
}

// 选手票邀请邮件。注意：这里不写 3+3；玩家票只说“以问卷页说明为准”。
export function composeVoteEmail(row: CodeRow, siteUrl: string): {
  subject: string; text: string; html: string
} {
  const rawName = row.name?.trim() ?? ""
  const name = !rawName || /^参赛者\s+[0-9a-f-]{6,}$/i.test(rawName) ? "同学" : rawName
  const team = row.team_name?.trim() || "你的队伍"
  const link = `${siteUrl.replace(/\/+$/, "")}/vote/${row.code}`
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
      `<div style="text-align:center;margin:28px 0">
        <a href="${link}" style="display:inline-block;padding:13px 30px;background:#d4a017;color:#000;font-weight:700;font-size:14px;text-decoration:none;letter-spacing:0.08em">打开投票页</a>
      </div>`,
      `<hr style="border:none;border-top:1px solid #222;margin:24px 0"/>`,
      `<p style="font-size:12px;line-height:1.7;color:#8a8a8a;margin:0">补充说明（规则解释）：本届选手票以专属邀请码发放，作为《活动规则》第八条“在队成员的票计为选手票”的执行方式；网站公布的规则不变。邀请码按发码时仍在队伍中的成员一人一枚发放，无队伍的注册用户按第八条计入玩家票。选手票与玩家票分别统计；玩家票请以问卷页说明为准。</p>`,
    ].join(""),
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
