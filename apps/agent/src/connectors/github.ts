// apps/agent/src/connectors/github.ts

import { Connector, type ConnectorTool, type ToolResult } from "./base.js";

export class GitHubConnector extends Connector {
  name = "github";
  description = "Access GitHub. Can list repos, create issues, read PRs, and manage code.";

  private token: string | null = null;

  async authorize(): Promise<void> {
    this.token = process.env.GITHUB_TOKEN ?? null;
  }

  isAuthorized(): boolean {
    return this.token !== null;
  }

  getTools(): ConnectorTool[] {
    return [
      {
        name: "github_repos",
        description: "List user's GitHub repositories",
        parameters: {
          sort: { type: "string", description: "Sort by: updated, created, pushed", enum: ["updated", "created", "pushed"] },
        },
        execute: async (args) => this.listRepos(args as { sort?: string }),
      },
      {
        name: "github_create_repo",
        description: "Create a new GitHub repository",
        parameters: {
          name: { type: "string", description: "Repository name", required: true },
          description: { type: "string", description: "Repository description" },
          isPrivate: { type: "boolean", description: "Private repo (default: false)" },
        },
        execute: async (args) => this.createRepo(args as { name: string; description?: string; isPrivate?: boolean }),
      },
      {
        name: "github_create_issue",
        description: "Create an issue on a repository",
        parameters: {
          repo: { type: "string", description: "owner/repo format", required: true },
          title: { type: "string", description: "Issue title", required: true },
          body: { type: "string", description: "Issue body (markdown)" },
        },
        execute: async (args) => this.createIssue(args as { repo: string; title: string; body?: string }),
      },
    ];
  }

  private async api(endpoint: string, method = "GET", body?: unknown): Promise<unknown> {
    const res = await fetch(`https://api.github.com${endpoint}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`GitHub API ${res.status}`);
    return res.json();
  }

  private async listRepos(args: { sort?: string }): Promise<ToolResult> {
    try {
      const repos = await this.api(`/user/repos?sort=${args.sort ?? "updated"}&per_page=10`) as Array<{
        full_name: string; description: string; stargazers_count: number;
        language: string; html_url: string; updated_at: string;
      }>;
      return {
        success: true,
        data: repos.map((r) => ({
          name: r.full_name, description: r.description, stars: r.stargazers_count,
          language: r.language, url: r.html_url, updatedAt: r.updated_at,
        })),
      };
    } catch (error) {
      return { success: false, data: null, error: String(error) };
    }
  }

  private async createRepo(args: { name: string; description?: string; isPrivate?: boolean }): Promise<ToolResult> {
    try {
      const repo = await this.api("/user/repos", "POST", {
        name: args.name, description: args.description ?? "", private: args.isPrivate ?? false, auto_init: true,
      }) as { full_name: string; html_url: string; clone_url: string };
      return { success: true, data: { name: repo.full_name, url: repo.html_url, clone: repo.clone_url } };
    } catch (error) {
      return { success: false, data: null, error: String(error) };
    }
  }

  private async createIssue(args: { repo: string; title: string; body?: string }): Promise<ToolResult> {
    try {
      const issue = await this.api(`/repos/${args.repo}/issues`, "POST", { title: args.title, body: args.body ?? "" }) as { number: number; html_url: string };
      return { success: true, data: { number: issue.number, url: issue.html_url } };
    } catch (error) {
      return { success: false, data: null, error: String(error) };
    }
  }
}
