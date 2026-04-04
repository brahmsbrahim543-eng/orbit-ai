// apps/agent/src/connectors/base.ts
// Base interface for all Orbit connectors (plugins)

export interface ConnectorTool {
  name: string;
  description: string;
  parameters: Record<string, ToolParameter>;
  execute: (args: Record<string, unknown>) => Promise<ToolResult>;
}

export interface ToolParameter {
  type: "string" | "number" | "boolean" | "object" | "array";
  description: string;
  required?: boolean;
  enum?: string[];
}

export interface ToolResult {
  success: boolean;
  data: unknown;
  error?: string;
}

export abstract class Connector {
  abstract name: string;
  abstract description: string;

  abstract authorize(): Promise<void>;
  abstract isAuthorized(): boolean;
  abstract getTools(): ConnectorTool[];

  async disconnect(): Promise<void> {}
}
