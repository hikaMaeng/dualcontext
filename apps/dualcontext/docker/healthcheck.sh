#!/usr/bin/env bash
# Both services of the container must answer.
set -euo pipefail

node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
curl -fsS --max-time 5 http://127.0.0.1:11235/health >/dev/null
