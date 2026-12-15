import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import pg from "pg";
import { BACKEND_DIR } from "./env.js";
import type { DbClient } from "./types.js";

const { Pool } = pg;

export function createDb(sqlitePathOverride: string | null = null): DbClient {
  const usePg = Boolean(process.env.POSTGRES_DB) && !sqlitePathOverride;
  let pool: pg.Pool | null = null;
  let sqlite: DatabaseSync | null = null;

  if (usePg) {
    pool = new Pool({
      database: process.env.POSTGRES_DB,
      user: process.env.POSTGRES_USER || "homelab",
      password: process.env.POSTGRES_PASSWORD || "homelab",
      host: process.env.POSTGRES_HOST || "db",
      port: Number(process.env.POSTGRES_PORT || 5432),
    });
  } else {
    const dbFile = sqlitePathOverride || process.env.SQLITE_PATH || path.join(BACKEND_DIR, "homelab.sqlite3");
    sqlite = new DatabaseSync(dbFile);
    sqlite.exec("PRAGMA foreign_keys = ON;");
  }

  function toPgParams(sql: string): string {
    let i = 0;
    return sql.replace(/\?/g, () => `$${++i}`);
  }

  async function init(): Promise<void> {
    const idCol = usePg ? "SERIAL PRIMARY KEY" : "INTEGER PRIMARY KEY AUTOINCREMENT";
    const statements = [
      `CREATE TABLE IF NOT EXISTS users (
        id ${idCol},
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        quota_mb INTEGER NOT NULL DEFAULT 100,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS tokens (
        key TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS vps_nodes (
        id ${idCol},
        name TEXT UNIQUE NOT NULL,
        host TEXT NOT NULL,
        port INTEGER NOT NULL DEFAULT 22,
        ssh_user TEXT NOT NULL DEFAULT 'root',
        status TEXT NOT NULL DEFAULT 'online',
        created_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS pending_approvals (
        id ${idCol},
        username TEXT NOT NULL,
        role TEXT NOT NULL,
        action TEXT NOT NULL,
        action_input TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'pending',
        decided_by TEXT NOT NULL DEFAULT '',
        execution_result TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS agent_trace_logs (
        id ${idCol},
        username TEXT NOT NULL,
        role TEXT NOT NULL,
        provider TEXT NOT NULL,
        query TEXT NOT NULL,
        final_answer TEXT NOT NULL,
        steps TEXT NOT NULL DEFAULT '[]',
        steps_count INTEGER NOT NULL DEFAULT 0,
        blocked INTEGER NOT NULL DEFAULT 0,
        latency_ms REAL NOT NULL DEFAULT 0,
        layers_state TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS storage_volumes (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        mount_path TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS mc_tickets (
        id ${idCol},
        username TEXT NOT NULL,
        mc_ign TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'bug',
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        admin_note TEXT NOT NULL DEFAULT '',
        handled_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ];
    for (const st of statements) {
      if (usePg && pool) await pool.query(st);
      else if (sqlite) sqlite.exec(st);
    }
  }

  async function all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (usePg && pool) {
      const res = await pool.query(toPgParams(sql), params);
      return res.rows as T[];
    }
    if (!sqlite) return [];
    return sqlite.prepare(sql).all(...(params as SQLInputValue[])) as T[];
  }

  async function get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    if (usePg && pool) {
      const res = await pool.query(toPgParams(sql), params);
      return (res.rows[0] as T | undefined) ?? undefined;
    }
    if (!sqlite) return undefined;
    return (sqlite.prepare(sql).get(...(params as SQLInputValue[])) as T | undefined) ?? undefined;
  }

  async function run(sql: string, params: unknown[] = []): Promise<{ lastInsertRowid: number; changes: number }> {
    if (usePg && pool) {
      const hasIdCol =
        /^\s*INSERT\s+INTO\s+(users|vps_nodes|pending_approvals|agent_trace_logs|mc_tickets)\b/i.test(sql) &&
        !/RETURNING\s+/i.test(sql);
      const q = hasIdCol ? `${toPgParams(sql)} RETURNING id` : toPgParams(sql);
      const res = await pool.query(q, params);
      return { lastInsertRowid: Number((res.rows[0] as { id?: number } | undefined)?.id ?? 0), changes: res.rowCount || 0 };
    }
    if (!sqlite) return { lastInsertRowid: 0, changes: 0 };
    const info = sqlite.prepare(sql).run(...(params as SQLInputValue[]));
    return { lastInsertRowid: Number(info.lastInsertRowid || 0), changes: Number(info.changes || 0) };
  }

  async function close(): Promise<void> {
    if (pool) await pool.end();
    if (sqlite) sqlite.close();
  }

  return { engine: usePg ? "postgres" : "sqlite", init, all, get, run, close };
}
