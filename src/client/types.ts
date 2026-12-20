export type SessionPlatform = {
  area: 'platform';
  user: {
    id: string;
    email: string;
    name: string;
    isCreator: boolean;
    permissions: string[];
  };
};

export type SessionStore = {
  id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  isActive: boolean;
};

export type SessionTenant = {
  area: 'tenant';
  platformMode?: boolean;
  tenant: { id: string; slug: string; name: string };
  user: {
    id: string;
    email: string;
    name: string;
    profileId: string;
    profileName: string;
    permissions: string[];
    storeIds: 'all' | string[];
  };
  stores: SessionStore[];
};

export type Session = SessionPlatform | SessionTenant;

export type PlatformTenant = {
  id: string;
  slug: string;
  name: string;
  status: 'active' | 'suspended';
  dbSlot: string;
  createdAt: string;
  updatedAt: string;
  accountCount?: number;
};

export type TenantProfile = {
  id: string;
  name: string;
  permissions: string[];
  allStores: boolean;
  storeIds: string[];
  accountCount?: number;
  createdAt: string;
  updatedAt: string;
};

export type TenantAccount = {
  id: string;
  email: string;
  name: string;
  profileId: string;
  profileName: string;
  isActive: boolean;
  activated: boolean;
  createdAt: string;
};

export function can(permissions: readonly string[] | undefined, code: string): boolean {
  return Boolean(permissions?.includes(code));
}
