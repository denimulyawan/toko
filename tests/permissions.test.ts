import { describe, expect, it } from 'vitest';
import {
  PLATFORM_PERMISSION_CODES,
  TENANT_PERMISSION_CODES,
  dominatesAccess,
  isPermissionSubset,
  isPlatformPermission,
  isStoreScopeSubset,
  isTenantPermission,
  unknownPermissions,
} from '../src/shared/permissions';
import { PERMISSION_MENU_CODES, PLATFORM_PERMISSION_MENU_CODES, PLATFORM_PERMISSION_MENUS, TENANT_PERMISSION_MENUS } from '../src/shared/permission-menus';

describe('katalog izin final', () => {
  it('tidak ada kode ganda di masing-masing area', () => {
    expect(new Set(PLATFORM_PERMISSION_CODES).size).toBe(PLATFORM_PERMISSION_CODES.length);
    expect(new Set(TENANT_PERMISSION_CODES).size).toBe(TENANT_PERMISSION_CODES.length);
  });

  it('izin platform tidak dianggap izin tenant dan sebaliknya', () => {
    expect(isPlatformPermission('platform.tenants.view')).toBe(true);
    expect(isTenantPermission('platform.tenants.view')).toBe(false);
    expect(isTenantPermission('store.sales.create')).toBe(true);
    expect(isPlatformPermission('store.sales.create')).toBe(false);
  });

  it('melaporkan kode izin yang tidak dikenal', () => {
    expect(unknownPermissions(['store.sales.create', 'store.sales.hack'], 'tenant')).toEqual(['store.sales.hack']);
    expect(unknownPermissions(['platform.tenants.view'], 'platform')).toEqual([]);
  });

  it('termasuk izin baru: kunci periode, penagihan, dan verifikasi toko', () => {
    expect(TENANT_PERMISSION_CODES).toContain('tenant.periods.manage');
    expect(TENANT_PERMISSION_CODES).toContain('store.receivables.collect');
    expect(TENANT_PERMISSION_CODES).toContain('store.stock.allow_negative');
  });

  it('menu izin tenant hanya memakai izin yang dikenal dan punya empat aksi Create, Read, Edit, Delete', () => {
    expect(PERMISSION_MENU_CODES.every((code) => TENANT_PERMISSION_CODES.includes(code))).toBe(true);
    expect(TENANT_PERMISSION_MENUS.some((menu) => menu.menu === 'Kunci Periode')).toBe(true);
    expect(TENANT_PERMISSION_MENUS.every((menu) => menu.actions.map((action) => action.key).join(',') === 'create,read,edit,delete')).toBe(true);
  });

  it('menu izin platform hanya memuat menu yang benar-benar ada dengan empat aksi Create, Read, Edit, Delete', () => {
    expect(PLATFORM_PERMISSION_MENUS.map((menu) => menu.menu)).toEqual(['Daftar Tenant', 'Profil Platform', 'Akun Platform']);
    expect(PLATFORM_PERMISSION_MENU_CODES.every((code) => PLATFORM_PERMISSION_CODES.includes(code))).toBe(true);
    expect(PLATFORM_PERMISSION_MENUS.every((menu) => menu.actions.map((action) => action.key).join(',') === 'create,read,edit,delete')).toBe(true);
  });
});

describe('aturan pemberian izin setara atau lebih rendah', () => {
  it('izin setara boleh diberikan', () => {
    expect(isPermissionSubset(['a', 'b'], ['a', 'b'])).toBe(true);
  });

  it('izin lebih tinggi dari pemberi ditolak', () => {
    expect(isPermissionSubset(['a', 'b'], ['a'])).toBe(false);
    expect(isPermissionSubset(['a', 'b'], [])).toBe(false);
  });

  it('pemberi dengan semua toko boleh memberikan semua toko', () => {
    expect(isStoreScopeSubset('all', 'all')).toBe(true);
    expect(isStoreScopeSubset(['t1', 't2'], 'all')).toBe(true);
  });

  it('pemberi dengan toko terbatas tidak bisa memberikan toko di luar miliknya', () => {
    const own = new Set(['t1']);
    expect(isStoreScopeSubset(['t1'], own)).toBe(true);
    expect(isStoreScopeSubset(['t1', 't2'], own)).toBe(false);
    expect(isStoreScopeSubset('all', own)).toBe(false);
  });

  it('target setara atau lebih rendah dapat dikelola', () => {
    const all = 'all' as const;
    expect(dominatesAccess({ permissions: ['a', 'b'], storeIds: all }, { permissions: ['a'], storeIds: all })).toBe(true);
    expect(dominatesAccess({ permissions: ['a', 'b'], storeIds: all }, { permissions: ['a', 'b'], storeIds: all })).toBe(true);
  });

  it('target dengan izin atau toko lebih tinggi tidak dapat dikelola', () => {
    expect(dominatesAccess({ permissions: ['a'], storeIds: 'all' }, { permissions: ['a', 'b'], storeIds: 'all' })).toBe(false);
    expect(dominatesAccess({ permissions: ['a', 'b'], storeIds: new Set(['t1']) }, { permissions: ['a'], storeIds: new Set(['t1', 't2']) })).toBe(false);
    expect(dominatesAccess({ permissions: ['a'], storeIds: new Set(['t1']) }, { permissions: ['a'], storeIds: 'all' })).toBe(false);
    expect(dominatesAccess({ permissions: ['a'], storeIds: new Set(['t1', 't2']) }, { permissions: ['a'], storeIds: new Set(['t1']) })).toBe(true);
  });
});
