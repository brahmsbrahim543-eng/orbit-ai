// apps/agent/src/core/orchestrator.ts
// Multi-backend LLM orchestrator — Claude, OpenAI-compat, Gemini, Ollama.
// Uses fetch directly; zero heavy SDK dependencies.

import { exec } from "child_process";
import { promisify } from "util";
import { readFile, writeFile, readdir } from "fs/promises";
import { readFileSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import os from "os";
import type {
  CommandPayload,
  StreamPayload,
  ResultPayload,
} from "../../../../packages/protocol/src/index.js";
import { ConnectorRegistry } from "../connectors/registry.js";
import { Memory } from "../context/memory.js";

const execAsync = promisify(exec);

// ─── Public config ────────────────────────────────────────────────────────────

export interface OrchestratorConfig {
  model?: string;
  maxTurns?: number;
  workingDirectory?: string;
  systemPrompt?: string;
  onStream?: (chunk: StreamPayload) => void;
}

// ─── Internal types ───────────────────────────────────────────────────────────

interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

// OpenAI-compat conversation format (used internally across all backends)
interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  name?: string; // tool name — used by Gemini's functionResponse
}

interface LLMChunk {
  text?: string;
  toolCalls?: ToolCall[];
}

// ─── Tool definitions ─────────────────────────────────────────────────────────

interface ToolParam {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, { type: string; description?: string }>;
    required?: string[];
  };
}

const TOOLS: ToolParam[] = [
  {
    name: "bash",
    description: "Execute a shell command (file ops, scripts, git, npm, etc.)",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command to run" },
        timeout: { type: "number", description: "Timeout in ms (default 30000)" },
      },
      required: ["command"],
    },
  },
  {
    name: "read_file",
    description: "Read a file's contents as text",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path (absolute or relative to cwd)" },
      },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description: "Write (create or overwrite) a file",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path" },
        content: { type: "string", description: "Content to write" },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "list_files",
    description: "List files and directories at a path",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory path (default: cwd)" },
      },
    },
  },
  {
    name: "edit_file",
    description: "Replace an exact string in a file (safer than write_file for edits to existing files)",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path" },
        old_str: { type: "string", description: "Exact text to find and replace (must be unique in the file)" },
        new_str: { type: "string", description: "Replacement text" },
        replace_all: { type: "boolean", description: "Replace all occurrences (default: false)" },
      },
      required: ["path", "old_str", "new_str"],
    },
  },
  {
    name: "glob",
    description: "Find files matching a glob pattern (e.g. **/*.ts, src/**/*.json)",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob pattern" },
        cwd: { type: "string", description: "Base directory (default: working dir)" },
      },
      required: ["pattern"],
    },
  },
  {
    name: "grep",
    description: "Search file contents using a regex pattern. Returns matching lines with context.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Regex pattern to search for" },
        file_glob: { type: "string", description: "Glob pattern for which files to search (default: **/*)" },
        context: { type: "number", description: "Lines of context before/after each match (default: 2)" },
        cwd: { type: "string", description: "Base directory (default: working dir)" },
      },
      required: ["pattern"],
    },
  },
];

// ─── Read-only tools: parallel execution set ─────────────────────────────────

const READ_ONLY_TOOLS = new Set(["read_file", "list_files", "glob", "grep"]);

// ─── Glob helper (pure Node.js, no extra deps) ────────────────────────────────

async function globFiles(pattern: string, baseDir: string): Promise<string[]> {
  // Build a regex from the glob pattern
  const toRegex = (p: string): RegExp => {
    const esc = p.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    const r = esc
      .replace(/\*\*\//g, "(?:.+/)?")  // **/ matches zero or more dirs
      .replace(/\*\*/g, ".*")           // ** matches anything
      .replace(/\*/g, "[^/]*")          // * matches within one segment
      .replace(/\?/g, "[^/]");          // ? matches single char
    return new RegExp("^" + r + "$", process.platform === "win32" ? "i" : "");
  };

  // Find the static prefix (before the first glob char) for the walk root
  const normPattern = pattern.replace(/\\/g, "/");
  const segments = normPattern.split("/");
  const firstGlobIdx = segments.findIndex((s) => /[*?]/.test(s));
  const staticParts = firstGlobIdx < 0 ? segments : segments.slice(0, firstGlobIdx);
  const walkRoot = resolve(baseDir, staticParts.join("/"));

  const re = toRegex(normPattern);
  const results: string[] = [];

  async function walk(dir: string): Promise<void> {
    let entries: import("fs").Dirent[];
    try { entries = await readdir(dir, { withFileTypes: true }); }
    catch { return; }

    await Promise.all(entries.map(async (e) => {
      const full = join(dir, e.name);
      const rel = full.replace(baseDir, "").replace(/\\/g, "/").replace(/^\//, "");
      if (e.isDirectory()) {
        // Skip common noise directories
        if (e.name === "node_modules" || e.name === ".git" || e.name === "dist") return;
        await walk(full);
      } else if (re.test(rel)) {
        results.push(full);
      }
    }));
  }

  await walk(walkRoot);
  return results.sort();
}

// ─── Grep helper ──────────────────────────────────────────────────────────────

async function grepFiles(
  pattern: string,
  fileGlob: string,
  baseDir: string,
  context = 2
): Promise<string> {
  const files = await globFiles(fileGlob, baseDir);
  let regex: RegExp;
  try { regex = new RegExp(pattern, "g"); }
  catch (e) { return `Invalid regex: ${e}`; }

  const sections: string[] = [];

  await Promise.all(files.slice(0, 100).map(async (file) => {
    let content: string;
    try { content = await readFile(file, "utf-8"); }
    catch { return; }

    const lines = content.split("\n");
    const matchedLineNums = new Set<number>();
    for (let i = 0; i < lines.length; i++) {
      regex.lastIndex = 0;
      if (regex.test(lines[i])) {
        for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) {
          matchedLineNums.add(j);
        }
      }
    }

    if (matchedLineNums.size === 0) return;

    const relPath = file.replace(baseDir, "").replace(/^[/\\]/, "");
    const out = Array.from(matchedLineNums)
      .sort((a, b) => a - b)
      .map((i) => `${i + 1}: ${lines[i]}`)
      .join("\n");
    sections.push(`\n--- ${relPath} ---\n${out}`);
  }));

  return sections.length > 0 ? sections.join("\n") : "No matches found";
}

// ─── Tool executor ────────────────────────────────────────────────────────────

async function executeTool(
  name: string,
  args: Record<string, unknown>,
  cwd: string
): Promise<string> {
  try {
    switch (name) {
      case "bash": {
        const { stdout, stderr } = await execAsync(args.command as string, {
          cwd,
          timeout: (args.timeout as number) ?? 30_000,
          maxBuffer: 5 * 1024 * 1024,
        });
        return stdout + (stderr ? `\nSTDERR:\n${stderr}` : "");
      }
      case "read_file":
        return await readFile(args.path as string, "utf-8");
      case "write_file":
        await writeFile(args.path as string, args.content as string, "utf-8");
        return `Written ${(args.content as string).length} bytes to ${args.path}`;
      case "list_files": {
        const dir = (args.path as string) ?? cwd;
        const entries = await readdir(dir, { withFileTypes: true });
        return entries
          .map((e) => `${e.isDirectory() ? "[dir] " : "[file]"} ${e.name}`)
          .join("\n");
      }
      case "edit_file": {
        const filePath = args.path as string;
        let content: string;
        try { content = readFileSync(filePath, "utf-8"); }
        catch { return `Error: Cannot read file: ${filePath}`; }
        const oldStr = args.old_str as string;
        const newStr = args.new_str as string;
        const replaceAll = !!(args.replace_all as boolean | undefined);
        const count = content.split(oldStr).length - 1;
        if (count === 0) return `Error: old_str not found in ${filePath}`;
        if (count > 1 && !replaceAll) {
          return `Error: old_str matches ${count} times — set replace_all=true or provide more context to make it unique`;
        }
        const updated = replaceAll
          ? content.split(oldStr).join(newStr)
          : content.replace(oldStr, newStr);
        writeFileSync(filePath, updated, "utf-8");
        return `Replaced ${count} occurrence(s) in ${filePath}`;
      }
      case "glob": {
        const base = (args.cwd as string | undefined) ?? cwd;
        const files = await globFiles(args.pattern as string, base);
        return files.length > 0
          ? files.map((f) => f.replace(base, "").replace(/^[/\\]/, "")).join("\n")
          : "No files matched";
      }
      case "grep": {
        const base = (args.cwd as string | undefined) ?? cwd;
        const fileGlob = (args.file_glob as string | undefined) ?? "**/*";
        const context = (args.context as number | undefined) ?? 2;
        return await grepFiles(args.pattern as string, fileGlob, base, context);
      }
      default:
        return `Unknown tool: ${name}`;
    }
  } catch (err) {
    return `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
}

// ─── SSE reader helper ────────────────────────────────────────────────────────

async function* readSSE(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) yield line;
  }
  if (buf) yield buf;
}

// ─── OpenAI-compatible backend (OpenAI, Ollama, Groq, DeepSeek, Mistral…) ────

async function* chatOpenAI(
  baseUrl: string,
  apiKey: string | undefined,
  model: string,
  messages: ChatMessage[]
): AsyncGenerator<LLMChunk> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      messages,
      tools: TOOLS.map((t) => ({ type: "function", function: t })),
      tool_choice: "auto",
      stream: true,
    }),
  });

  if (!res.ok || !res.body) {
    throw new Error(`[openai] ${res.status}: ${await res.text()}`);
  }

  // Accumulate tool call deltas across chunks
  const pending = new Map<number, { id: string; name: string; args: string }>();

  for await (const line of readSSE(res.body)) {
    if (!line.startsWith("data: ")) continue;
    const raw = line.slice(6).trim();
    if (raw === "[DONE]") break;

    let chunk: Record<string, unknown>;
    try { chunk = JSON.parse(raw); } catch { continue; }

    const delta = (chunk.choices as Array<{ delta: Record<string, unknown> }>)?.[0]?.delta;
    if (!delta) continue;

    if (typeof delta.content === "string" && delta.content) {
      yield { text: delta.content };
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls as Array<{
        index: number; id?: string;
        function?: { name?: string; arguments?: string };
      }>) {
        const idx = tc.index ?? 0;
        if (!pending.has(idx)) pending.set(idx, { id: "", name: "", args: "" });
        const e = pending.get(idx)!;
        if (tc.id) e.id = tc.id;
        if (tc.function?.name) e.name += tc.function.name;
        if (tc.function?.arguments) e.args += tc.function.arguments;
      }
    }
  }

  if (pending.size > 0) {
    yield {
      toolCalls: Array.from(pending.values()).map((tc) => ({
        id: tc.id || crypto.randomUUID(),
        name: tc.name,
        arguments: (() => { try { return JSON.parse(tc.args || "{}"); } catch { return {}; } })(),
      })),
    };
  }
}

// ─── Claude (Anthropic) backend ───────────────────────────────────────────────

// Anthropic uses a different message/tool schema — convert from OpenAI-compat format
type AnthropicPart =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string };

interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | AnthropicPart[];
}

function toAnthropicMessages(messages: ChatMessage[]): AnthropicMessage[] {
  const result: AnthropicMessage[] = [];
  let i = 0;

  while (i < messages.length) {
    const msg = messages[i];
    if (msg.role === "system") { i++; continue; }

    if (msg.role === "user") {
      result.push({ role: "user", content: msg.content ?? "" });
      i++;
    } else if (msg.role === "assistant") {
      if (msg.tool_calls?.length) {
        const parts: AnthropicPart[] = [];
        if (msg.content) parts.push({ type: "text", text: msg.content });
        for (const tc of msg.tool_calls) {
          parts.push({
            type: "tool_use",
            id: tc.id,
            name: tc.function.name,
            input: (() => { try { return JSON.parse(tc.function.arguments); } catch { return {}; } })(),
          });
        }
        result.push({ role: "assistant", content: parts });
        // Collect all consecutive tool results into one user message
        const toolResults: AnthropicPart[] = [];
        i++;
        while (i < messages.length && messages[i].role === "tool") {
          toolResults.push({
            type: "tool_result",
            tool_use_id: messages[i].tool_call_id ?? "",
            content: messages[i].content ?? "",
          });
          i++;
        }
        if (toolResults.length > 0) result.push({ role: "user", content: toolResults });
      } else {
        result.push({ role: "assistant", content: msg.content ?? "" });
        i++;
      }
    } else {
      i++; // skip orphaned tool messages
    }
  }

  return result;
}

async function* chatClaude(
  apiKey: string,
  model: string,
  systemPrompt: string,
  messages: ChatMessage[]
): AsyncGenerator<LLMChunk> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      system: systemPrompt,
      messages: toAnthropicMessages(messages),
      tools: TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      })),
      max_tokens: 8192,
      stream: true,
    }),
  });

  if (!res.ok || !res.body) {
    throw new Error(`[claude] ${res.status}: ${await res.text()}`);
  }

  const toolCalls: ToolCall[] = [];
  let currentId = "";
  let currentName = "";
  let currentInput = "";

  for await (const line of readSSE(res.body)) {
    if (!line.startsWith("data: ")) continue;
    let event: Record<string, unknown>;
    try { event = JSON.parse(line.slice(6)); } catch { continue; }

    const type = event.type as string;

    if (type === "content_block_start") {
      const block = event.content_block as Record<string, unknown>;
      if (block?.type === "tool_use") {
        currentId = block.id as string;
        currentName = block.name as string;
        currentInput = "";
      }
    } else if (type === "content_block_delta") {
      const delta = event.delta as Record<string, unknown>;
      if (delta?.type === "text_delta") {
        yield { text: delta.text as string };
      } else if (delta?.type === "input_json_delta") {
        currentInput += delta.partial_json as string;
      }
    } else if (type === "content_block_stop") {
      if (currentName) {
        toolCalls.push({
          id: currentId,
          name: currentName,
          arguments: (() => { try { return JSON.parse(currentInput || "{}"); } catch { return {}; } })(),
        });
        currentId = "";
        currentName = "";
      }
    } else if (type === "message_stop") {
      if (toolCalls.length > 0) yield { toolCalls };
      return;
    }
  }
}

// ─── Google Gemini backend ────────────────────────────────────────────────────

type GeminiPart =
  | { text: string }
  | { functionCall: { name: string; args: Record<string, unknown> } }
  | { functionResponse: { name: string; response: Record<string, unknown> } };

function toGeminiContents(messages: ChatMessage[]): Array<{ role: "user" | "model"; parts: GeminiPart[] }> {
  const result: Array<{ role: "user" | "model"; parts: GeminiPart[] }> = [];

  for (const msg of messages) {
    if (msg.role === "system") continue;

    if (msg.role === "user") {
      result.push({ role: "user", parts: [{ text: msg.content ?? "" }] });
    } else if (msg.role === "assistant") {
      const parts: GeminiPart[] = [];
      if (msg.content) parts.push({ text: msg.content });
      for (const tc of msg.tool_calls ?? []) {
        parts.push({
          functionCall: {
            name: tc.function.name,
            args: (() => { try { return JSON.parse(tc.function.arguments); } catch { return {}; } })(),
          },
        });
      }
      if (parts.length > 0) result.push({ role: "model", parts });
    } else if (msg.role === "tool") {
      // Gemini expects function results back as user messages with functionResponse parts
      result.push({
        role: "user",
        parts: [{
          functionResponse: {
            name: msg.name ?? "unknown",
            response: { content: msg.content ?? "" },
          },
        }],
      });
    }
  }

  return result;
}

async function* chatGemini(
  apiKey: string,
  model: string,
  systemPrompt: string,
  messages: ChatMessage[]
): AsyncGenerator<LLMChunk> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${apiKey}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: toGeminiContents(messages),
      tools: [{ functionDeclarations: TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      })) }],
      systemInstruction: { parts: [{ text: systemPrompt }] },
    }),
  });

  if (!res.ok || !res.body) {
    throw new Error(`[gemini] ${res.status}: ${await res.text()}`);
  }

  const toolCalls: ToolCall[] = [];

  for await (const line of readSSE(res.body)) {
    if (!line.startsWith("data: ")) continue;
    let event: Record<string, unknown>;
    try { event = JSON.parse(line.slice(6)); } catch { continue; }

    const parts = (
      event.candidates as Array<{ content: { parts: GeminiPart[] } }>
    )?.[0]?.content?.parts;

    if (!parts) continue;

    for (const part of parts) {
      if ("text" in part && part.text) {
        yield { text: part.text };
      } else if ("functionCall" in part) {
        toolCalls.push({
          id: crypto.randomUUID(),
          name: part.functionCall.name,
          arguments: part.functionCall.args,
        });
      }
    }
  }

  if (toolCalls.length > 0) yield { toolCalls };
}

// ─── Orchestrator ─────────────────────────────────────────────────────────────

export class Orchestrator {
  private memory: Memory;
  private connectors: ConnectorRegistry;
  private currentConversationId: string | null = null;
  private envContext = "";

  constructor() {
    this.memory = new Memory();
    this.connectors = new ConnectorRegistry();
  }

  async init(): Promise<void> {
    await this.connectors.authorizeAll();
    this.envContext = await this.buildEnvContext();
    console.log("[Orchestrator] Initialized");
    console.log(`[Orchestrator] ${this.connectors.getAuthorizedCount()} connectors active`);
    console.log(`[Orchestrator] Backend: ${this.backendLabel()}`);
  }

  private async buildEnvContext(): Promise<string> {
    const platform = `${os.platform()} ${os.release()} (${os.arch()})`;
    const nodeVer = process.version;
    const cwd = process.env.ORBIT_WORKING_DIR ?? process.cwd();
    const home = os.homedir();

    let gitBranch = "";
    try {
      const { stdout } = await execAsync("git rev-parse --abbrev-ref HEAD", { cwd, timeout: 3000 });
      gitBranch = stdout.trim();
    } catch { /* not a git repo */ }

    let gitStatus = "";
    if (gitBranch) {
      try {
        const { stdout } = await execAsync("git status --short", { cwd, timeout: 3000 });
        const lines = stdout.trim().split("\n").filter(Boolean);
        if (lines.length > 0) gitStatus = `\n  Git status: ${lines.length} changed file(s)`;
      } catch { /* ignore */ }
    }

    return [
      `\nEnvironment:`,
      `  OS: ${platform}`,
      `  Node: ${nodeVer}`,
      `  Home: ${home}`,
      `  CWD: ${cwd}`,
      gitBranch ? `  Git branch: ${gitBranch}${gitStatus}` : "",
    ].filter(Boolean).join("\n");
  }

  async execute(
    command: CommandPayload,
    config: OrchestratorConfig = {}
  ): Promise<ResultPayload> {
    const commandId = crypto.randomUUID();
    const startTime = Date.now();
    const toolsUsed: string[] = [];

    const convId =
      command.conversationId ??
      this.currentConversationId ??
      this.memory.createConversation();
    this.currentConversationId = convId;

    this.memory.addMessage(convId, "user", command.text);

    const recentMessages = this.memory.getRecentMessages(convId, 10);
    const cwd = config.workingDirectory ?? process.cwd();
    const userProfile = this.memory.getAllProfile();
    const connectorInfo = this.connectors.getConnectorDescriptions();
    const systemPrompt = this.buildSystemPrompt(config.systemPrompt, userProfile, connectorInfo, cwd);

    // Build message history in OpenAI-compat format
    const messages: ChatMessage[] = [{ role: "system", content: systemPrompt }];
    for (const m of recentMessages.slice(0, -1)) {
      messages.push({ role: m.role as "user" | "assistant", content: m.content });
    }
    let userContent = command.text;
    if (command.context) userContent += `\n\nContext: ${JSON.stringify(command.context)}`;
    messages.push({ role: "user", content: userContent });

    try {
      let finalText = "";
      const maxTurns = config.maxTurns ?? 20;

      for (let turn = 0; turn < maxTurns; turn++) {
        let turnText = "";
        let turnToolCalls: ToolCall[] = [];

        for await (const chunk of this.callBackend(systemPrompt, messages)) {
          if (chunk.text) {
            turnText += chunk.text;
            config.onStream?.({ commandId, chunk: chunk.text, type: "text" });
          }
          if (chunk.toolCalls) {
            turnToolCalls = chunk.toolCalls;
          }
        }

        if (turnText) finalText = turnText;

        // No tool calls → the model is done
        if (turnToolCalls.length === 0) break;

        // Push assistant message (with tool calls) into history
        messages.push({
          role: "assistant",
          content: turnText || null,
          tool_calls: turnToolCalls.map((tc) => ({
            id: tc.id,
            type: "function" as const,
            function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
          })),
        });

        // Announce all tool calls
        for (const tc of turnToolCalls) {
          toolsUsed.push(tc.name);
          config.onStream?.({
            commandId,
            chunk: JSON.stringify(tc.arguments).slice(0, 200),
            type: "tool_use",
            toolName: tc.name,
          });
        }

        // Execute tools: read-only ones run in parallel, write tools run sequentially
        const readOnly = turnToolCalls.filter((tc) => READ_ONLY_TOOLS.has(tc.name));
        const writes = turnToolCalls.filter((tc) => !READ_ONLY_TOOLS.has(tc.name));

        // Results keyed by tool call id (preserve ordering)
        const resultMap = new Map<string, string>();

        // Parallel read-only execution
        await Promise.all(
          readOnly.map(async (tc) => {
            const r = await executeTool(tc.name, tc.arguments, cwd);
            resultMap.set(tc.id, r);
          })
        );

        // Sequential write execution
        for (const tc of writes) {
          resultMap.set(tc.id, await executeTool(tc.name, tc.arguments, cwd));
        }

        // Push results in original order
        for (const tc of turnToolCalls) {
          messages.push({
            role: "tool",
            content: resultMap.get(tc.id) ?? "",
            tool_call_id: tc.id,
            name: tc.name,
          });
        }
      }

      this.memory.addMessage(convId, "assistant", finalText, [...new Set(toolsUsed)], 0);

      return {
        commandId,
        result: finalText,
        cost_usd: 0,
        duration_ms: Date.now() - startTime,
        toolsUsed: [...new Set(toolsUsed)],
      };
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      return {
        commandId,
        result: `Error: ${errMsg}`,
        duration_ms: Date.now() - startTime,
        toolsUsed,
      };
    }
  }

  private callBackend(
    systemPrompt: string,
    messages: ChatMessage[]
  ): AsyncGenerator<LLMChunk> {
    const provider = (process.env.ORBIT_PROVIDER ?? "ollama").toLowerCase();

    switch (provider) {
      case "claude": {
        const key = process.env.ANTHROPIC_API_KEY;
        if (!key) throw new Error("ANTHROPIC_API_KEY not set in .env");
        const model = process.env.CLAUDE_MODEL ?? "claude-sonnet-4-20250514";
        return chatClaude(key, model, systemPrompt, messages);
      }
      case "gemini": {
        const key = process.env.GEMINI_API_KEY;
        if (!key) throw new Error("GEMINI_API_KEY not set in .env");
        const model = process.env.GEMINI_MODEL ?? "gemini-2.0-flash";
        return chatGemini(key, model, systemPrompt, messages);
      }
      case "openai": {
        const baseUrl = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
        const model = process.env.OPENAI_MODEL ?? "gpt-4o";
        return chatOpenAI(baseUrl, process.env.OPENAI_API_KEY, model, messages);
      }
      case "ollama":
      default: {
        const base = process.env.OLLAMA_URL ?? "http://localhost:11434";
        const model = process.env.OLLAMA_MODEL ?? "qwen2.5:72b";
        return chatOpenAI(`${base}/v1`, undefined, model, messages);
      }
    }
  }

  private backendLabel(): string {
    const p = (process.env.ORBIT_PROVIDER ?? "ollama").toLowerCase();
    if (p === "claude") return `Claude (${process.env.CLAUDE_MODEL ?? "claude-sonnet-4-20250514"})`;
    if (p === "gemini") return `Gemini (${process.env.GEMINI_MODEL ?? "gemini-2.0-flash"})`;
    if (p === "openai") return `OpenAI-compat (${process.env.OPENAI_MODEL ?? "gpt-4o"} @ ${process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"})`;
    return `Ollama (${process.env.OLLAMA_MODEL ?? "qwen2.5:72b"} @ ${process.env.OLLAMA_URL ?? "http://localhost:11434"})`;
  }

  private buildSystemPrompt(
    custom: string | undefined,
    profile: Record<string, string>,
    connectorInfo: string,
    cwd: string
  ): string {
    const base =
      custom ??
      `You are Orbit, a personal AI agent with full access to the user's computer via tools. Execute tasks autonomously.

Available tools:
- bash: run shell commands, scripts, git, npm, etc.
- read_file: read a file's contents
- write_file: create or overwrite a file completely
- edit_file: replace an exact string in a file (prefer this for targeted edits — safer than write_file)
- list_files: list directory contents
- glob: find files by pattern (e.g. **/*.ts, src/**/*.json)
- grep: search file contents with regex + context lines

Rules:
- Be concise and direct
- Use tools to get things done — don't explain, just do it
- Prefer edit_file over write_file when modifying existing files
- Use glob+grep to explore before reading — find first, then read
- Run read-only research (glob, grep, read_file) before writing
- Ask for confirmation only before destructive/irreversible actions
- Respond in the user's language`;

    const date = new Date().toISOString().slice(0, 10);
    const profileStr =
      Object.keys(profile).length > 0 ? `\nUser profile: ${JSON.stringify(profile)}` : "";
    return `${base}\n\nDate: ${date}${this.envContext}\nWorking directory: ${cwd}${profileStr}${connectorInfo}`;
  }

  getStats() {
    return this.memory.getStats();
  }

  close(): void {
    this.memory.close();
    this.connectors.disconnectAll().catch(() => {});
  }
}
