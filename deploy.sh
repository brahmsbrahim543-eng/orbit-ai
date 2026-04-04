#!/usr/bin/env bash
# deploy.sh — One-command Orbit launcher
# Usage: bash deploy.sh [--local]
# --local : start agent in local CLI mode only (no relay, no browser)

set -e

BOLD='\033[1m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
RED='\033[0;31m'
RESET='\033[0m'

echo ""
echo -e "${BOLD}  ╭──────────────────────────────╮${RESET}"
echo -e "${BOLD}  │     Orbit AI Agent            │${RESET}"
echo -e "${BOLD}  │     deploy.sh v0.1            │${RESET}"
echo -e "${BOLD}  ╰──────────────────────────────╯${RESET}"
echo ""

# ── Detect project root ───────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# ── Prerequisites check ───────────────────────────────────────
echo -e "${CYAN}[1/4] Checking prerequisites…${RESET}"

if ! command -v node &>/dev/null; then
  echo -e "${RED}✗ Node.js not found. Install from https://nodejs.org/${RESET}"
  exit 1
fi

NODE_VER=$(node -e "process.stdout.write(process.versions.node)")
echo -e "  ${GREEN}✓${RESET} Node.js $NODE_VER"

if ! command -v npm &>/dev/null; then
  echo -e "${RED}✗ npm not found.${RESET}"
  exit 1
fi
echo -e "  ${GREEN}✓${RESET} npm $(npm -v)"

# ── .env check ────────────────────────────────────────────────
echo ""
echo -e "${CYAN}[2/4] Checking configuration…${RESET}"

if [ ! -f ".env" ]; then
  echo -e "  ${YELLOW}⚠ No .env found — copying .env.example${RESET}"
  cp .env.example .env
  echo -e "  ${YELLOW}  Edit .env to set your LLM provider before running again.${RESET}"
fi

PROVIDER=$(grep -m1 "^ORBIT_PROVIDER=" .env 2>/dev/null | cut -d= -f2 | tr -d '"' | tr -d ' ' || echo "ollama")
echo -e "  ${GREEN}✓${RESET} Provider: ${BOLD}${PROVIDER}${RESET}"

# ── Install dependencies ──────────────────────────────────────
echo ""
echo -e "${CYAN}[3/4] Installing dependencies…${RESET}"

install_if_needed() {
  local dir="$1"
  if [ ! -d "$dir/node_modules" ]; then
    echo -e "  Installing $dir…"
    npm install --prefix "$dir" --silent
    echo -e "  ${GREEN}✓${RESET} $dir"
  else
    echo -e "  ${GREEN}✓${RESET} $dir (already installed)"
  fi
}

install_if_needed "packages/protocol"
install_if_needed "apps/agent"
install_if_needed "apps/relay"

# ── Local mode ────────────────────────────────────────────────
if [[ "$1" == "--local" ]]; then
  echo ""
  echo -e "${CYAN}[4/4] Starting agent in local CLI mode…${RESET}"
  echo -e "  Type commands directly. 'exit' to quit.\n"
  cd apps/agent && npx tsx src/index.ts --local
  exit 0
fi

# ── Full stack mode ───────────────────────────────────────────
echo ""
echo -e "${CYAN}[4/4] Starting relay + agent…${RESET}"
echo ""

# Start relay in background
echo -e "  Starting relay server on port 3001…"
cd "$SCRIPT_DIR/apps/relay"
npx tsx src/index.ts &
RELAY_PID=$!
cd "$SCRIPT_DIR"
sleep 1

# Verify relay is up
if ! kill -0 $RELAY_PID 2>/dev/null; then
  echo -e "  ${RED}✗ Relay failed to start${RESET}"
  exit 1
fi
echo -e "  ${GREEN}✓${RESET} Relay running (PID $RELAY_PID)"

# Start static file server for web UI
echo -e "  Starting web UI on port 8080…"
if command -v npx &>/dev/null; then
  cd "$SCRIPT_DIR/apps/web"
  npx --yes serve -p 8080 . &>/dev/null &
  WEB_PID=$!
  cd "$SCRIPT_DIR"
  sleep 1
  echo -e "  ${GREEN}✓${RESET} Web UI running (PID $WEB_PID)"
  WEB_URL="http://localhost:8080"
else
  WEB_URL="file://$SCRIPT_DIR/apps/web/index.html"
  echo -e "  ${YELLOW}⚠ npx not available — open ${WEB_URL} manually${RESET}"
fi

# Open browser
if command -v xdg-open &>/dev/null; then
  xdg-open "$WEB_URL" &>/dev/null &
elif command -v open &>/dev/null; then
  open "$WEB_URL" &>/dev/null &
elif command -v start &>/dev/null; then
  start "$WEB_URL" &>/dev/null
fi

echo ""
echo -e "  ${BOLD}──────────────────────────────────────────${RESET}"
echo -e "  ${GREEN}Orbit is running!${RESET}"
echo -e "  Web UI:   ${CYAN}${WEB_URL}${RESET}"
echo -e "  Relay WS: ${CYAN}ws://localhost:3001/ws${RESET}"
echo -e "  Provider: ${CYAN}${PROVIDER}${RESET}"
echo -e "  ${BOLD}──────────────────────────────────────────${RESET}"
echo ""
echo -e "  Press ${BOLD}Ctrl+C${RESET} to stop all processes."
echo ""

# Cleanup on exit
cleanup() {
  echo ""
  echo -e "  Stopping Orbit…"
  kill $RELAY_PID 2>/dev/null || true
  kill $WEB_PID 2>/dev/null || true
  exit 0
}
trap cleanup INT TERM

# Start agent in foreground (so Ctrl+C stops everything)
cd "$SCRIPT_DIR/apps/agent"
npx tsx src/index.ts
