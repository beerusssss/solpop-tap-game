#!/usr/bin/env bash
# Install dependencies, build the Mini App, and start the server.
set -euo pipefail
cd "$(dirname "$0")/.."
npm install
npm run build
exec npm start
