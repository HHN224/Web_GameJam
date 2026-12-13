# Configuration Guide

## Environment Variables

Copy `.env.example` to `.env` and fill in:

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
VITE_SITE_URL=https://your-hackathon.example.com
```

## Content Configuration

### i18n files (`src/i18n/en.ts` and `src/i18n/zh.ts`)

These files contain ALL user-facing text. Search for `[` to find all placeholders that need replacing:

- `[EVENT_NAME]` — Your hackathon name
- `[ORGANIZER]` — Your organization name
- `[EVENT_TAGLINE]` — Your tagline
- `[EVENT_DATES]` — e.g. "June 15-16, 2026"
- `[VENUE]` — Venue name
- `[CITY]` — City name
- `[PARENT_EVENT]` — Parent conference name (if applicable)
- `[DATE]` — Specific dates in schedule

### Countdown Timer

Set the two ISO 8601 timestamps in the deploy environment once the event schedule is confirmed:
```dotenv
VITE_EVENT_START=2026-12-12T09:00:00+08:00
VITE_EVENT_END=2026-12-13T18:00:00+08:00
```

Update the date and venue text in the translations when publishing the schedule.

### Sponsor Logos

1. Place logo files in `public/sponsors/`
2. Update `HeroSection.vue`, `SponsorsSection.vue`, and `TechSection.vue` with `<img>` tags pointing to your logos

### Awards

Edit `PrizesSection.vue` to configure your award structure. Update the corresponding keys in the i18n files.

### Event Photos

Place photos in `public/photos/`:
- `hero-bg.mp4` + `hero-bg-poster.jpg` — Hero background video
- `venue.jpg` — Venue photo
- `event-*.jpg` — Past event photos for the venue section photo wall

### Admin Password

The admin page uses a SHA-256 hash stored in the `admin_config` Supabase table. To set your admin password:

```sql
INSERT INTO admin_config (key, value)
VALUES ('admin_pass_hash', encode(sha256('your-password-here'), 'hex'))
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
```

### Email Notifications

The Supabase Edge Function `send_team_email` handles email notifications. Configure:
- `SMTP_HOST`, `SMTP_PORT` — Your SMTP server
- `SMTP_USER`, `SMTP_PASS` — SMTP credentials
- `SITE_URL` — Your site URL

Update the email template branding in `supabase/functions/send_team_email/index.ts`.

## 第三方投票问卷

在目标环境的 Supabase SQL 编辑器中更新展区配置即可，无需重新构建前端。将 `survey_url` 设置为正式问卷的 HTTPS 地址，展区会显示链接并在浏览器内生成二维码。若平台提供专用二维码，可将 `survey_qr_url` 设为可公开读取的 HTTPS 图片地址。两个字段也可分别使用，全部设为 NULL 即隐藏入口。

```sql
update game_jam_showcase.settings
set survey_url = null, survey_qr_url = null
where singleton;
```

本届活动暂停两个站内投票 RPC 的客户端执行权限，原测试和正式投票窗口均不能恢复记票。作品首次提交仍遵守 `submissions_close_at`，展区开放时间独立于提交截止时间。

## 选手票邀请码

本届选手票通过邮件邀请码发放，与第三方问卷的玩家票分开统计，网站公布的规则不变。发码、发送邮件、投票页和统计的配置见 [选手票邀请码](vote-codes.md)。
