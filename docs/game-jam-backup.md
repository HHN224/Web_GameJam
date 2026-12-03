# Game Jam 业务备份与恢复

野草云的 `game-jam-backup.timer` 每六小时从 Supabase 拉取一次备份，北京时间 02:15、08:15、14:15、20:15 运行。保留最近 28 个成功版本，连续正常运行时约覆盖七天。目标恢复点为最近一次成功快照。失败任务每五分钟重试，达到 systemd 启动限额后保留失败状态，下一次定时任务会再次尝试。

## 备份内容与运行检查

PostgreSQL 自定义格式归档包含 `auth`、`public`、`game_jam_showcase`、`storage` 的数据、表结构、函数、权限及序列。导出与行数清单共享一个只读事务快照。作品图片按该快照中的对象清单下载，核对 ETag 和大小，并记录 SHA-256。所有文件均经 age 加密，完整写入后才发布到 `/var/backups/game-jam`。Supabase 控制面设置、SMTP、签名密钥、第三方登录配置和集群角色属于单独的项目配置。

野草云仅保存 age 公共接收者。恢复身份由运维在站外保管。活动期间每天检查下面的输出，若最新归档已超过七小时，先查看日志，再手动启动一次备份。应定期把校验过的密文复制到第二个存储位置，并为解密身份保留安全的独立恢复副本。

```sh
systemctl list-timers game-jam-backup.timer
systemctl show game-jam-backup.service -p Result -p ExecMainStatus
journalctl -u game-jam-backup.service -n 25
ls -lt /var/backups/game-jam/*.age | head
```

## 重建定时任务

服务器依赖 PostgreSQL 17 客户端、系统 Python 3.11+、psycopg 3 和 age。安装脚本 `deploy/yecaoyun/backup.py` 到 `/usr/local/lib/game-jam/backup.py`，同目录下两个 unit 安装到 `/etc/systemd/system/`。配置目录 `/etc/game-jam-backup` 与归档目录仅限运维读取。备份会临时写入明文，工作目录权限为 0700；机器异常断电后应检查未完成的临时目录。

配置目录内的 `connection` 定义 libpq 的 `PGHOST`、`PGDATABASE`、`PGUSER`、`PGPASSFILE`、`PGSSLMODE=verify-full`、`PGSSLROOTCERT` 及 HTTPS `STORAGE_ORIGIN`。数据库凭据文件权限必须为 0600；`recipient` 仅含 age 公钥。备份登录角色需要穿过 RLS 才能读完整快照，通过 PostgreSQL 内置的 pg_read_all_data 读取包括托管 Auth 与 Storage 在内的完整数据。这个角色拥有数据库范围的读取权限，归档范围限于上述四个 schema。凭据只存放在备份机的 root 私有目录，禁止授予业务写权限、应用管理员身份或 DDL 权限。迁移增加表后复验授权并手动备份。如增加存储桶，先补充对应的对象读取与校验。执行 `systemctl daemon-reload`、`systemctl start game-jam-backup.service`，完成恢复演练后启用 timer。

## 恢复演练

1. 在站外受控目录核对密文摘要，用恢复身份解密并解包。限制明文目录访问权限，禁止把数据、身份或密码提交至仓库。
2. 对 `snapshot/database.dump` 运行 `pg_restore --list`，与 `snapshot/manifest.json` 对照四个 schema 和对象清单。逐文件验证 `snapshot/objects/<id>` 的 SHA-256。
3. 先恢复至**空的隔离目标**。准备与来源匹配的 PostgreSQL/Supabase 版本、平台角色、扩展及 Auth/Storage 服务。使用 `pg_restore --exit-on-error`；已有托管表的目标需按目录清单分开处理已存在的平台结构和应用结构，不得在生产库试跑清理或覆盖命令。对比每张表行数、账号与资料关联、队伍关系、作品与票据、存储桶及活动开关。独立 PostgreSQL 的数据演练可按需要去除权限和所有者，仅验证数据时不能由此认定全部托管服务可用。
4. 按清单中的原桶和对象名，通过 Storage API 重建文件，核对类型、大小与下载哈希。恢复对象时由目标 Storage 服务维护元数据，避免直接导入重复的对象记录。确认使用目标项目的 Auth、邮件、JWT 和访问策略；需要时让用户重新登录。
5. 在隔离环境走完登录、组队、作品关闭提示和管理员导出后，才决定是否将流量切至恢复环境。演练完成后清除解密出的临时文件。
