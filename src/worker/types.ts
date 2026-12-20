import type { TenantRole } from '../shared/domain';

export const TENANT_SLOTS = [
  'TENANT_01',
  'TENANT_02',
  'TENANT_03',
  'TENANT_04',
  'TENANT_05',
  'TENANT_06',
  'TENANT_07',
  'TENANT_08',
  'TENANT_09',
] as const;

export type TenantSlot = (typeof TENANT_SLOTS)[number];

export interface Env {
  PLATFORM_DB: D1Database;
  TENANT_01: D1Database;
  TENANT_02: D1Database;
  TENANT_03: D1Database;
  TENANT_04: D1Database;
  TENANT_05: D1Database;
  TENANT_06: D1Database;
  TENANT_07: D1Database;
  TENANT_08: D1Database;
  TENANT_09: D1Database;
  BOOTSTRAP_TOKEN?: string;
  ASSETS?: Fetcher;
}

export interface PlatformUserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
}

export interface PublicPlatformUser {
  id: string;
  email: string;
  name: string;
}

export interface TenantRow {
  id: string;
  slug: string;
  name: string;
  status: 'provisioning' | 'active' | 'suspended';
  db_slot: TenantSlot;
  owner_email: string;
  owner_name: string;
  created_at: string;
  updated_at: string;
}

export interface TenantUserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: TenantRole;
  is_active: number;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface TenantUser {
  id: string;
  email: string;
  name: string;
  role: TenantRole;
  branchIds: string[];
}

export type AppEnv = {
  Bindings: Env;
  Variables: {
    platformUser: PublicPlatformUser;
    tenant: TenantRow;
    tenantDb: D1Database;
    tenantUser: TenantUser;
  };
};
