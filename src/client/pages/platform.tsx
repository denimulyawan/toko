import { useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import type { PlatformTenant, SessionPlatform } from '../types';
import { can } from '../types';
import { api, errorText, isUnauthorized } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle, statusLabel } from '../components';

type PlatformContext = { session: SessionPlatform };
function usePlatformContext() {
  return useOutletContext<PlatformContext>();
}

export function PlatformLayout() {
  const navigate = useNavigate();
  const [session, setSession] = useState<SessionPlatform | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api<SessionPlatform>('/api/auth/me')
      .then((data) => {
        if (!active) return;
        if (data.area !== 'platform') {
          navigate('/app', { replace: true });
          return;
        }
        setSession(data);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (isUnauthorized(err)) navigate('/', { replace: true });
        else setError(errorText(err));
      });
    return () => { active = false; };
  }, [navigate]);

  async function logout() {
    try { await api('/api/auth/logout', { method: 'POST' }); } finally { navigate('/'); }
  }

  if (error) return <main><ErrorBox>{error}</ErrorBox></main>;
  if (!session) return <main><Loading /></main>;
  return (
    <main>
      <p>
        <strong>Area Platform</strong> — {session.user.name} ({session.user.email})
        {session.user.isCreator ? ' · Akun pembuat permanen' : ''}{' '}
        <button type="button" onClick={logout}>Keluar</button>
      </p>
      <nav>
        <NavLink to="/platform" end>Daftar Tenant</NavLink>
      </nav>
      <Outlet context={{ session } satisfies PlatformContext} />
    </main>
  );
}

export function PlatformHomePage() {
  const { session } = usePlatformContext();
  const canView = session.user.isCreator || can(session.user.permissions, 'platform.tenants.view');
  const canCreate = session.user.isCreator || can(session.user.permissions, 'platform.tenants.create');
  const [tenants, setTenants] = useState<PlatformTenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', slug: '', ownerName: '', ownerEmail: '' });

  async function load() {
    setLoading(true);
    setError(null);
    try {
      if (canView) {
        const data = await api<{ tenants: PlatformTenant[] }>('/api/platform/tenants');
        setTenants(data.tenants);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  async function createTenant(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const data = await api<{ tenant: PlatformTenant; ownerEmail: string; emailSent: boolean }>('/api/platform/tenants', {
        method: 'POST',
        body: { name: form.name, slug: form.slug.trim() || undefined, ownerName: form.ownerName, ownerEmail: form.ownerEmail },
      });
      setMessage(
        `Tenant "${data.tenant.name}" dibuat.${data.emailSent ? ' Email aktivasi untuk akun pertama sudah masuk antrean pengiriman.' : ' Email aktivasi gagal dikirim; periksa konfigurasi email.'}`,
      );
      setForm({ name: '', slug: '', ownerName: '', ownerEmail: '' });
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (!canView) {
    return (
      <>
        <PageTitle>Area Platform</PageTitle>
        <p>Akun platform ini tidak memiliki izin melihat daftar tenant.</p>
      </>
    );
  }

  return (
    <>
      <PageTitle>Daftar Tenant</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      {canCreate && (
        <fieldset>
          <legend>Buat Tenant Baru</legend>
          <form onSubmit={createTenant}>
            <Field label="Nama usaha/toko">
              <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required minLength={2} />
            </Field>
            <Field label="Kode internal (opsional)">
              <input value={form.slug} onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value.toLowerCase() }))} placeholder="otomatis bila kosong" />
            </Field>
            <Field label="Nama akun pertama">
              <input value={form.ownerName} onChange={(e) => setForm((f) => ({ ...f, ownerName: e.target.value }))} required minLength={2} />
            </Field>
            <Field label="Email akun pertama">
              <input type="email" value={form.ownerEmail} onChange={(e) => setForm((f) => ({ ...f, ownerEmail: e.target.value }))} required />
            </Field>
            <br />
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Buat Tenant'}</button>
          </form>
          <p className="muted">Akun pertama akan menerima tautan aktivasi lewat email dan dapat langsung memakai Google bila emailnya sama.</p>
        </fieldset>
      )}
      {loading ? <Loading /> : tenants.length === 0 ? (
        <p>Belum ada tenant.</p>
      ) : (
        <table>
          <thead>
            <tr><th>Nama</th><th>Kode</th><th>Status</th><th>Jumlah akun</th><th>Dibuat</th><th>Aksi</th></tr>
          </thead>
          <tbody>
            {tenants.map((tenant) => (
              <tr key={tenant.id}>
                <td>{tenant.name}</td>
                <td>{tenant.slug}</td>
                <td>{statusLabel(tenant.status)}</td>
                <td>{tenant.accountCount ?? '-'}</td>
                <td>{new Date(tenant.createdAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}</td>
                <td><Link to={`/platform/tenants/${tenant.id}`}>Buka</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

export function PlatformTenantPage() {
  const { session } = usePlatformContext();
  const { id } = useParams();
  const navigate = useNavigate();
  const [tenant, setTenant] = useState<PlatformTenant | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const canView = session.user.isCreator || can(session.user.permissions, 'platform.tenants.view');
  const canManage = session.user.isCreator || can(session.user.permissions, 'platform.tenants.manage');
  const canDelete = session.user.isCreator || can(session.user.permissions, 'platform.tenants.delete');
  const canEnter = session.user.isCreator || can(session.user.permissions, 'platform.tenant_data.view') || can(session.user.permissions, 'platform.tenant_data.edit');

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ tenant: PlatformTenant }>(`/api/platform/tenants/${id}`);
      setTenant(data.tenant);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, [id]);

  async function toggleStatus() {
    if (!tenant) return;
    const next = tenant.status === 'active' ? 'suspended' : 'active';
    if (!window.confirm(next === 'suspended' ? 'Tangguhkan tenant? Semua penggunanya akan keluar dan tidak dapat masuk.' : 'Aktifkan kembali tenant ini?')) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/platform/tenants/${tenant.id}`, { method: 'PATCH', body: { status: next } });
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteTenant() {
    if (!tenant) return;
    const typed = window.prompt(`Penghapusan permanen. Ketik "${tenant.slug}" untuk menghapus tenant beserta seluruh datanya. Tidak ada pemulihan.`);
    if (typed !== tenant.slug) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/platform/tenants/${tenant.id}`, { method: 'DELETE' });
      navigate('/platform');
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  if (!canView) return <ErrorBox>Akun platform ini tidak memiliki izin melihat tenant.</ErrorBox>;
  if (loading) return <Loading />;
  if (!tenant) return <ErrorBox>{error ?? 'Tenant tidak ditemukan.'}</ErrorBox>;
  return (
    <>
      <PageTitle>{tenant.name}</PageTitle>
      <p><Link to="/platform">← Kembali ke daftar tenant</Link></p>
      <ErrorBox>{error}</ErrorBox>
      <table>
        <tbody>
          <tr><th>Kode internal</th><td>{tenant.slug}</td></tr>
          <tr><th>Status</th><td>{statusLabel(tenant.status)}</td></tr>
          <tr><th>Database</th><td>{tenant.dbSlot}</td></tr>
          <tr><th>Dibuat</th><td>{new Date(tenant.createdAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}</td></tr>
        </tbody>
      </table>
      {canEnter && (
        <p>
          <Link to={`/platform/tenants/${tenant.id}/workspace`}>Masuk ke Data Tenant (Mode Platform)</Link>
        </p>
      )}
      {canManage && (
        <p>
          <button type="button" onClick={toggleStatus} disabled={busy}>
            {tenant.status === 'active' ? 'Tangguhkan Tenant' : 'Aktifkan Tenant'}
          </button>
        </p>
      )}
      {canDelete && (
        <p>
          <button type="button" onClick={deleteTenant} disabled={busy}>Hapus Tenant Permanen</button>
        </p>
      )}
    </>
  );
}
