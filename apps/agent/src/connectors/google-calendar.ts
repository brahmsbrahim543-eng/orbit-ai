// apps/agent/src/connectors/google-calendar.ts

import { Connector, type ConnectorTool, type ToolResult } from "./base.js";

export class GoogleCalendarConnector extends Connector {
  name = "google_calendar";
  description = "Access the user's Google Calendar. Can list, create, update and delete events.";

  private accessToken: string | null = null;

  async authorize(): Promise<void> {
    this.accessToken = process.env.GOOGLE_ACCESS_TOKEN ?? null;
  }

  isAuthorized(): boolean {
    return this.accessToken !== null;
  }

  getTools(): ConnectorTool[] {
    return [
      {
        name: "calendar_today",
        description: "Get today's events summary",
        parameters: {},
        execute: async () => this.todayEvents(),
      },
      {
        name: "calendar_list",
        description: "List events between two dates",
        parameters: {
          startDate: { type: "string", description: "Start date ISO 8601", required: true },
          endDate: { type: "string", description: "End date ISO 8601", required: true },
        },
        execute: async (args) => this.listEvents(args as { startDate: string; endDate: string }),
      },
      {
        name: "calendar_create",
        description: "Create a new calendar event",
        parameters: {
          title: { type: "string", description: "Event title", required: true },
          startTime: { type: "string", description: "Start time ISO 8601", required: true },
          endTime: { type: "string", description: "End time ISO 8601", required: true },
          description: { type: "string", description: "Event description" },
          location: { type: "string", description: "Event location" },
        },
        execute: async (args) => this.createEvent(args as { title: string; startTime: string; endTime: string; description?: string; location?: string }),
      },
    ];
  }

  private async apiCall(endpoint: string, method = "GET", body?: unknown): Promise<unknown> {
    const res = await fetch(`https://www.googleapis.com/calendar/v3${endpoint}`, {
      method,
      headers: { Authorization: `Bearer ${this.accessToken}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`Google Calendar API ${res.status}`);
    return res.json();
  }

  private async todayEvents(): Promise<ToolResult> {
    try {
      const now = new Date();
      const start = new Date(now.setHours(0, 0, 0, 0)).toISOString();
      const end = new Date(now.setHours(23, 59, 59, 999)).toISOString();
      return this.listEvents({ startDate: start, endDate: end });
    } catch (error) {
      return { success: false, data: null, error: String(error) };
    }
  }

  private async listEvents(args: { startDate: string; endDate: string }): Promise<ToolResult> {
    try {
      const data = await this.apiCall(
        `/calendars/primary/events?timeMin=${encodeURIComponent(args.startDate)}&timeMax=${encodeURIComponent(args.endDate)}&singleEvents=true&orderBy=startTime`
      ) as { items?: Array<{ summary: string; start: { dateTime?: string; date?: string }; end: { dateTime?: string; date?: string }; location?: string }> };
      const events = data.items?.map((e) => ({
        title: e.summary, start: e.start?.dateTime || e.start?.date,
        end: e.end?.dateTime || e.end?.date, location: e.location,
      }));
      return { success: true, data: events };
    } catch (error) {
      return { success: false, data: null, error: String(error) };
    }
  }

  private async createEvent(args: { title: string; startTime: string; endTime: string; description?: string; location?: string }): Promise<ToolResult> {
    try {
      const event = await this.apiCall("/calendars/primary/events", "POST", {
        summary: args.title, start: { dateTime: args.startTime }, end: { dateTime: args.endTime },
        description: args.description, location: args.location,
      }) as { id: string; summary: string; htmlLink: string };
      return { success: true, data: { id: event.id, title: event.summary, link: event.htmlLink } };
    } catch (error) {
      return { success: false, data: null, error: String(error) };
    }
  }
}
