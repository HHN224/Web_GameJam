# Deployment Guide

## 2026 Game Jam

活动站点托管在野草云，由 Nginx 提供 HTTPS。浏览器通过站点同源地址访问 Supabase 的认证、数据库、实时接口及作品图片存储。

1. 新建 Supabase 项目，在 SQL Editor 依文件名顺序执行 `supabase/migrations/` 下的脚本。基础建表语句已经收录在 `20260421_00_bootstrap.sql`，无需再次执行文档中的建表示例。
2. 从已推送的确切提交运行 `npm ci`、`npm run test:showcase` 和 `npm run build`。将 `VITE_SITE_URL` 和 `VITE_SUPABASE_URL` 设为正式站 HTTPS 地址，`VITE_SUPABASE_ANON_KEY` 使用项目 publishable key。一次归档整个 `dist/`，核对传输前后的 SHA-256，把提交号和摘要写入发布记录。每次解包至全新的发布目录，禁止手工修改编译后的 JS 或拼接两次构建的入口与分块。
   切换前保存当前符号链接目标，并验证前一版归档与回滚命令。为已打开的页面保留上一版不可变资源；同名文件必须逐字节相同。在服务器发布锁内，以同文件系统临时符号链接加 `mv -Tf` 原子替换 `current`。用浏览器从首页进入作品展区，再直接打开和刷新 `/projects`、`/submit`，确认显示符合当前活动窗口的正文。回滚只切换静态目录。
3. 部署 [Nginx 配置](../deploy/yecaoyun/nginx.conf)。证书由 `game-jam-certificate.timer` 定时续期，续期成功后自动重新加载 Nginx。
4. 在 Supabase 的 Authentication → URL Configuration 中将 Site URL 设为正式站 HTTPS 地址。在 Sign In / Providers → Email 中保留邮箱登录和新用户报名，关闭 Confirm email。参赛者只需提供邮箱和密码，昵称选填。网站不提供邮件找回密码。

更新现有站点的图片上传时，先执行 `20261202_work_images.sql`，再加载支持作品图片存储的 Nginx 配置，最后切换前端版本。回滚前端时保留存储桶及图片代理，已提交作品仍会使用这些图片地址。

### 管理员

管理员使用自己的 Supabase Auth 账号登录 `/admin`。项目所有者可在 Supabase Dashboard 的 Authentication → Users 核对账号 UUID，再用 SQL Editor 授权：

```sql
INSERT INTO public.game_jam_admins (user_id)
VALUES ('管理员的 Auth 用户 UUID')
ON CONFLICT DO NOTHING;
```

- **报名名单**可查看邮箱、分工和组队状态，并标记已审核。
- **队伍**可查看队长、队员和队长联系方式。解散队伍会让全部成员退出，参赛账号仍可登录。
- **导出 → CSV**可下载含报名信息、队长联系方式和北京时间的报名名单。导出文件包含个人联系方式，供组织者使用。
- **活动公告**可发布、撤下公告，用于通知参赛者。

报名与组队的开放区间由 `public.game_jam_schedule` 控制，目前是北京时间 2026 年 12 月 1 日 00:00 至 12 月 13 日 20:00。主题公布、开发夜和作品展示按首页日程执行。

作品展区使用 Supabase 的 `game_jam_showcase.settings` 配置。`gallery_opens_at` 控制公开展示，`work_submissions_enabled` 控制队长提交与图片上传，`submissions_close_at` 控制首次提交截止。本届活动通过第三方问卷投票，配置方式见 [问卷入口](configuration.md#第三方投票问卷)。

### 选手票邀请码

本届选手票通过邮件邀请码发放，不改变网站公布的《活动规则》。先执行 `supabase/migrations/20261214_01_vote_codes.sql`，部署 `send_vote_codes` Edge Function，并确认 Nginx 的 `/functions/v1` 反代已生效；管理员在 `/admin` 的“选手票”页生成邀请码、发送邮件、导出统计。完整步骤见 [选手票邀请码](vote-codes.md)。

## Prerequisites

- Node.js 18+
- npm
- A Supabase project (see [supabase-setup.md](supabase-setup.md))

## Build

```bash
npm install
npm run build
```

This produces a `dist/` directory with static files.

## GitHub Pages

1. Build the project
2. Push `dist/` contents to a `gh-pages` branch, or use GitHub Actions:

```yaml
# .github/workflows/deploy.yml
name: Deploy
on:
  push:
    branches: [main]
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci
      - run: npm run build
        env:
          VITE_SUPABASE_URL: ${{ secrets.VITE_SUPABASE_URL }}
          VITE_SUPABASE_ANON_KEY: ${{ secrets.VITE_SUPABASE_ANON_KEY }}
          VITE_SITE_URL: ${{ secrets.VITE_SITE_URL }}
      - uses: peaceiris/actions-gh-pages@v4
        with:
          github_token: ${{ secrets.GITHUB_TOKEN }}
          publish_dir: ./dist
```

Set secrets in your GitHub repo settings.

## Vercel

1. Connect your GitHub repo to Vercel
2. Vercel auto-detects Vite — no config needed
3. Add environment variables in Vercel dashboard:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_SITE_URL`

## Netlify

1. Connect your GitHub repo
2. Build command: `npm run build`
3. Publish directory: `dist`
4. Add environment variables in Netlify dashboard

## Custom Domain

After deploying, configure your custom domain with your hosting provider. Update `VITE_SITE_URL` to match.

## Supabase Edge Functions (Optional)

If using the email notification system:

```bash
supabase functions deploy send_team_email
supabase secrets set SMTP_HOST=smtp.example.com
supabase secrets set SMTP_PORT=465
supabase secrets set SMTP_USER=hackathon@example.com
supabase secrets set SMTP_PASS=your-smtp-password
supabase secrets set SITE_URL=https://your-hackathon.example.com
```

### 比赛主题公布（一次性）

主题与公布时间存放在 `public.game_jam_schedule` 的 `theme` 与 `theme_published_at`，
网页与邮件都以该时间为闸门，提前调用不会泄露也不会发送：

```sql
update public.game_jam_schedule
   set theme = '<一句话主题>',
       theme_published_at = '2026-12-06 10:20:00+08';
```

- 网页：首页 `ThemeSection` 到点自动出现（未公布时不渲染，页面开着每 60 秒轮询一次）。
- 邮件：Edge Function `announce_theme` 由 `game-jam-announce-theme.timer` 在 10:20 触发，
  只发给**已组队成员**（`team_id is not null`），逐人按 `email_log.dedupe_key = theme:<uid>`
  幂等去重；未组队的注册中多含测试邮箱，故排除。
- 运维检查：`journalctl -u game-jam-announce-theme.service -n 20`，
  正常输出形如 `{"ok":true,"audience":"team-members","recipients":15,"sent":15,...}`。
