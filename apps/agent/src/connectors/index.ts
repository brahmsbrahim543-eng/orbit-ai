// Connector registry — add new connectors here
import type { Connector } from "./base.js";
import { DiscordConnector } from "./discord.js";
import { GitHubConnector } from "./github.js";
import { GoogleCalendarConnector } from "./google-calendar.js";

export function getConnectors(): Connector[] {
  return [
    new DiscordConnector(),
    new GitHubConnector(),
    new GoogleCalendarConnector(),
  ];
}
