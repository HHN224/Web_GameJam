#!/bin/bash
# 比赛主题群发触发（2026-12-06 08:00 Asia/Shanghai）
# 函数内部以 theme_published_at 作为时间闸门，且按人幂等去重，可安全重试。
set -uo pipefail

ANON="sb_publishable_UhM9_c89x9QB3yn1N-gdOQ_UJoKx4Li"
URL="https://68.64.183.239/functions/v1/announce_theme"

for i in 1 2 3; do
  resp=$(curl -sS -m 150 -X POST "$URL" \
    -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
    -H "Content-Type: application/json" -d '{}' 2>&1)
  echo "[$(date -Is)] attempt ${i}: ${resp}"
  case "$resp" in
    *'"ok":true'*)  exit 0 ;;
    *'"未到公布时间'*) echo "[$(date -Is)] 未到公布时间，放弃"; exit 1 ;;
  esac
  sleep 60
done
echo "[$(date -Is)] 三次尝试均未成功"
exit 1
