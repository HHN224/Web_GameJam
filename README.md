# 2026 Game Jam

暨南大学计算机极客协会 Game Jam 网站的本地开发仓库。

| 路径 | 内容 |
| --- | --- |
| `src/`、`public/` | 可编辑的 Vue 3 基线。基于 Hackathon Kit，已带入从线上产物提取的中英文活动文案、报名时段、媒体和活动规则下载。 |
| `deployed/` | 2026 年 12 月 2 日从野草云正在使用的发布目录导出的构建产物。文件与导出时的服务器 SHA-256 清单一致。 |
| `supabase/` | 上游的数据库迁移与 `send_team_email` Edge Function。基础建表说明见 [Supabase Setup](docs/supabase-setup.md)。 |
| `deploy/nginx.conf.example` | 根据线上配置整理的 Nginx 示例，含 SPA 回退和 Supabase Auth、REST、Realtime 转发。站点域名和 Supabase 项目地址使用占位值。 |

可编辑基线保留了部分上游组件与页面。它与线上构建的完整 Vue 项目仍有差异。需要核对线上样式和行为时，可查看 `deployed/`。

## 本地预览

使用 Node.js 22.12 或更新版本。作品展区的本地演示自带两款示例作品和本地数据库。

```sh
npm ci
npm run dev:demo
```

打开 [作品展区](http://127.0.0.1:5173/projects)，也可以从 [报名网站首页](http://127.0.0.1:5173/) 的导航进入。演示库首次打开时开始投票，持续七天。玩家票和开发者票各自按浏览器和作品计一次，开发者身份验证待定。截止后页面自动公布两类票数、总票数及各自排行。

示例选票保存在本机的 `~/.local/share/web-game-jam/showcase`。停止预览后，可以用 `npm run demo:report` 查看后台计票，或用 `npm run demo:close` 结束本地示例投票。重新启动预览即可看到公开榜单。

预览原线上发布包时，运行：

```sh
npm ci
npm run preview:snapshot
```

打开 [本地发布版预览](http://127.0.0.1:4173)。该预览限制浏览器的跨域 API 连接，适合查看页面样式、静态素材和下载文件。

编辑 Vue 项目及测试真实账号时，将 `.env.example` 复制到 `.env.local`，然后填入开发 Supabase 的 URL 和 publishable 或 anon key。设置 `VITE_SITE_URL=http://localhost:5173` 并将其加入开发项目的 Auth 重定向白名单。运行：

```sh
npm run dev
npm run build
```

首页组件位于 `src/components/sections/`，文案位于 `src/i18n/`，样式位于 `src/assets/styles/main.css`。新构建输出到 `dist/`。

## 作品展区后台

作品展区的 [数据库迁移](supabase/migrations/20261202_game_jam_showcase.sql) 依赖现有的 `teams` 和 `submissions` 表。队长登录开发环境后，可在 `/submit` 提交或更新游戏介绍、下载链接、封面和截图。封面留空时使用第一张截图。

开发数据库中的投票时间由 `game_jam_showcase.settings` 的 `opens_at` 和 `closes_at` 控制。选票存放在私有的 `game_jam_showcase.votes`。公开接口用数据库时间判断投票状态，截止后才计算并返回榜单。运行 `npm run test:showcase` 可验证截止控制、数据权限、重复投票与队长提交。

示例素材由内置 ImageGen 生成。原始提示场景分别为夜雨工业轨道上的机器人封面、同一游戏的侧滚动关卡截图、等距视角的微型星球菜园截图。素材见 [showcase-demo](public/showcase-demo/)。

## 后端来源

线上 VPS 转发请求到托管的 Supabase 项目。生产数据库、账号、密钥及活动自定义 SQL 在该项目端。线上前端引用了 `get_game_jam_window`、`is_game_jam_admin` RPC，以及 `game_jam_participant_directory`、`game_jam_team_directory` 数据接口。要对齐线上后端行为，需要从该 Supabase 项目获得对应的结构迁移及函数定义。

上游为 [mofa-org/hackathon-kit](https://github.com/mofa-org/hackathon-kit/tree/c1b9a9ddf0e2dac2cb6b2b39357bdd13d48c7afb)，其 README 标明采用 MIT 许可。原说明见 [UPSTREAM.md](UPSTREAM.md)。
