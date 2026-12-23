#!/bin/bash
# Copies the app to the SameTray server and restarts it. Usage: scripts/deploy.sh <server address>
set -euo pipefail
cd "$(dirname "$0")/.."
npm run compile
npm run build:web
IP=$1
HOST=${IP//./-}.sslip.io
SSH="ssh -i .secrets/sametray_ssh -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10"
rsync -azR -e "$SSH" package.json package-lock.json web/server.mjs web/pages.mjs web/tables.mjs web/guess.mjs web/public \
  scripts/canteen.mjs scripts/encrypt.mjs scripts/encrypt-worker.mjs scripts/lib-testnet.mjs results/testnet-token.json results/guess.json results/v1-artifact.json \
  artifacts/contracts/SameTray.sol/SameTray.json "ubuntu@$IP:/opt/sametray/"
# Only the four pretend accounts the app uses. The keys go straight to a file only root can read.
node -e 'const k=require("./.secrets/wallets.json");process.stdout.write("TEST_WALLETS="+JSON.stringify(Object.fromEntries(["sponsor","cashierA","student1","student2"].map(r=>[r,{key:k[r].key}])))+"\nPUBLIC_HOST=" + process.argv[1] + "\nDATA_DIR=/var/lib/sametray\nCANTEENS_PER_DAY=Infinity\nFRONT_HOST=sametray.vercel.app\nFRONT_SECRET=" + require("fs").readFileSync(".secrets/front_secret","utf8").trim() + "\nGUESS_ANSWERS=" + require("fs").readFileSync(".secrets/guess-answers.json").toString("base64") + "\n")' "$HOST" |
  $SSH "ubuntu@$IP" 'sudo install -m 600 /dev/stdin /etc/sametray.env'
$SSH "ubuntu@$IP" "HOST=$HOST bash -s" <<'REMOTE'
set -euo pipefail
cd /opt/sametray && npm ci --omit=dev --ignore-scripts --no-audit --no-fund
sudo tee /etc/systemd/system/sametray.service >/dev/null <<'UNIT'
[Unit]
Description=SameTray
After=network-online.target
Wants=network-online.target
[Service]
User=sametray
WorkingDirectory=/opt/sametray
EnvironmentFile=/etc/sametray.env
ExecStart=/usr/local/bin/node web/server.mjs
StateDirectory=sametray
Restart=always
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
[Install]
WantedBy=multi-user.target
UNIT
printf '%s {\n\tencode gzip\n\treverse_proxy 127.0.0.1:4173\n}\n' "$HOST" | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now sametray caddy
sudo systemctl restart sametray
sudo systemctl reload caddy
REMOTE
echo "https://$HOST"
