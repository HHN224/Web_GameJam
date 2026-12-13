# 选手票邀请码

本届活动的选手票不走站内账号投票，也不改网站公布的《活动规则》。做法是：

- 发码时仍在队伍中的成员，一人一枚邀请码；
- 邀请码绑定发码时的队伍，队伍后续改组、退队、解散不重绑；
- 一枚码最多 3 票，每件作品最多 1 票，不能投本队作品；
- 只统计通过本次邀请码投出的选手票；玩家票继续走第三方问卷，两边分开统计；
- 无队伍的注册用户按规则第八条计入玩家票，不发放邀请码。

选手票页面：`https://<站点>/vote/<邀请码>`。

## 1. 应用迁移

在 Supabase SQL Editor 按顺序执行：

```
supabase/migrations/20261214_01_vote_codes.sql
```

迁移会新增：

- `game_jam_showcase.vote_codes`：邀请码、绑定的人与队伍、已投票数；
- `game_jam_showcase.votes.vote_code`：标记哪张票来自邀请码；
- `settings.vote_code_opens_at` / `vote_code_closes_at`：投票窗口；
- 六个 RPC：发码、读码、投票、后台列表、结果、汇总。

默认窗口是北京时间 **2026-12-13 20:00 → 2026-12-17 00:00**。如需调整：

```sql
update game_jam_showcase.settings
set vote_code_opens_at = '2026-12-13 20:00:00+08',
    vote_code_closes_at = '2026-12-17 00:00:00+08'
where singleton;
```

## 2. 生成邀请码

打开 `/admin` → **选手票** → **生成/补发邀请码**。

- 只为 `profiles.team_id is not null` 的当前在队成员生成；
- 已有码的人不会重发、不会重绑；
- 生成后表格会显示姓名、邮箱、队伍、码、票数、状态。

也可以直接调 RPC：

```sql
select * from public.issue_game_jam_vote_codes();
```

邀请码格式是 `GJ-` + 10 位十六进制，随机生成；一码一人，唯一约束在 `user_id` 上。

## 3. 发邮件

部署 Edge Function：

```bash
supabase functions deploy send_vote_codes
```

需要的 secrets 与 `send_team_email` 相同：

```bash
supabase secrets set SMTP_HOST=smtp.163.com
supabase secrets set SMTP_PORT=465
supabase secrets set SMTP_USER=<发件邮箱>
supabase secrets set SMTP_PASS=<163 客户端授权码>
supabase secrets set SITE_URL=https://68.64.183.239
```

发送前确认 Nginx 已把 `/functions/v1` 反代到 Supabase（`deploy/yecaoyun/nginx.conf` 里已加入 `functions`）。没有反代时，后台会提示发送失败，直接用下一步的 CSV 兜底。

在后台点 **发送邮件**：

- 只发给 `admin_game_jam_vote_codes()` 返回的码，客户端不能指定收件人；
- 已发送的按 `email_log.dedupe_key = vote_code:<code>` 自动跳过；
- 失败会写 `email_log.last_error`，最多重试 3 次；
- 邮件里带邀请码、投票链接和“补充说明（规则解释）”小字，不写 3+3。

失败时用 **导出邀请码 CSV**，字段是姓名、邮箱、队伍、邀请码、投票链接，可直接导入邮件工具或手动逐封发。

## 4. 投票页

`/vote/<code>` 是公开页面，不需要登录：

- 顶部显示“你正在以「队伍名」选手的身份投票”，本队作品按钮禁用；
- 显示作品列表、本队作品禁用、已投作品禁用、剩余票数；
- 提交后服务端按码计数，并发下用码行锁串行；
- 只返回持码人的剩余票数和已投作品，不返回任何票数统计；
- 页面图片和下载链接使用 `no-referrer`，避免邀请码随 Referer 外泄。

## 5. 统计与导出

后台 **选手票统计** 表按作品显示选手票数；**导出结果 CSV** 给出作品、队伍、选手票。

```sql
-- 明细
select * from public.admin_game_jam_vote_codes();
-- 按作品
select * from public.admin_game_jam_vote_results();
-- 汇总
select public.admin_game_jam_vote_summary();
```

只统计 `vote_code is not null`、非测试、未作废的 `developer` 票；第三方问卷的玩家票不进入这张表。

## 6. 验证

```bash
npm run test:showcase   # 包含 vote codes 的迁移与 RPC 用例
npm run build
```

测试覆盖：只给在队成员发码、重复生成不重发、本队作品拒绝、重复票、3 票上限、按作品统计、非管理员拒绝。

## 7. 运营注意

- 邀请码是 bearer 凭证：拿到链接的人就能投。转发/泄露的风险由持码人承担，组织者不补发、不挂失；
- 一码最多 3 票；只投了 1–2 票的码到期自动失效；
- 需要换绑或补发时，先删掉该用户的码再重新生成：

  ```sql
  delete from game_jam_showcase.vote_codes where user_id = '<uuid>';
  ```

- 投票结束后建议导出 `vote_codes` 与 `votes` 留档，再按需清理。
