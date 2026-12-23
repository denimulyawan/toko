import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { PLATFORM_PERMISSIONS } from '../../shared/permissions';
import { PLATFORM_PERMISSION_MENUS, type PermissionMenu, type PermissionMenuAction } from '../../shared/permission-menus';
import { can } from '../types';
import { api, errorText } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle } from '../components';
import { usePlatformContext } from './Platform';

type PlatformProfile = { id: string; name: string; permissions: string[]; accountCount: number; createdAt: string; updatedAt: string };
type PlatformAccount = {
  id: string; name: string; email: string; isCreator: boolean; profileId: string | null;
  profileName: string | null; isActive: boolean; activated: boolean; createdAt: string;
};
const permissionLabel = (code: string) => PLATFORM_PERMISSIONS.find((permission) => permission.code === code)?.label ?? code;

export function PlatformProfilesPage() {
  const { session } = usePlatformContext();
  const canView = session.user.isCreator || can(session.user.permissions, 'platform.profiles.view');
  const canManage = session.user.isCreator || can(session.user.permissions, 'platform.profiles.manage');
  const [profiles, setProfiles] = useState<PlatformProfile[]>([]);
  const [form, setForm] = useState({ name: '', permissions: [] as string[] });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat profil platform.');
      const data = await api<{ profiles: PlatformProfile[] }>('/api/platform/profiles');
      setProfiles(data.profiles);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  function reset() { setForm({ name: '', permissions: [] }); setEditingId(null); }
  function toggleMenuAction(menu: PermissionMenu, action: PermissionMenuAction) {
    setForm((current) => {
      const allowed = new Set(current.permissions);
      const checked = action.codes.length > 0 && action.codes.every((code) => allowed.has(code));
      if (checked) {
        for (const code of action.codes) allowed.delete(code);
        if (action.key === 'read') {
          for (const other of menu.actions) if (other.key !== 'read') for (const code of other.codes) allowed.delete(code);
        }
      } else {
        for (const code of action.codes) allowed.add(code);
        if (action.key !== 'read') {
          for (const view of menu.actions.filter((item) => item.key === 'read')) for (const code of view.codes) allowed.add(code);
        }
      }
      return { ...current, permissions: [...allowed] };
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null); setMessage(null);
    try {
      if (form.permissions.length === 0) throw new Error('Pilih minimal satu izin platform.');
      const body = { name: form.name, permissions: form.permissions };
      if (editingId) {
        await api(`/api/platform/profiles/${editingId}`, { method: 'PATCH', body });
        setMessage('Profil platform berhasil diubah.');
      } else {
        await api('/api/platform/profiles', { method: 'POST', body });
        setMessage('Profil platform berhasil dibuat.');
      }
      reset(); await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function remove(profile: PlatformProfile) {
    if (!window.confirm(`Hapus profil platform "${profile.name}"?`)) return;
    setBusy(true); setError(null); setMessage(null);
    try { await api(`/api/platform/profiles/${profile.id}`, { method: 'DELETE' }); setMessage('Profil platform dihapus.'); await load(); }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  return (
    <>
      <PageTitle>Profil Platform</PageTitle>
      <p><Link to="/platform">← Daftar Tenant</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      {canManage && (
        <fieldset>
          <legend>{editingId ? 'Ubah Profil Platform' : 'Tambah Profil Platform'}</legend>
          <form onSubmit={submit}>
            <Field label="Nama profil platform"><input value={form.name} onChange={(e) => setForm((current) => ({ ...current, name: e.target.value }))} required minLength={2} maxLength={80} /></Field>
            <p className="muted">Setiap menu hanya punya empat centang: Create (buat), Read (lihat), Edit (ubah), Delete (hapus). Memilih selain Read otomatis mencentang Read. Akun non-pembuat hanya dapat memberikan izin yang ia punya sendiri.</p>
            {PLATFORM_PERMISSION_MENUS.map((menu) => (
              <fieldset key={menu.menu}>
                <legend>{menu.menu}</legend>
                <p className="muted">{menu.description}</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
                  {menu.actions.map((action) => (
                    <label key={action.key}>
                      <input
                        type="checkbox"
                        checked={action.codes.length > 0 && action.codes.every((code) => form.permissions.includes(code))}
                        disabled={action.codes.length === 0}
                        onChange={() => toggleMenuAction(menu, action)}
                      /> {action.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            <div className="form-actions">
              <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambah Profil'}</button>
              {editingId && <button type="button" onClick={reset}>Batal</button>}
            </div>
          </form>
        </fieldset>
      )}
      <table>
        <thead><tr><th>Nama</th><th>Izin</th><th>Dipakai akun</th><th>Aksi</th></tr></thead>
        <tbody>
          {profiles.map((profile) => (
            <tr key={profile.id}>
              <td>{profile.name}</td>
              <td>{profile.permissions.map((code) => <div key={code}>{permissionLabel(code)}</div>)}</td>
              <td>{profile.accountCount}</td>
              <td>
                {canManage && (
                  <>
                    <button type="button" onClick={() => { setEditingId(profile.id); setForm({ name: profile.name, permissions: [...profile.permissions] }); setError(null); setMessage(null); window.scrollTo(0, 0); }}>Ubah</button>{' '}
                    <button type="button" className="danger" disabled={busy} onClick={() => remove(profile)}>Hapus</button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {profiles.length === 0 && <p>Belum ada profil platform.</p>}
    </>
  );
}

export function PlatformAccountsPage() {
  const { session } = usePlatformContext();
  const canView = session.user.isCreator || can(session.user.permissions, 'platform.accounts.view');
  const canManage = session.user.isCreator || can(session.user.permissions, 'platform.accounts.manage');
  const canProfiles = session.user.isCreator || can(session.user.permissions, 'platform.profiles.view');
  const [accounts, setAccounts] = useState<PlatformAccount[]>([]);
  const [profiles, setProfiles] = useState<PlatformProfile[]>([]);
  const [form, setForm] = useState({ name: '', email: '', profileId: '' });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat akun platform.');
      const [accountData, profileData] = await Promise.all([
        api<{ accounts: PlatformAccount[] }>('/api/platform/accounts'),
        canProfiles ? api<{ profiles: PlatformProfile[] }>('/api/platform/profiles') : Promise.resolve({ profiles: [] as PlatformProfile[] }),
      ]);
      setAccounts(accountData.accounts);
      setProfiles(profileData.profiles);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  function reset() { setForm({ name: '', email: '', profileId: '' }); setEditingId(null); }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null); setMessage(null);
    try {
      if (!form.profileId) throw new Error('Pilih profil platform.');
      if (editingId) {
        await api(`/api/platform/accounts/${editingId}`, { method: 'PATCH', body: { name: form.name, profileId: form.profileId } });
        setMessage('Akun platform berhasil diubah.');
      } else {
        const result = await api<{ emailSent?: boolean }>('/api/platform/accounts', { method: 'POST', body: form });
        setMessage(result.emailSent ? 'Akun platform dibuat. Tautan aktivasi sudah masuk antrean email.' : 'Akun platform dibuat. Email aktivasi belum terkirim.');
      }
      reset(); await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function toggle(account: PlatformAccount) {
    setBusy(true); setError(null); setMessage(null);
    try { await api(`/api/platform/accounts/${account.id}`, { method: 'PATCH', body: { isActive: !account.isActive } }); setMessage(account.isActive ? 'Akun platform dinonaktifkan.' : 'Akun platform diaktifkan.'); await load(); }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function remove(account: PlatformAccount) {
    if (!window.confirm(`Hapus permanen akun platform "${account.email}"?`)) return;
    setBusy(true); setError(null); setMessage(null);
    try { await api(`/api/platform/accounts/${account.id}`, { method: 'DELETE' }); setMessage('Akun platform dihapus permanen.'); await load(); }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  return (
    <>
      <PageTitle>Akun Platform</PageTitle>
      <p><Link to="/platform">← Daftar Tenant</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      {canManage && (
        <fieldset>
          <legend>{editingId ? 'Ubah Akun Platform' : 'Tambah Akun Platform'}</legend>
          <form onSubmit={submit}>
            <Field label="Nama akun platform"><input value={form.name} onChange={(e) => setForm((current) => ({ ...current, name: e.target.value }))} required minLength={2} maxLength={100} /></Field>{' '}
            <Field label="Email akun platform"><input type="email" value={form.email} onChange={(e) => setForm((current) => ({ ...current, email: e.target.value }))} required disabled={Boolean(editingId)} /></Field>{' '}
            <Field label="Profil platform">
              <select value={form.profileId} onChange={(e) => setForm((current) => ({ ...current, profileId: e.target.value }))} required>
                <option value="">Pilih profil</option>
                {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
              </select>
            </Field>{' '}
            <div className="form-actions">
              <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambah Akun Platform'}</button>
              {editingId && <button type="button" onClick={reset}>Batal</button>}
            </div>
          </form>
          {editingId && <p className="muted">Email tidak dapat diubah. Kosongkan perubahan dengan Batal.</p>}
        </fieldset>
      )}
      <table>
        <thead><tr><th>Nama</th><th>Email</th><th>Profil</th><th>Status</th><th>Aksi</th></tr></thead>
        <tbody>
          {accounts.map((account) => (
            <tr key={account.id}>
              <td>{account.name}{account.id === session.user.id ? ' (Anda)' : ''}{account.isCreator ? ' (Pembuat permanen)' : ''}</td>
              <td>{account.email}</td><td>{account.profileName ?? '-'}</td>
              <td>{account.isActive ? (account.activated ? 'Aktif' : 'Menunggu aktivasi') : 'Nonaktif'}</td>
              <td>
                {canManage && !account.isCreator && account.id !== session.user.id && (
                  <>
                    <button type="button" onClick={() => { setEditingId(account.id); setForm({ name: account.name, email: account.email, profileId: account.profileId ?? '' }); setError(null); setMessage(null); window.scrollTo(0, 0); }}>Ubah</button>{' '}
                    <button type="button" disabled={busy} onClick={() => toggle(account)}>{account.isActive ? 'Nonaktifkan' : 'Aktifkan'}</button>{' '}
                    <button type="button" className="danger" disabled={busy} onClick={() => remove(account)}>Hapus</button>
                  </>
                )}
                {account.isCreator && <span className="muted">Akun pembuat tidak dapat diubah</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
