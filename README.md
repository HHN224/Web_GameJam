<div align="center">

# 2026 Game Jam · 暨南大学计算机极客协会

面向校内 Game Jam 的一站式活动官网：涵盖赛程公告、规则确认、报名组队、作品提交与公开作品展区。

![Vue 3.5](https://img.shields.io/badge/Vue-3.5-20865F?style=for-the-badge)
![TypeScript 5.9](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge)
![Vite 8](https://img.shields.io/badge/Vite-8-7053B7?style=for-the-badge)
![Supabase](https://img.shields.io/badge/Backend-Supabase-24785A?style=for-the-badge)

</div>

## 作品展区预览

| 《午夜接力》 | 《轨道菜园》 |
| :---: | :---: |
| ![午夜接力的示例游戏画面](public/showcase-demo/relay-screenshot.jpg) | ![轨道菜园的示例游戏画面](public/showcase-demo/garden-screenshot.jpg) |

## 这是什么

这是一套面向暨南大学计算机极客协会 2026 Game Jam 的全栈活动站点（Vue 3 + Supabase），把参赛者、队长、玩家和主办方的流程统一在一个页面内：

| 角色 | 页面入口 | 核心功能 |
| --- | --- | --- |
| 参赛者 | `/` · `/rules` | 查看倒计时与赛程、阅读并确认参赛规则、报名建队或申请入队 |
| 队长 | `/submit` | 维护作品介绍、封面、截图与下载地址（截止后修改需审核） |
| 玩家 | `/projects` | 浏览公开作品卡片与详情、下载试玩并通过问卷链接/二维码投票 |
| 管理员 | `/admin` | 管理报名队伍、审核作品与下载地址变更 |

## 快速开始

需要 **Node.js 22.13+ / 24** 与 **npm**。无需 Supabase 账号即可直接预览本地作品展区：

```powershell
npm ci
npm run dev:demo
```

访问 `http://127.0.0.1:5173/projects` 即可体验内置 PGlite 示例数据。若需联调完整登录、报名与提交功能，复制 `.env.example` 为 `.env.local` 填入开发用 Supabase 配置，应用 `supabase/migrations/` 后运行 `npm run dev`。

## 文档

| 资料 | 用途 |
| --- | --- |
| [活动配置](docs/configuration.md) | 环境变量、倒计时与第三方问卷配置 |
| [部署说明](docs/deployment.md) | 静态站点部署参考 |
| [备份说明](docs/game-jam-backup.md) | 数据备份与恢复指引 |

## 致谢 · Acknowledgements

感谢以下贡献者与开源项目对本站点的支持：

- **[@Danyang56](https://github.com/Danyang56)（DanYang）** — 贡献了报名流程的参赛规则确认弹窗与相关页面交互改造（PR #1），让参赛规则确认环节更加清晰完整。
- **[@bh3gei](https://github.com/bh3gei)** — 提供了优秀的开源初始模板 `hackathon-kit`，作为本项目前期快速搭建的基础。

<a href="https://github.com/HHN224/Web_GameJam/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=HHN224/Web_GameJam" alt="Contributors" />
</a>
