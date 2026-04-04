// apps/agent/src/connectors/discord.ts

import { Connector, type ConnectorTool, type ToolResult } from "./base.js";

export class DiscordConnector extends Connector {
  name = "discord";
  description = "Access Discord. Can read messages, send messages, and list servers.";

  private botToken: string | null = null;

  async authorize(): Promise<void> {
    this.botToken = process.env.DISCORD_BOT_TOKEN ?? null;
  }

  isAuthorized(): boolean {
    return this.botToken !== null;
  }

  getTools(): ConnectorTool[] {
    return [
      {
        name: "discord_servers",
        description: "List Discord servers the bot has access to",
        parameters: {},
        execute: async () => this.listServers(),
      },
      {
        name: "discord_read",
        description: "Read recent messages from a Discord channel",
        parameters: {
          channelId: { type: "string", description: "Discord channel ID", required: true },
          limit: { type: "number", description: "Number of messages (max 50)" },
        },
        execute: async (args) => this.readMessages(args as { channelId: string; limit?: number }),
      },
      {
        name: "discord_send",
        description: "Send a message to a Discord channel",
        parameters: {
          channelId: { type: "string", description: "Discord channel ID", required: true },
          content: { type: "string", description: "Message content", required: true },
        },
        execute: async (args) => this.sendMessage(args as { channelId: string; content: string }),
      },
    ];
  }

  private async api(endpoint: string, method = "GET", body?: unknown): Promise<unknown> {
    const res = await fetch(`https://discord.com/api/v10${endpoint}`, {
      method,
      headers: { Authorization: `Bot ${this.botToken}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`Discord API ${res.status}`);
    return res.json();
  }

  private async listServers(): Promise<ToolResult> {
    try {
      const guilds = await this.api("/users/@me/guilds") as Array<{ id: string; name: string }>;
      return { success: true, data: guilds.map((g) => ({ id: g.id, name: g.name })) };
    } catch (error) {
      return { success: false, data: null, error: String(error) };
    }
  }

  private async readMessages(args: { channelId: string; limit?: number }): Promise<ToolResult> {
    try {
      const msgs = await this.api(`/channels/${args.channelId}/messages?limit=${Math.min(args.limit ?? 10, 50)}`) as Array<{ author: { username: string }; content: string; timestamp: string }>;
      return {
        success: true,
        data: msgs.map((m) => ({ author: m.author.username, content: m.content.slice(0, 500), time: m.timestamp })),
      };
    } catch (error) {
      return { success: false, data: null, error: String(error) };
    }
  }

  private async sendMessage(args: { channelId: string; content: string }): Promise<ToolResult> {
    try {
      const msg = await this.api(`/channels/${args.channelId}/messages`, "POST", { content: args.content }) as { id: string };
      return { success: true, data: { id: msg.id } };
    } catch (error) {
      return { success: false, data: null, error: String(error) };
    }
  }
}
