// apps/agent/src/context/memory.ts

import Database from "better-sqlite3";
import { join } from "path";
import { homedir } from "os";
import { mkdirSync } from "fs";

const ORBIT_DIR = join(homedir(), ".orbit");
const DB_PATH = join(ORBIT_DIR, "memory.db");

export class Memory {
  private db: Database.Database;

  constructor() {
    mkdirSync(ORBIT_DIR, { recursive: true });
    this.db = new Database(DB_PATH);
    this.db.pragma("journal_mode = WAL");
    this.init();
  }

  private init(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        summary TEXT
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        tools_used TEXT,
        cost_usd REAL DEFAULT 0,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id)
      );
      CREATE TABLE IF NOT EXISTS user_profile (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS scheduled_tasks (
        id TEXT PRIMARY KEY,
        cron_expr TEXT,
        run_at INTEGER,
        command TEXT NOT NULL,
        enabled INTEGER DEFAULT 1,
        last_run INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages(conversation_id, created_at);
    `);
  }

  createConversation(): string {
    const id = crypto.randomUUID();
    const now = Date.now();
    this.db.prepare("INSERT INTO conversations (id, created_at, updated_at) VALUES (?, ?, ?)").run(id, now, now);
    return id;
  }

  addMessage(convId: string, role: "user" | "assistant", content: string, toolsUsed?: string[], costUsd?: number): void {
    this.db.prepare(
      "INSERT INTO messages (id, conversation_id, role, content, tools_used, cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(crypto.randomUUID(), convId, role, content, toolsUsed ? JSON.stringify(toolsUsed) : null, costUsd ?? 0, Date.now());
    this.db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(Date.now(), convId);
  }

  getRecentMessages(convId: string, limit = 20): Array<{ role: string; content: string; created_at: number }> {
    return (this.db.prepare("SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?").all(convId, limit) as Array<{ role: string; content: string; created_at: number }>).reverse();
  }

  setProfile(key: string, value: string): void {
    this.db.prepare("INSERT OR REPLACE INTO user_profile (key, value, updated_at) VALUES (?, ?, ?)").run(key, value, Date.now());
  }

  getProfile(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM user_profile WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  getAllProfile(): Record<string, string> {
    const rows = this.db.prepare("SELECT key, value FROM user_profile").all() as Array<{ key: string; value: string }>;
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  scheduleTask(command: string, opts?: { cron?: string; runAt?: number }): string {
    const id = crypto.randomUUID();
    this.db.prepare("INSERT INTO scheduled_tasks (id, cron_expr, run_at, command, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, opts?.cron ?? null, opts?.runAt ?? null, command, Date.now());
    return id;
  }

  getPendingTasks(): Array<{ id: string; command: string; run_at: number }> {
    return this.db.prepare("SELECT * FROM scheduled_tasks WHERE enabled = 1 AND run_at IS NOT NULL AND run_at <= ? ORDER BY run_at").all(Date.now()) as Array<{ id: string; command: string; run_at: number }>;
  }

  getStats(): { totalMessages: number; totalCost: number; totalConversations: number } {
    const m = this.db.prepare("SELECT COUNT(*) as c, COALESCE(SUM(cost_usd),0) as cost FROM messages").get() as { c: number; cost: number };
    const c = this.db.prepare("SELECT COUNT(*) as c FROM conversations").get() as { c: number };
    return { totalMessages: m.c, totalCost: m.cost, totalConversations: c.c };
  }

  close(): void {
    this.db.close();
  }
}
