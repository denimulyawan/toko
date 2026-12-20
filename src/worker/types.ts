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
  APP_BASE_URL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  EMAIL_PROVIDER?: string;
  EMAIL_FROM?: string;
  RESEND_API_KEY?: string;
}

export interface PlatformProfileRow {
  id: string;
  name: string;
  permissions_json: string;
  created_at: string;
  updated_at: string;
}

export interface PlatformUserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string | null;
  is_creator: number;
  profile_id: string | null;
  is_active: number;
  activated_at: string | null;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface TenantRow {
  id: string;
  slug: string;
  name: string;
  status: 'active' | 'suspended';
  db_slot: TenantSlot;
  created_at: string;
  updated_at: string;
}

export interface PlatformAccess {
  user: PlatformUserRow;
  isCreator: boolean;
  permissions: Set<string>;
}

export interface StoreRow {
  id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface TenantProfileRow {
  id: string;
  name: string;
  permissions_json: string;
  all_stores: number;
  created_at: string;
  updated_at: string;
}

export interface TenantUserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string | null;
  profile_id: string;
  is_active: number;
  activated_at: string | null;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface TenantAccess {
  tenant: TenantRow;
  db: D1Database;
  user: TenantUserRow;
  profile: TenantProfileRow;
  permissions: Set<string>;
  storeIds: 'all' | Set<string>;
  platformMode?: boolean;
}

export type AppEnv = {
  Bindings: Env;
  Variables: {
    platformAccess: PlatformAccess;
    tenantAccess: TenantAccess;
  };
};
