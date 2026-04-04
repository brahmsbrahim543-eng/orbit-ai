// Orbit Protocol — Types partagés entre tous les composants

export type MessageType =
  | "command"
  | "result"
  | "stream"
  | "status"
  | "error"
  | "ping"
  | "pong";

export interface OrbitMessage {
  id: string;
  type: MessageType;
  payload: unknown;
  timestamp: number;
  deviceId: string;
}

export interface CommandPayload {
  text: string;
  context?: Record<string, unknown>;
  conversationId?: string;
}

export interface ResultPayload {
  commandId: string;
  result: string;
  cost_usd?: number;
  duration_ms?: number;
  toolsUsed?: string[];
}

export interface StreamPayload {
  commandId: string;
  chunk: string;
  type: "text" | "tool_use" | "tool_result";
  toolName?: string;
}

export interface StatusPayload {
  state: "idle" | "thinking" | "executing" | "error";
  currentTask?: string;
  connectedDevices?: number;
}

export function createMessage(
  type: MessageType,
  payload: unknown,
  deviceId: string
): OrbitMessage {
  return {
    id: crypto.randomUUID(),
    type,
    payload,
    timestamp: Date.now(),
    deviceId,
  };
}

export function parseMessage(raw: string): OrbitMessage | null {
  try {
    return JSON.parse(raw) as OrbitMessage;
  } catch {
    return null;
  }
}
