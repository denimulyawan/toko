import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, TenantAccess } from '../types';
import { auditStatement } from '../lib/audit';
import { all, nowIso, one } from '../lib/db';
import { AppError, ok, readJson } from '../lib/http';

function auditType(access: TenantAccess): 'user' | 'platform' {
  return access.platformMode ? 'platform' : 'user';
}
function requirePermission(access: TenantAccess, code: string) {
  if (!access.permissions.has(code)) throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini.');
}
const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Format periode harus YYYY-MM.');

type PeriodRow = { period: string; note: string | null; closed_by_name: string; closed_at: string };

export const periodsRoutes = new Hono<AppEnv>();

periodsRoutes.get('/periods', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'tenant.periods.manage');
  const rows = await all<PeriodRow>(access.db, 'SELECT period, note, closed_by_name, closed_at FROM period_closes ORDER BY period DESC');
  return ok(c, { periods: rows.map((row) => ({ period: row.period, note: row.note, closedByName: row.closed_by_name, closedAt: row.closed_at })) });
});

const closeSchema = z.object({ period: periodSchema, note: z.string().trim().max(500).nullable().optional() });

periodsRoutes.post('/periods/close', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'tenant.periods.manage');
  const body = await readJson(c, closeSchema);
  const existing = await one<PeriodRow>(access.db, 'SELECT period, note, closed_by_name, closed_at FROM period_closes WHERE period = ?', body.period);
  if (existing) throw new AppError(409, 'PERIOD_ALREADY_CLOSED', `Periode ${body.period} sudah ditutup.`);
  const now = nowIso();
  await access.db.batch([
    access.db.prepare('INSERT INTO period_closes (period, note, closed_by, closed_by_name, closed_at) VALUES (?, ?, ?, ?, ?)').bind(body.period, body.note ?? null, access.user.id, access.user.name, now),
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'period.closed', entityType: 'period', entityId: body.period, detail: { note: body.note ?? null },
    }),
  ]);
  return ok(c, { period: { period: body.period, note: body.note ?? null, closedByName: access.user.name, closedAt: now } }, 201);
});

const reopenSchema = z.object({ period: periodSchema, reason: z.string().trim().min(3, 'Alasan membuka kembali periode wajib diisi.').max(500) });

periodsRoutes.post('/periods/reopen', async (c) => {
  const access = c.get('tenantAccess');
  requirePermission(access, 'tenant.periods.manage');
  const body = await readJson(c, reopenSchema);
  const existing = await one<PeriodRow>(access.db, 'SELECT period, note, closed_by_name, closed_at FROM period_closes WHERE period = ?', body.period);
  if (!existing) throw new AppError(404, 'PERIOD_NOT_CLOSED', `Periode ${body.period} tidak sedang ditutup.`);
  await access.db.batch([
    access.db.prepare('DELETE FROM period_closes WHERE period = ?').bind(body.period),
    auditStatement(access.db, {
      actorType: auditType(access), actorId: access.user.id, actorName: access.user.name,
      action: 'period.reopened', entityType: 'period', entityId: body.period, detail: { reason: body.reason },
    }),
  ]);
  return ok(c, { reopened: body.period });
});
