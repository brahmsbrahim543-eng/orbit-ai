# Orbit — Project Rules for Claude

## Project Overview
Orbit is a personal AI agent (TypeScript, Node.js, npm workspaces).
- `packages/protocol` — shared types, no dependencies
- `apps/agent` — the AI daemon using Claude Agent SDK
- `apps/relay` — Fastify WebSocket relay server
- `apps/web` — PWA chat frontend (vanilla HTML/CSS/JS)

## Architecture Rules

### Imports
- Always import from `@orbit/protocol` (workspace package), never relative `../../packages/...`
- Use `.js` extensions in all TypeScript imports (ESM requirement)
- Agent imports: `@anthropic-ai/claude-agent-sdk` for the AI loop

### Code Style
- TypeScript strict mode — no implicit `any` unless absolutely necessary
- ESM modules throughout (`"type": "module"` in all package.json)
- `tsx` for running TypeScript directly (no compilation step in dev)

### Security
- Never commit `.env` files (they are gitignored)
- Never log API keys or auth tokens
- The relay is zero-knowledge — it routes messages but never stores them

### Agent SDK Usage
- Use `query()` from `@anthropic-ai/claude-agent-sdk`
- Check `"result" in message` for final result messages
- Default model: `claude-sonnet-4-6`
- Always set `cwd` and `allowedTools` explicitly

## Running the Project

```bash
# Install
npm install

# Local agent mode (no relay needed)
npm run dev:agent:local

# Full stack
npm run dev        # relay + agent
npm run dev:web    # web UI
```

## Common Issues
- `better-sqlite3` requires native bindings — needs Visual C++ Build Tools on Windows
- ESM imports require `.js` extension even for `.ts` files
- `@orbit/protocol` is resolved via npm workspaces symlink in `node_modules`
