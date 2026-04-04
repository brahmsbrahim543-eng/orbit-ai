// SQLite-backed conversation history store
import Database from "better-sqlite3";
import { mkdirSync } from "fs";
import { join } from "path";
import { homedir } from "os";
interface MessageParam {
  role: "user" | "assistant";
  content: string | Array<{ type: string; [key: string]: unknown }>;
}

interface Row {
  id: number;
  session_id: string;
  role: string;
  content: string;
  created_at: number;
}

export class ContextStore {
  private db: Database.Database;

  constructor(dbPath?: string) {
    const path = dbPath ?? join(homedir(), ".orbit", "context.db");
    mkdirSync(join(path, ".."), { recursive: true });
    this.db = new Database(path);
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT    NOT NULL,
        role      TEXT    NOT NULL,
        content   TEXT    NOT NULL,
        created_at INTEGER NOT NULL DEFAULT (unixepoch())
      );
      CREATE INDEX IF NOT EXISTS idx_session ON messages(session_id, id);
    `);
  }

  save(sessionId: string, message: MessageParam): void {
    this.db
      .prepare("INSERT INTO messages (session_id, role, content) VALUES (?, ?, ?)")
      .run(sessionId, message.role, JSON.stringify(message.content));
  }

  getHistory(sessionId: string, limit = 40): MessageParam[] {
    const rows = this.db
      .prepare(
        "SELECT role, content FROM messages WHERE session_id = ? ORDER BY id DESC LIMIT ?"
      )
      .all(sessionId, limit) as Pick<Row, "role" | "content">[];

    return rows
      .reverse()
      .map((r) => ({ role: r.role as "user" | "assistant", content: JSON.parse(r.content) }));
  }

  clearSession(sessionId: string): void {
    this.db.prepare("DELETE FROM messages WHERE session_id = ?").run(sessionId);
  }
}
