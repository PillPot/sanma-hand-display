#!/bin/bash
# 拼装单文件油猴脚本（不需要任何构建工具）
set -e
cd "$(dirname "$0")"

OUT=sanma-hand-display.user.js
cat src/00-header.js \
    src/tiles.js \
    src/analysis.js \
    src/20-protocol.js \
    src/30-data.js \
    src/35-strategy.js \
    src/40-ui.js \
    src/50-main.js \
    > "$OUT"

node --check "$OUT"
echo "已生成 $OUT（$(wc -c < "$OUT" | tr -d ' ') 字节），语法检查通过"
