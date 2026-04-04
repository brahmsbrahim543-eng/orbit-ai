#!/usr/bin/env node
// apps/agent/src/index.ts — Orbit Agent Daemon

import "dotenv/config";
import { WSClient } from "./transport/ws-client.js";
import { Orchestrator } from "./core/orchestrator.js";
import {
  createMessage,
  type CommandPayload,
  type StatusPayload,
  type StreamPayload,
} from "../../../packages/protocol/src/index.js";

// ── Config ───────────────────────────────────────────────
const RELAY_URL = process.env.ORBIT_RELAY_URL ?? "ws://localhost:3001/ws";
const DEVICE_ID = process.env.ORBIT_DEVICE_ID ?? `pc-${Date.now().toString(36)}`;
const AUTH_TOKEN = process.env.ORBIT_AUTH_TOKEN ?? "dev-token";
const WORKING_DIR = process.env.ORBIT_WORKING_DIR ?? process.cwd();
const LOCAL_MODE = process.argv.includes("--local");

console.log(`
  ╭──────────────────────────────╮
  │     Orbit Agent v0.1         │
  │  Your personal AI agent      │
  ╰──────────────────────────────╯

  device:  ${DEVICE_ID}
  relay:   ${LOCAL_MODE ? "local mode (no relay)" : RELAY_URL}
  cwd:     ${WORKING_DIR}
`);

// ── Init orchestrator ────────────────────────────────────
const orchestrator = new Orchestrator();
await orchestrator.init();

// ── Handle a command ─────────────────────────────────────
async function handleCommand(
  command: CommandPayload,
  sendStatus: (s: StatusPayload) => void,
  sendStream: (s: StreamPayload) => void
) {
  sendStatus({ state: "thinking", currentTask: command.text });

  const result = await orchestrator.execute(command, {
    workingDirectory: WORKING_DIR,
    onStream: sendStream,
  });

  sendStatus({ state: "idle" });
  return result;
}

// ── Local CLI mode ───────────────────────────────────────
if (LOCAL_MODE) {
  const readline = await import("readline");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  console.log("  Type your commands below. 'exit' to quit.\n");

  const prompt = () => process.stdout.write("\x1b[35morbit>\x1b[0m ");
  prompt();

  rl.on("line", async (line) => {
    const text = line.trim();
    if (!text) return prompt();
    if (text === "exit" || text === "quit") {
      orchestrator.close();
      process.exit(0);
    }

    if (text === "stats") {
      const s = orchestrator.getStats();
      console.log(`\n  Messages: ${s.totalMessages} | Conversations: ${s.totalConversations} | Cost: $${s.totalCost.toFixed(4)}\n`);
      return prompt();
    }

    console.log();

    const result = await handleCommand(
      { text },
      (s) => {
        if (s.state === "thinking") process.stdout.write("  Thinking...\r");
      },
      (chunk) => {
        if (chunk.type === "tool_use") {
          console.log(`  \x1b[36m${chunk.toolName}\x1b[0m`);
        } else if (chunk.type === "text") {
          process.stdout.write(chunk.chunk);
        }
      }
    );

    console.log(`\n\n  \x1b[2m-- ${result.duration_ms}ms | tools: ${result.toolsUsed?.join(", ") || "none"} | $${(result.cost_usd ?? 0).toFixed(4)} --\x1b[0m\n`);
    prompt();
  });
} else {
  // ── Relay mode ───────────────────────────────────────
  const ws = new WSClient({
    relayUrl: RELAY_URL,
    deviceId: DEVICE_ID,
    authToken: AUTH_TOKEN,
    onCommand: async (command, _messageId) => {
      console.log(`\n  Command: "${command.text}"`);

      const result = await handleCommand(
        command,
        (s) => ws.send(createMessage("status", s, DEVICE_ID)),
        (chunk) => ws.send(createMessage("stream", chunk, DEVICE_ID))
      );

      ws.send(createMessage("result", result, DEVICE_ID));
      console.log(`  Done in ${result.duration_ms}ms`);
    },
    onError: (err) => console.error("  WS error:", err.message),
  });

  ws.connect();

  process.on("SIGINT", () => {
    console.log("\n  Shutting down Orbit...");
    ws.disconnect();
    orchestrator.close();
    process.exit(0);
  });
}
