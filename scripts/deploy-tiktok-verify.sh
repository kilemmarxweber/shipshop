#!/usr/bin/env bash
# Drop TikTok URL-prefix signature on the VPS (no rebuild needed).
set -euo pipefail
HOST="${1:-root@187.77.85.33}"
ROOT="/var/www/shop/shipshop"
FILE="tiktokVchvGC5akGBR9yXcjCVFfjBxQb4Yk8sZ.txt"
CONTENT="tiktok-developers-site-verification=VchvGC5akGBR9yXcjCVFfjBxQb4Yk8sZ"

ssh -o ConnectTimeout=15 "$HOST" "mkdir -p '$ROOT/public' && printf '%s' '$CONTENT' > '$ROOT/public/$FILE' && ls -la '$ROOT/public/$FILE'"
curl -fsS "https://shipshop.klambocore.com/$FILE"
echo
echo "OK — reopen TikTok Verify for https://shipshop.klambocore.com/"
