#!/bin/bash
# Puts the pages on Vercel. Usage: scripts/deploy-front.sh <our server's web address>
# If web/ or the server changed too, run scripts/deploy.sh as well.
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build:web
node scripts/build-front.mjs "$1"
cd web/front
[ -d .vercel ] || vercel link --project sametray --yes
vercel deploy --prod --yes
