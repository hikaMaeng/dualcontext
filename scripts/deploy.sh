#!/usr/bin/env bash
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)" || exit 2
exec node scripts/projects/index.mjs deploy "$@"
