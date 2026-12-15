export type Role = "user" | "nas" | "vps" | "operator" | "admin";

export const VALID_ROLES: readonly Role[] = ["user", "nas", "vps", "operator", "admin"];
export const VPS_ROLES: readonly Role[] = ["vps", "operator", "admin"];
export const NAS_ROLES: readonly Role[] = ["user", "nas", "operator", "admin"];

export interface AuthUser {
  id: number;
  username: string;
  role: Role;
  quota_mb: number;
  is_active: number | boolean;
}

export interface DbClient {
  engine: "sqlite" | "postgres";
  init(): Promise<void>;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<{ lastInsertRowid: number; changes: number }>;
  close(): Promise<void>;
}

export interface VpsNodeRow {
  id: number;
  name: string;
  host: string;
  port: number;
  ssh_user: string;
  status: string;
  created_at?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  allowedRoles: readonly Role[];
  requiresApproval: boolean;
  run: (input: Record<string, unknown>) => Promise<string>;
}

export interface AgentStepRecord {
  step: number;
  thought: string;
  action: string;
  action_input: Record<string, unknown>;
  observation?: string;
  final_answer?: string;
}

export type LlmGenerator = (
  provider: string,
  modelOverride: string | null,
  prompt: string
) => Promise<{ name: string; text: string }>;
