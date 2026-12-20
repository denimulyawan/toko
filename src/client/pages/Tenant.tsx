import { useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import type { Session, SessionStore, SessionTenant, TenantAccount, TenantProfile } from '../types';
import { can } from '../types';
import { TENANT_PERMISSION_MENUS, type PermissionMenu, type PermissionMenuAction } from '../../shared/permission-menus';
import { api, errorText, isUnauthorized, setApiTenantContext } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle } from '../components';

type TenantContext = {
  session: SessionTenant;
  reloadSession: () => Promise<void>;
  basePath: string;
  platformMode: boolean;
};
export function useTenantCtx() { return useOutletContext<TenantContext>(); }

export function TenantLayout({ mode = 'tenant' }: { mode?: 'tenant' | 'platform' }) {
  const navigate = useNavigate();
  const { tenantId } = useParams();
  const platformMode = mode === 'platform';
  const basePath = platformMode ? `/platform/tenants/${tenantId}/workspace` : '/app';
  const [session, setSession] = useState<SessionTenant | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reloadSession() {
    try {
      if (platformMode) {
        if (!tenantId) throw new Error('Tenant tidak ditemukan.');
        setApiTenantContext(tenantId);
        const data = await api<SessionTenant>(`/api/platform/tenants/${tenantId}/context`);
        setSession(data);
        setError(null);
        return;
      }
      setApiTenantContext(null);
      const data = await api<Session>('/api/auth/me');
      if (data.area !== 'tenant') {
        navigate(data.area === 'platform' ? '/platform' : '/', { replace: true });
        return;
      }
      setSession(data);
      setError(null);
    } catch (err) {
      if (isUnauthorized(err)) navigate(platformMode ? `/platform/tenants/${tenantId ?? ''}` : '/', { replace: true });
      else setError(errorText(err));
    }
  }

  useEffect(() => {
    setApiTenantContext(platformMode ? tenantId ?? null : null);
    void reloadSession();
    return () => setApiTenantContext(null);
  }, [mode, tenantId]);

  async function logout() {
    if (platformMode) {
      setApiTenantContext(null);
      navigate(`/platform/tenants/${tenantId}`);
      return;
    }
    try { await api('/api/auth/logout', { method: 'POST' }); } finally { navigate('/'); }
  }

  if (error) return <main><ErrorBox>{error}</ErrorBox></main>;
  if (!session) return <main><Loading /></main>;
  const p = session.user.permissions;
  const canStores = can(p, 'tenant.stores.view') || can(p, 'tenant.stores.create') || can(p, 'tenant.stores.manage');
  const canCatalog = can(p, 'tenant.catalog.view');
  const canCustomers = can(p, 'tenant.customers.view');
  const canSuppliers = can(p, 'tenant.suppliers.view');
  const canAccounts = can(p, 'tenant.accounts.view');
  const canProfiles = can(p, 'tenant.profiles.view');
  const canPeriods = can(p, 'tenant.periods.manage');
  return (
    <main>
      {platformMode && <div className="info">Mode Platform — Anda mengakses data tenant ini sebagai {session.user.profileName}. Tindakan yang mengubah data tercatat.</div>}
      <p>
        <strong>{session.tenant.name}</strong> — {session.user.name} ({session.user.profileName}){' '}
        <button type="button" onClick={logout}>{platformMode ? 'Kembali ke Area Platform' : 'Keluar'}</button>
      </p>
      <nav>
        <NavLink to={basePath} end>Manajemen</NavLink>
        {canStores && <NavLink to={`${basePath}/stores`}>Toko</NavLink>}
        {canCatalog && <NavLink to={`${basePath}/products`}>Katalog</NavLink>}
        {canCustomers && <NavLink to={`${basePath}/customers`}>Pelanggan</NavLink>}
        {canSuppliers && <NavLink to={`${basePath}/suppliers`}>Pemasok</NavLink>}
        {canProfiles && <NavLink to={`${basePath}/profiles`}>Profil Izin</NavLink>}
        {canAccounts && <NavLink to={`${basePath}/accounts`}>Akun</NavLink>}
        {canPeriods && <NavLink to={`${basePath}/periods`}>Kunci Periode</NavLink>}
      </nav>
      <Outlet context={{ session, reloadSession, basePath, platformMode } satisfies TenantContext} />
    </main>
  );
}

export function TenantHomePage() {
  const { session, basePath, platformMode } = useTenantCtx();
  const p = session.user.permissions;
  const activeStores = session.stores.filter((s) => s.isActive);
  return (
    <>
      <PageTitle>Ruang Manajemen Tenant</PageTitle>
      {platformMode && <div className="info">Anda membuka tenant ini dari akun platform. Perubahan data mengikuti izin platform Anda dan tercatat di audit.</div>}
      <p>
        Selamat datang, {session.user.name}. Profil Anda: <strong>{session.user.profileName}</strong>.
        {session.user.storeIds !== 'all' && ' Akses toko Anda dibatasi oleh profil.'}
      </p>
      <h2>Pilih Toko</h2>
      {session.stores.length === 0 ? (
        <p>
          Belum ada toko yang dapat Anda masuki.
          {can(p, 'tenant.stores.create') ? ' Buat toko pertama di menu Toko.' : ' Hubungi akun yang berizin membuat toko.'}
        </p>
      ) : (
        <table>
          <thead>
            <tr><th>Kode</th><th>Nama toko</th><th>Alamat</th><th>Status</th><th>Aksi</th></tr>
          </thead>
          <tbody>
            {session.stores.map((store) => (
              <tr key={store.id}>
                <td>{store.code}</td>
                <td>{store.name}</td>
                <td>{store.address ?? '-'}</td>
                <td>{store.isActive ? 'Aktif' : 'Nonaktif'}</td>
                <td>
                  {store.isActive
                    ? <Link to={`${basePath}/stores/${store.id}`}>Masuk Toko</Link>
                    : <span className="muted">Toko nonaktif</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>Menu Manajemen</h2>
      <ul>
        {can(p, 'tenant.stores.view') || can(p, 'tenant.stores.create') ? <li><Link to={`${basePath}/stores`}>Kelola Toko</Link></li> : null}
        {can(p, 'tenant.catalog.view') ? <li><Link to={`${basePath}/products`}>Katalog Barang</Link></li> : null}
        {can(p, 'tenant.customers.view') ? <li><Link to={`${basePath}/customers`}>Pelanggan</Link></li> : null}
        {can(p, 'tenant.suppliers.view') ? <li><Link to={`${basePath}/suppliers`}>Pemasok</Link></li> : null}
        {can(p, 'tenant.profiles.view') ? <li><Link to={`${basePath}/profiles`}>Profil Hak Akses</Link></li> : null}
        {can(p, 'tenant.accounts.view') ? <li><Link to={`${basePath}/accounts`}>Akun Tenant</Link></li> : null}
        {can(p, 'tenant.periods.manage') ? <li><Link to={`${basePath}/periods`}>Kunci Periode</Link></li> : null}
      </ul>
      <p className="muted">
        Gunakan menu di atas untuk mengelola toko, katalog, pelanggan, pemasok, profil izin, dan akun. Modul stok, kasir, pembelian, dan laporan toko akan tersedia di Ruang Toko.
        {activeStores.length === 0 && session.stores.length > 0 ? ' Belum ada toko aktif.' : ''}
      </p>
    </>
  );
}

// ---------------------------------------------------------------- Stores

type StoreForm = { code: string; name: string; address: string; phone: string };
const emptyStoreForm: StoreForm = { code: '', name: '', address: '', phone: '' };

export function StoresPage() {
  const { session, reloadSession, basePath } = useTenantCtx();
  const p = session.user.permissions;
  const [stores, setStores] = useState<SessionStore[]>([]);
  const [form, setForm] = useState<StoreForm>(emptyStoreForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const canCreate = can(p, 'tenant.stores.create');
  const canManage = can(p, 'tenant.stores.manage');
  const canArchive = can(p, 'tenant.stores.archive');
  const canDelete = can(p, 'tenant.stores.delete');

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ stores: SessionStore[] }>('/api/tenant/stores');
      setStores(data.stores);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  function reset() { setForm(emptyStoreForm); setEditingId(null); }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null); setMessage(null);
    try {
      const body = { code: form.code, name: form.name, address: form.address.trim() || null, phone: form.phone.trim() || null };
      if (editingId) {
        await api(`/api/tenant/stores/${editingId}`, { method: 'PATCH', body });
        setMessage('Toko berhasil diubah.');
      } else {
        await api('/api/tenant/stores', { method: 'POST', body });
        setMessage('Toko berhasil ditambahkan.');
      }
      reset();
      await load();
      await reloadSession();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function toggleActive(store: SessionStore) {
    if (store.isActive && !canArchive) { setError('Anda tidak memiliki izin mengarsipkan toko.'); return; }
    if (!store.isActive && !canManage) { setError('Anda tidak memiliki izin mengubah toko.'); return; }
    setBusy(true); setError(null); setMessage(null);
    try {
      await api(`/api/tenant/stores/${store.id}`, { method: 'PATCH', body: { isActive: !store.isActive } });
      setMessage(store.isActive ? 'Toko dinonaktifkan.' : 'Toko diaktifkan.');
      await load();
      await reloadSession();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function removeStore(store: SessionStore) {
    if (!window.confirm(`Hapus permanen toko "${store.name}"? Tidak ada masa pemulihan.`)) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await api(`/api/tenant/stores/${store.id}`, { method: 'DELETE' });
      setMessage('Toko dihapus permanen.');
      await load();
      await reloadSession();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  return (
    <>
      <PageTitle>Kelola Toko</PageTitle>
      <p><Link to={basePath}>← Ruang Manajemen Tenant</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      {(canCreate || editingId) && (
        <fieldset>
          <legend>{editingId ? 'Ubah Toko' : 'Tambah Toko'}</legend>
          <form onSubmit={submit}>
            <Field label="Kode toko"><input value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} required minLength={2} maxLength={16} /></Field>
            <Field label="Nama toko"><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required minLength={2} /></Field>
            <Field label="Alamat"><input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} /></Field>
            <Field label="Telepon"><input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} /></Field>
            <br />
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambah Toko'}</button>{' '}
            {editingId && <button type="button" onClick={reset}>Batal</button>}
          </form>
        </fieldset>
      )}
      <table>
        <thead><tr><th>Kode</th><th>Nama</th><th>Alamat</th><th>Telepon</th><th>Status</th><th>Aksi</th></tr></thead>
        <tbody>
          {stores.map((store) => (
            <tr key={store.id}>
              <td>{store.code}</td><td>{store.name}</td><td>{store.address ?? '-'}</td><td>{store.phone ?? '-'}</td>
              <td>{store.isActive ? 'Aktif' : 'Nonaktif'}</td>
              <td>
                {store.isActive && <Link className="button-link" to={`${basePath}/stores/${store.id}`}>Masuk Toko</Link>}{' '}
                {canManage && (
                  <button type="button" disabled={busy} onClick={() => { setEditingId(store.id); setForm({ code: store.code, name: store.name, address: store.address ?? '', phone: store.phone ?? '' }); }}>Ubah</button>
                )}{' '}
                {(store.isActive ? canArchive : canManage) && (
                  <button type="button" disabled={busy} onClick={() => toggleActive(store)}>{store.isActive ? 'Nonaktifkan' : 'Aktifkan'}</button>
                )}{' '}
                {canDelete && <button type="button" className="danger" disabled={busy} onClick={() => removeStore(store)}>Hapus</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {stores.length === 0 && <p>Belum ada toko.</p>}
    </>
  );
}

// ---------------------------------------------------------------- Profiles

type ProfileForm = { name: string; permissionCodes: string[]; allStores: boolean; storeIds: string[] };
const emptyProfileForm: ProfileForm = { name: '', permissionCodes: [], allStores: true, storeIds: [] };

export function ProfilesPage() {
  const { session, basePath } = useTenantCtx();
  const p = session.user.permissions;
  const [profiles, setProfiles] = useState<TenantProfile[]>([]);
  const [form, setForm] = useState<ProfileForm>(emptyProfileForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const canManage = can(p, 'tenant.profiles.manage');
  const canView = can(p, 'tenant.profiles.view');

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat profil hak akses.');
      const data = await api<{ profiles: TenantProfile[] }>('/api/tenant/profiles');
      setProfiles(data.profiles);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  function reset() { setForm(emptyProfileForm); setEditingId(null); }
  function toggleMenuAction(menu: PermissionMenu, action: PermissionMenuAction) {
    setForm((f) => {
      const allowed = new Set(f.permissionCodes);
      const checked = action.codes.every((code) => allowed.has(code));
      if (checked) {
        for (const code of action.codes) allowed.delete(code);
        if (action.key === 'read') {
          // Tanpa izin lihat, aksi lain di menu yang sama tidak berguna.
          for (const other of menu.actions) if (other.key !== 'read') for (const code of other.codes) allowed.delete(code);
        }
      } else {
        for (const code of action.codes) allowed.add(code);
        if (action.key !== 'read') {
          for (const view of menu.actions.filter((item) => item.key === 'read')) for (const code of view.codes) allowed.add(code);
        }
      }
      return { ...f, permissionCodes: [...allowed] };
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null); setMessage(null);
    try {
      const body = { name: form.name, permissionCodes: form.permissionCodes, allStores: form.allStores, storeIds: form.allStores ? [] : form.storeIds };
      if (editingId) {
        await api(`/api/tenant/profiles/${editingId}`, { method: 'PATCH', body });
        setMessage('Profil berhasil diubah.');
      } else {
        await api('/api/tenant/profiles', { method: 'POST', body });
        setMessage('Profil berhasil dibuat.');
      }
      reset();
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function removeProfile(profile: TenantProfile) {
    if (!window.confirm(`Hapus permanen profil "${profile.name}"?`)) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await api(`/api/tenant/profiles/${profile.id}`, { method: 'DELETE' });
      setMessage('Profil dihapus.'); await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  return (
    <>
      <PageTitle>Profil Hak Akses</PageTitle>
      <p><Link to={basePath}>← Ruang Manajemen Tenant</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      {canManage && (
        <fieldset>
          <legend>{editingId ? 'Ubah Profil' : 'Buat Profil'}</legend>
          <form onSubmit={submit}>
            <Field label="Nama profil"><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required minLength={2} maxLength={80} /></Field>
            <label><input type="checkbox" checked={form.allStores} onChange={(e) => setForm((f) => ({ ...f, allStores: e.target.checked }))} /> Semua toko</label>
            {!form.allStores && (
              <div>
                <p className="muted">Pilih toko yang boleh diakses profil ini:</p>
                {session.stores.map((store) => (
                  <label key={store.id}>
                    <input type="checkbox" checked={form.storeIds.includes(store.id)} onChange={(e) => setForm((f) => ({ ...f, storeIds: e.target.checked ? [...f.storeIds, store.id] : f.storeIds.filter((id) => id !== store.id) }))} /> {store.name}
                  </label>
                ))}
              </div>
            )}
            <h3>Izin per Menu</h3>
            <p className="muted">Setiap menu hanya punya empat centang: Create (buat), Read (lihat), Edit (ubah), Delete (hapus). Centang yang diinginkan; memilih selain Read otomatis mencentang Read. Sebagian menu memakai satu izin kelola bersama sehingga beberapa centang dapat bergerak bersama. Tidak ada jabatan tetap.</p>
            {TENANT_PERMISSION_MENUS.map((menu) => (
              <fieldset key={menu.menu}>
                <legend>{menu.menu}</legend>
                <p className="muted">{menu.description}</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
                  {menu.actions.map((action) => (
                    <label key={action.key}>
                      <input
                        type="checkbox"
                        checked={action.codes.length > 0 && action.codes.every((code) => form.permissionCodes.includes(code))}
                        disabled={action.codes.length === 0}
                        onChange={() => toggleMenuAction(menu, action)}
                      /> {action.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Buat Profil'}</button>{' '}
            {editingId && <button type="button" onClick={reset}>Batal</button>}
          </form>
        </fieldset>
      )}
      <table>
        <thead><tr><th>Nama</th><th>Jumlah izin</th><th>Akses toko</th><th>Dipakai akun</th><th>Aksi</th></tr></thead>
        <tbody>
          {profiles.map((profile) => (
            <tr key={profile.id}>
              <td>{profile.name}{profile.id === session.user.profileId ? ' (profil Anda)' : ''}</td>
              <td>{profile.permissions.length}</td>
              <td>{profile.allStores ? 'Semua toko' : profile.storeIds.map((id) => session.stores.find((s) => s.id === id)?.name ?? id).join(', ') || '-'}</td>
              <td>{profile.accountCount ?? '-'}</td>
              <td>
                {canManage && profile.id !== session.user.profileId && (
                  <>
                    <button type="button" onClick={() => { reset(); setEditingId(profile.id); setForm({ name: profile.name, permissionCodes: [...profile.permissions], allStores: profile.allStores, storeIds: [...profile.storeIds] }); window.scrollTo(0, 0); }}>Ubah</button>{' '}
                    <button type="button" className="danger" disabled={busy} onClick={() => removeProfile(profile)}>Hapus</button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">Profil yang sedang dipakai akun tidak dapat dihapus. Profil hak akses Anda sendiri tidak dapat diubah dari akun Anda.</p>
    </>
  );
}

// ---------------------------------------------------------------- Accounts

export function AccountsPage() {
  const { session, basePath } = useTenantCtx();
  const p = session.user.permissions;
  const [accounts, setAccounts] = useState<TenantAccount[]>([]);
  const [profiles, setProfiles] = useState<TenantProfile[]>([]);
  const [profileChoices, setProfileChoices] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ name: '', email: '', profileId: '' });
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const canView = can(p, 'tenant.accounts.view');
  const canCreate = can(p, 'tenant.accounts.create');
  const canUpdate = can(p, 'tenant.accounts.update');
  const canDelete = can(p, 'tenant.accounts.delete');
  const canProfiles = can(p, 'tenant.profiles.view');

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat daftar akun.');
      const accountData = await api<{ accounts: TenantAccount[] }>('/api/tenant/accounts');
      setAccounts(accountData.accounts);
      if (canProfiles) {
        const profileData = await api<{ profiles: TenantProfile[] }>('/api/tenant/profiles');
        setProfiles(profileData.profiles);
        const choices: Record<string, string> = {};
        for (const account of accountData.accounts) choices[account.id] = account.profileId;
        setProfileChoices(choices);
      }
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function createAccount(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null); setMessage(null);
    try {
      const data = await api<{ account: TenantAccount; emailSent: boolean }>('/api/tenant/accounts', { method: 'POST', body: form });
      setMessage(
        `Akun ${data.account.email} dibuat.${data.emailSent ? ' Email aktivasi sudah masuk antrean pengiriman.' : ' Email aktivasi gagal dikirim.'}`,
      );
      setForm({ name: '', email: '', profileId: form.profileId });
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function patchAccount(id: string, body: Record<string, unknown>, successMessage: string) {
    setBusy(true); setError(null); setMessage(null);
    try {
      await api(`/api/tenant/accounts/${id}`, { method: 'PATCH', body });
      setMessage(successMessage); await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function removeAccount(account: TenantAccount) {
    if (!window.confirm(`Hapus permanen akun ${account.email}? Tidak ada masa pemulihan.`)) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await api(`/api/tenant/accounts/${account.id}`, { method: 'DELETE' });
      setMessage('Akun dihapus permanen.'); await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  return (
    <>
      <PageTitle>Akun Tenant</PageTitle>
      <p><Link to={basePath}>← Ruang Manajemen Tenant</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      {canCreate && (
        <fieldset>
          <legend>Buat Akun Baru</legend>
          {!canProfiles ? (
            <p className="muted">Anda juga memerlukan izin melihat profil izin untuk memilih profil akun baru.</p>
          ) : (
            <form onSubmit={createAccount}>
              <Field label="Nama"><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required minLength={2} /></Field>
              <Field label="Email"><input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} required /></Field>
              <Field label="Profil hak akses">
                <select value={form.profileId} onChange={(e) => setForm((f) => ({ ...f, profileId: e.target.value }))} required>
                  <option value="">Pilih profil</option>
                  {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
                </select>
              </Field>
              <br />
              <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Buat Akun'}</button>
            </form>
          )}
        </fieldset>
      )}
      <table>
        <thead><tr><th>Nama</th><th>Email</th><th>Profil</th><th>Status</th><th>Aksi</th></tr></thead>
        <tbody>
          {accounts.map((account) => {
            const isSelf = account.id === session.user.id;
            return (
              <tr key={account.id}>
                <td>{account.name}{isSelf ? ' (Anda)' : ''}</td>
                <td>{account.email}</td>
                <td>
                  {canUpdate && canProfiles && !isSelf ? (
                    <select value={profileChoices[account.id] ?? account.profileId} onChange={(e) => setProfileChoices((c) => ({ ...c, [account.id]: e.target.value }))}>
                      {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
                    </select>
                  ) : account.profileName}
                </td>
                <td>{!account.activated ? 'Menunggu aktivasi' : account.isActive ? 'Aktif' : 'Nonaktif'}</td>
                <td>
                  {!isSelf && canUpdate && (
                    <>
                      {canProfiles && (profileChoices[account.id] ?? account.profileId) !== account.profileId && (
                        <button type="button" disabled={busy} onClick={() => patchAccount(account.id, { profileId: profileChoices[account.id] }, 'Profil akun diubah.')}>Simpan Profil</button>
                      )}{' '}
                      <button type="button" disabled={busy} onClick={() => patchAccount(account.id, { isActive: !account.isActive }, account.isActive ? 'Akun dinonaktifkan.' : 'Akun diaktifkan.')}>{account.isActive ? 'Nonaktifkan' : 'Aktifkan'}</button>
                    </>
                  )}{' '}
                  {!isSelf && canDelete && (
                    <button type="button" className="danger" disabled={busy} onClick={() => removeAccount(account)}>Hapus</button>
                  )}
                  {isSelf && <span className="muted">—</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted">Akun tidak dapat menghapus atau mengubah dirinya sendiri lewat halaman ini. Profile Anda sendiri tidak dapat diubah dari sini.</p>
    </>
  );
}
