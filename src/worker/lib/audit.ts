import { nowIso, run } from './db';
import { uuid } from './crypto';

export type AuditEntry = {
  actorType: 'user' | 'platform';
  actorId: string;
  actorName?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  storeId?: string | null;
  detail?: unknown;
};

export function auditStatement(db: D1Database, entry: AuditEntry): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_logs (id, actor_type, actor_id, actor_name, action, entity_type, entity_id, store_id, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      uuid(),
      entry.actorType,
      entry.actorId,
      entry.actorName ?? null,
      entry.action,
      entry.entityType ?? null,
      entry.entityId ?? null,
      entry.storeId ?? null,
      entry.detail === undefined ? null : JSON.stringify(entry.detail),
      nowIso(),
    );
}

export async function writeAudit(db: D1Database, entry: AuditEntry): Promise<void> {
  await run(
    db,
    `INSERT INTO audit_logs (id, actor_type, actor_id, actor_name, action, entity_type, entity_id, store_id, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    uuid(),
    entry.actorType,
    entry.actorId,
    entry.actorName ?? null,
    entry.action,
    entry.entityType ?? null,
    entry.entityId ?? null,
    entry.storeId ?? null,
    entry.detail === undefined ? null : JSON.stringify(entry.detail),
    nowIso(),
  );
}

export type PlatformAuditEntry = {
  actorId?: string | null;
  actorName?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  tenantId?: string | null;
  storeId?: string | null;
  detail?: unknown;
};

export async function writePlatformAudit(db: D1Database, entry: PlatformAuditEntry): Promise<void> {
  await run(
    db,
    `INSERT INTO platform_audit_logs (id, actor_type, actor_id, actor_name, action, entity_type, entity_id, tenant_id, store_id, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    uuid(),
    entry.actorId ? 'platform' : 'system',
    entry.actorId ?? null,
    entry.actorName ?? null,
    entry.action,
    entry.entityType ?? null,
    entry.entityId ?? null,
    entry.tenantId ?? null,
    entry.storeId ?? null,
    entry.detail === undefined ? null : JSON.stringify(entry.detail),
    nowIso(),
  );
}
