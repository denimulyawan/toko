import type { MiddlewareHandler } from 'hono';
import type { AppEnv, TenantRow } from './types';
import { one } from './lib/db';
import { AppError } from './lib/http';
import { isValidSlug, normalizeSlug } from '../shared/domain';

export const resolveTenant: MiddlewareHandler<AppEnv> = async (c, next) => {
  const slug = normalizeSlug(c.req.param('slug') ?? '');
  if (!isValidSlug(slug)) throw new AppError(404, 'TENANT_NOT_FOUND', 'Toko tidak ditemukan.');
  const tenant = await one<TenantRow>(c.env.PLATFORM_DB, 'SELECT * FROM tenants WHERE slug = ?', slug);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Toko tidak ditemukan.');
  if (tenant.status !== 'active') {
    throw new AppError(403, 'TENANT_UNAVAILABLE', 'Toko ini sedang tidak aktif. Hubungi pemilik aplikasi.');
  }
  c.set('tenant', tenant);
  c.set('tenantDb', c.env[tenant.db_slot]);
  await next();
};
