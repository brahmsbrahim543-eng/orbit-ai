// apps/agent/src/connectors/registry.ts

import type { Connector, ConnectorTool } from "./base.js";
import { GoogleCalendarConnector } from "./google-calendar.js";
import { GitHubConnector } from "./github.js";
import { DiscordConnector } from "./discord.js";

export class ConnectorRegistry {
  private connectors: Map<string, Connector> = new Map();

  constructor() {
    this.register(new GoogleCalendarConnector());
    this.register(new GitHubConnector());
    this.register(new DiscordConnector());
  }

  register(connector: Connector): void {
    this.connectors.set(connector.name, connector);
  }

  async authorizeAll(): Promise<void> {
    for (const [name, connector] of this.connectors) {
      try {
        await connector.authorize();
        const status = connector.isAuthorized() ? "active" : "pending auth";
        console.log(`  [connector] ${name}: ${status}`);
      } catch (error) {
        console.error(`  [connector] ${name}: error — ${error}`);
      }
    }
  }

  getAuthorizedCount(): number {
    let count = 0;
    for (const c of this.connectors.values()) {
      if (c.isAuthorized()) count++;
    }
    return count;
  }

  getAllTools(): ConnectorTool[] {
    const tools: ConnectorTool[] = [];
    for (const c of this.connectors.values()) {
      if (c.isAuthorized()) tools.push(...c.getTools());
    }
    return tools;
  }

  getConnectorDescriptions(): string {
    const lines: string[] = [];
    for (const c of this.connectors.values()) {
      if (c.isAuthorized()) {
        const toolNames = c.getTools().map((t) => t.name).join(", ");
        lines.push(`- ${c.name}: ${c.description} [tools: ${toolNames}]`);
      }
    }
    return lines.length > 0 ? `\n\nAvailable connectors:\n${lines.join("\n")}` : "";
  }

  async disconnectAll(): Promise<void> {
    for (const c of this.connectors.values()) await c.disconnect();
  }
}
