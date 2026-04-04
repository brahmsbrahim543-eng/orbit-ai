// apps/relay/src/index.ts — Orbit Relay Server
// Dumb WebSocket relay. Routes encrypted messages between devices.
// Stores nothing. Sees nothing. Zero knowledge.

import Fastify from "fastify";
import websocket from "@fastify/websocket";
import cors from "@fastify/cors";
import type { WebSocket, RawData } from "ws";

interface Device {
  ws: WebSocket;
  deviceId: string;
  connectedAt: number;
}

const rooms = new Map<string, Device[]>();
const fastify = Fastify({ logger: false });

await fastify.register(cors, { origin: true });
await fastify.register(websocket);

fastify.get("/ws", { websocket: true }, (socket: WebSocket, request) => {
  const url = new URL(request.url, `http://${request.hostname}`);
  const token = url.searchParams.get("token") ?? "anon";
  const deviceId = url.searchParams.get("device") ?? "unknown";
  const userId = token; // TODO: JWT validation

  if (!rooms.has(userId)) rooms.set(userId, []);
  const room = rooms.get(userId)!;
  const device: Device = { ws: socket, deviceId, connectedAt: Date.now() };
  room.push(device);

  log(`+ ${deviceId} joined (${room.length} devices)`);

  socket.on("message", (data: RawData) => {
    const msg = data.toString();
    for (const other of room) {
      if (other.deviceId !== deviceId && other.ws.readyState === 1) {
        other.ws.send(msg);
      }
    }
  });

  socket.on("close", () => {
    const idx = room.findIndex((d) => d.deviceId === deviceId);
    if (idx !== -1) room.splice(idx, 1);
    if (room.length === 0) rooms.delete(userId);
    log(`- ${deviceId} left`);
  });
});

fastify.get("/health", async () => {
  let devices = 0;
  for (const r of rooms.values()) devices += r.length;
  return { status: "ok", users: rooms.size, devices, uptime: Math.round(process.uptime()) };
});

const PORT = Number(process.env.PORT ?? 3001);
await fastify.listen({ port: PORT, host: "0.0.0.0" });

function log(msg: string) {
  console.log(`  [relay] ${msg}`);
}

console.log(`
  ╭──────────────────────────────╮
  │    Orbit Relay v0.1          │
  │    port ${PORT}                  │
  ╰──────────────────────────────╯
`);
