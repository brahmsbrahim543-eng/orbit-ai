// apps/agent/src/transport/ws-client.ts

import WebSocket from "ws";
import type { OrbitMessage, CommandPayload } from "../../../../packages/protocol/src/index.js";
import { parseMessage } from "../../../../packages/protocol/src/index.js";

export interface WSClientConfig {
  relayUrl: string;
  deviceId: string;
  authToken: string;
  onCommand: (command: CommandPayload, messageId: string) => void;
  onError?: (error: Error) => void;
}

export class WSClient {
  private ws: WebSocket | null = null;
  private config: WSClientConfig;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingInterval: ReturnType<typeof setInterval> | null = null;
  private alive = true;

  constructor(config: WSClientConfig) {
    this.config = config;
  }

  connect(): void {
    const url = `${this.config.relayUrl}?token=${this.config.authToken}&device=${this.config.deviceId}`;
    this.ws = new WebSocket(url);

    this.ws.on("open", () => {
      console.log("[ws] Connected to relay");
      this.alive = true;
      this.startPing();
    });

    this.ws.on("message", (data) => {
      const message = parseMessage(data.toString());
      if (message?.type === "command") {
        this.config.onCommand(message.payload as CommandPayload, message.id);
      }
    });

    this.ws.on("close", () => {
      console.log("[ws] Disconnected, reconnecting in 3s...");
      this.cleanup();
      this.reconnectTimer = setTimeout(() => this.connect(), 3000);
    });

    this.ws.on("error", (err) => {
      this.config.onError?.(err);
    });

    this.ws.on("pong", () => {
      this.alive = true;
    });
  }

  send(message: OrbitMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  disconnect(): void {
    this.cleanup();
    this.ws?.close();
  }

  private startPing(): void {
    this.pingInterval = setInterval(() => {
      if (!this.alive) {
        this.ws?.terminate();
        return;
      }
      this.alive = false;
      this.ws?.ping();
    }, 30_000);
  }

  private cleanup(): void {
    if (this.pingInterval) clearInterval(this.pingInterval);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
  }
}
