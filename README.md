# Orbit Agent

[![TypeScript](https://img.shields.io/badge/TypeScript-5.5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-18+-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/badge/license-MIT-22c55e)](LICENSE)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen)](https://github.com/BROUTttt/orbit-ai/issues)
[![GitHub Stars](https://img.shields.io/github/stars/BROUTttt/orbit-ai?style=flat&logo=github&color=gold)](https://github.com/BROUTttt/orbit-ai)
[![Self-host Free](https://img.shields.io/badge/self--host-free%20forever-7c5cfc)](https://github.com/BROUTttt/orbit-ai#quick-start)

**Orbit** is a personal AI agent that runs on your PC and is remotely controllable from any device — phone, tablet, or browser. It uses your LLM of choice (local Ollama, Claude, GPT-4o, Gemini) to autonomously execute tasks on your machine: run shell commands, read and edit files, search your codebase, and more.

---

## Architecture

```
┌──────────────────────────────────────────────────────────┐
│                     Your Network                          │
│                                                           │
│  ┌──────────────┐   WebSocket    ┌───────────────────┐   │
│  │  apps/web    │◄──────────────►│   apps/relay      │   │
│  │  PWA UI      │  orbit protocol│   Fastify WS      │   │
│  └──────────────┘                └─────────┬─────────┘   │
│                                            │ WebSocket    │
│                                   ┌────────▼──────────┐  │
│                                   │   apps/agent      │  │
│                                   │   AI Daemon       │  │
│                                   │                   │  │
│                                   │  ┌─────────────┐  │  │
│                                   │  │ Orchestrator│  │  │
│                                   │  │  7 tools    │  │  │
│                                   │  │  agentic    │  │  │
│                                   │  │  loop       │  │  │
│                                   │  └─────────────┘  │  │
│                                   │                   │  │
│                                   │  LLM backends:    │  │
│                                   │  • Ollama (local) │  │
│                                   │  • Claude         │  │
│                                   │  • OpenAI-compat  │  │
│                                   │  • Gemini         │  │
│                                   └───────────────────┘  │
└──────────────────────────────────────────────────────────┘
```

| Package | Description |
|---|---|
| `packages/protocol` | Shared TypeScript types for the WebSocket message protocol |
| `apps/agent` | AI daemon — orchestrates the agentic loop, executes tools |
| `apps/relay` | Fastify WebSocket relay — bridges the web UI to the agent |
| `apps/web` | PWA chat interface — sidebar, markdown, settings panel |

---

## Features

- **Multi-backend LLM** — swap between Ollama, Claude, OpenAI-compatible APIs, and Gemini with one env variable
- **7 built-in tools** — `bash`, `read_file`, `write_file`, `edit_file`, `list_files`, `glob`, `grep`
- **Parallel tool execution** — read-only tools (`read_file`, `glob`, `grep`, `list_files`) run concurrently via `Promise.all`
- **Streaming responses** — text and tool-use events streamed token-by-token to the UI
- **Conversation memory** — SQLite-backed history, persists across restarts
- **Premium PWA** — installable, works offline, ChatGPT-style dark UI
  - Sidebar with conversation history grouped by date (Today / Yesterday / Past 7 days)
  - Full markdown rendering via `marked.js` + syntax highlighting via `highlight.js`
  - Animated tool chips color-coded by type with live spinner
  - Settings panel: relay URL, auth token, device ID, LLM provider, model
  - Mobile-first responsive design
- **Zero SDK lock-in** — direct `fetch` calls to all LLM APIs, no heavy dependencies
- **Local CLI mode** — run without a relay for terminal use

---

## Quick Start

### Prerequisites

- [Node.js](https://nodejs.org/) 18 or later
- **Windows only:** [Visual C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) (required by `better-sqlite3`)
- One of: [Ollama](https://ollama.ai/) running locally, or an API key for Claude / OpenAI / Gemini

### 1. Clone & install

```bash
git clone https://github.com/yourname/orbit.git
cd orbit

# Install dependencies for each package independently
npm install --prefix packages/protocol
npm install --prefix apps/agent
npm install --prefix apps/relay
```

> **Note:** This project uses independent `npm install` per package instead of npm workspaces because the drive may be formatted as exFAT (no symlink support).

### 2. Configure

```bash
cp .env.example .env
```

Edit `.env` and choose your LLM provider:

```env
# ── Free local option (no API key needed) ──────────────
ORBIT_PROVIDER=ollama
OLLAMA_MODEL=qwen2.5:72b        # or llama3.3:70b, deepseek-r1:70b

# ── Claude (Anthropic) ─────────────────────────────────
# ORBIT_PROVIDER=claude
# ANTHROPIC_API_KEY=sk-ant-...
# CLAUDE_MODEL=claude-opus-4-6

# ── OpenAI / Groq / DeepSeek ───────────────────────────
# ORBIT_PROVIDER=openai
# OPENAI_API_KEY=sk-...
# OPENAI_BASE_URL=https://api.openai.com/v1
# OPENAI_MODEL=gpt-4o

# ── Google Gemini ───────────────────────────────────────
# ORBIT_PROVIDER=gemini
# GEMINI_API_KEY=...
# GEMINI_MODEL=gemini-2.0-flash
```

### 3. Run

**Option A — Local CLI (no relay needed)**

```bash
cd apps/agent
npm run start:local
```

```
orbit> List all TypeScript files in src/
orbit> Read the orchestrator and explain what it does
orbit> Create a hello.ts file that prints Hello World
orbit> stats
```

**Option B — Full stack (UI + relay + agent)**

```bash
# Terminal 1 — relay server
cd apps/relay && npm run dev

# Terminal 2 — AI agent
cd apps/agent && npm run dev

# Terminal 3 — web UI (any static file server)
npx serve apps/web -p 8080
```

Open `http://localhost:8080` in your browser. On mobile, use your PC's local IP (e.g. `http://192.168.1.x:8080`).

The web UI connects via WebSocket to the relay at `ws://localhost:3001/ws`. Configure in the Settings panel (⚙️).

---

## Tools Reference

| Tool | Description | Runs parallel |
|---|---|---|
| `bash` | Execute any shell command | No |
| `read_file` | Read a file's full contents | Yes |
| `write_file` | Create or overwrite a file | No |
| `edit_file` | Replace an exact string in a file (safer than write_file for edits) | No |
| `list_files` | List directory contents | Yes |
| `glob` | Find files matching a pattern (`**/*.ts`, `src/**/*.json`) | Yes |
| `grep` | Search file contents with regex + context lines | Yes |

When the model calls multiple read-only tools in the same turn, they execute concurrently for faster responses.

---

## LLM Providers

| `ORBIT_PROVIDER` | Backend | Notes |
|---|---|---|
| `ollama` | Ollama (default) | Free, local. Recommended: `qwen2.5:72b`, `llama3.3:70b` |
| `claude` | Anthropic Claude | Requires `ANTHROPIC_API_KEY`. Best model: `claude-opus-4-6` |
| `openai` | OpenAI-compatible | Works with GPT-4o, Groq, DeepSeek, Mistral, and any OpenAI-compat API |
| `gemini` | Google Gemini | Requires `GEMINI_API_KEY` |

All backends use direct `fetch` — no SDK dependencies, zero vendor lock-in.

---

## Pricing

Orbit is **free and open source**. Self-host it forever at no cost.

| Plan | Price | Description |
|---|---|---|
| **Free** | $0 forever | Full self-hosted Orbit with Ollama. All 7 tools, full history, PWA UI. MIT license. |
| **Pro** | $9.99/mo | Managed relay + Claude/OpenAI included + priority support + encrypted tunnel. |
| **Enterprise** | $29.99/mo | Everything in Pro + REST API + custom connectors + multi-agent + Slack support. |

→ See the [landing page](apps/web/landing.html) for full plan details and Stripe checkout.

---

## Self-Hosting

Orbit is designed to be self-hosted. You own 100% of your data.

```
Your phone/browser  →  Relay (your PC, port 3001)  →  Agent (your PC)  →  LLM (local or cloud)
```

**With Ollama (fully local, zero cost, zero data leaks):**

```bash
# 1. Pull a model
ollama pull qwen2.5:72b

# 2. Configure Orbit
echo "ORBIT_PROVIDER=ollama" >> .env
echo "OLLAMA_MODEL=qwen2.5:72b" >> .env

# 3. Run
bash deploy.sh
```

**Expose relay over the internet (for remote access):**

```nginx
# nginx example — put relay behind TLS
server {
    listen 443 ssl;
    server_name relay.yourdomain.com;

    location /ws {
        proxy_pass http://localhost:3001/ws;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "Upgrade";
    }
}
```

Then set `ORBIT_RELAY_URL=wss://relay.yourdomain.com/ws` in your web UI Settings panel.

---

## Project Structure

```
orbit/
├── packages/
│   └── protocol/               # Shared WS message types (no deps)
│       └── src/index.ts
├── apps/
│   ├── agent/                  # AI daemon
│   │   └── src/
│   │       ├── index.ts            # Entry point (CLI + relay mode)
│   │       ├── core/
│   │       │   └── orchestrator.ts  # Agentic loop, backends, tool runner
│   │       ├── context/
│   │       │   ├── store.ts         # SQLite conversation history
│   │       │   └── memory.ts        # In-memory stats & user profile
│   │       ├── connectors/
│   │       │   └── registry.ts      # Connector plugin registry
│   │       └── transport/
│   │           └── ws-client.ts     # WebSocket relay client
│   ├── relay/                  # Fastify WebSocket relay
│   │   └── src/index.ts
│   └── web/                    # PWA frontend (single HTML file)
│       ├── index.html
│       └── manifest.json
├── .env.example                # Configuration template
├── .gitignore
└── README.md
```

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `ORBIT_PROVIDER` | `ollama` | LLM backend: `ollama` · `claude` · `openai` · `gemini` |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama server base URL |
| `OLLAMA_MODEL` | `qwen2.5:72b` | Ollama model name |
| `ANTHROPIC_API_KEY` | — | Claude API key |
| `CLAUDE_MODEL` | `claude-opus-4-6` | Claude model ID |
| `OPENAI_API_KEY` | — | OpenAI-compatible API key |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compat base URL |
| `OPENAI_MODEL` | `gpt-4o` | OpenAI-compat model |
| `GEMINI_API_KEY` | — | Google Gemini API key |
| `GEMINI_MODEL` | `gemini-2.0-flash` | Gemini model |
| `ORBIT_RELAY_URL` | `ws://localhost:3001/ws` | Relay URL (used by the agent) |
| `ORBIT_DEVICE_ID` | `my-pc` | Agent device identifier |
| `ORBIT_AUTH_TOKEN` | `dev-token` | Shared secret (agent + web UI must match) |
| `ORBIT_WORKING_DIR` | `.` | Agent working directory |
| `PORT` | `3001` | Relay server port |
| `HOST` | `0.0.0.0` | Relay server bind address |

---

## Security

- The relay is **zero-knowledge** — it routes WebSocket frames but never stores or inspects message content
- All connections require a matching `ORBIT_AUTH_TOKEN`
- `.env` files are gitignored — never commit API keys
- For remote access over the internet, run the relay behind a TLS reverse proxy (nginx, Caddy)

---

## Contributing

Pull requests are welcome. For major changes, open an issue first to discuss what you'd like to change.

---

## License

MIT — see [LICENSE](LICENSE).
