import { useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useNavigate, useParams } from 'react-router-dom';
import type { PlatformUser, TenantOverview, TenantSummary } from '../../shared/api';
import { api, errorText, isUnauthorized, useAsync } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle, statusLabel } from '../components';

export function PlatformLayout() {
  const navigate = useNavigate();
  const [user, setUser] = useState<PlatformUser | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api<{ user: PlatformUser }>('/api/platform/auth/me')
      .then((data) => {
        if (active) setUser(data.user);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (isUnauthorized(err)) navigate('/platform/login', { replace: true });
        else setError(errorText(err));
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  async function logout() {
    try {
      await api('/api/platform/auth/logout', { method: 'POST' });
    } finally {
      navigate('/platform/login');
    }
  }

  if (error) return <ErrorBox>{error}</ErrorBox>;
  if (!user) return <Loading />;

  return (
    <main>
      <p>
        <strong>Area Pemilik Aplikasi</strong> — {user.name} ({user.email}){' '}
        <button type="button" onClick={logout}>
          Keluar
        </button>
      </p>
      <nav>
        <NavLink to="/platform" end>
          Daftar Toko
        </NavLink>
        <NavLink to="/platform/tenants/new">Tambah Toko</NavLink>
        <Link to="/">Beranda</Link>
      </nav>
      <Outlet />
    </main>
  );
}

export function PlatformLoginPage() {
  const navigate = useNavigate();
  const setup = useAsync((signal) => api<{ needsBootstrap: boolean }>('/api/platform/auth/setup-status', { signal }), []);
  const [token, setToken] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!setup.data) return;
    setBusy(true);
    setError(null);
    try {
      if (setup.data.needsBootstrap) {
        await api('/api/platform/bootstrap', {
          method: 'POST',
          body: { token, name, email, password },
        });
      }
      await api('/api/platform/auth/login', { method: 'POST', body: { email, password } });
      navigate('/platform');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (setup.loading) return <Loading />;
  if (setup.error) return <ErrorBox>{setup.error}</ErrorBox>;

  return (
    <main>
      <PageTitle>Masuk Pemilik Aplikasi</PageTitle>
      {setup.data?.needsBootstrap && (
        <>
          <p>Belum ada pemilik aplikasi. Isi formulir ini untuk membuat pemilik pertama.</p>
          <p className="muted">
            Token penyiapan tersimpan di berkas <code>.dev.vars</code> pada komputer pengembang (nama variabel BOOTSTRAP_TOKEN).
          </p>
        </>
      )}
      <ErrorBox>{error}</ErrorBox>
      <form onSubmit={submit}>
        {setup.data?.needsBootstrap && (
          <>
            <Field label="Token penyiapan">
              <input type="password" value={token} onChange={(e) => setToken(e.target.value)} required autoComplete="off" />
            </Field>
            <br />
            <Field label="Nama">
              <input value={name} onChange={(e) => setName(e.target.value)} required />
            </Field>
            <br />
          </>
        )}
        <Field label="Email">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
        </Field>
        <br />
        <Field label="Kata sandi">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={setup.data?.needsBootstrap ? 8 : 1}
            autoComplete={setup.data?.needsBootstrap ? 'new-password' : 'current-password'}
          />
        </Field>
        <br />
        <button type="submit" disabled={busy}>
          {busy ? 'Memproses...' : setup.data?.needsBootstrap ? 'Buat Pemilik dan Masuk' : 'Masuk'}
        </button>
      </form>
      <p>
        <Link to="/">Kembali ke beranda</Link>
      </p>
    </main>
  );
}

export function PlatformDashboardPage() {
  const state = useAsync((signal) => api<{ tenants: TenantSummary[] }>('/api/platform/tenants', { signal }), []);
  if (state.loading) return <Loading />;
  if (state.error) return <ErrorBox>{state.error}</ErrorBox>;
  const tenants = state.data?.tenants ?? [];
  return (
    <>
      <PageTitle>Daftar Toko Langganan</PageTitle>
      <p>
        <Link to="/platform/tenants/new">+ Tambah Toko</Link>
      </p>
      {tenants.length === 0 ? (
        <p>Belum ada toko. Tambahkan toko pertama untuk mulai.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Nama toko</th>
              <th>Kode toko</th>
              <th>Status</th>
              <th>Pemilik</th>
              <th>Dibuat</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {tenants.map((tenant) => (
              <tr key={tenant.id}>
                <td>{tenant.name}</td>
                <td>{tenant.slug}</td>
                <td>{statusLabel(tenant.status)}</td>
                <td>
                  {tenant.ownerName}
                  <br />
                  <span className="muted">{tenant.ownerEmail}</span>
                </td>
                <td>{new Date(tenant.createdAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}</td>
                <td>
                  <Link to={`/platform/tenants/${tenant.id}`}>Buka</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

export function PlatformTenantNewPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({
    name: '',
    slug: '',
    ownerName: '',
    ownerEmail: '',
    ownerPassword: '',
    confirm: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function set(key: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (form.ownerPassword !== form.confirm) {
      setError('Konfirmasi kata sandi tidak sama.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const data = await api<{ tenant: TenantSummary }>('/api/platform/tenants', {
        method: 'POST',
        body: {
          name: form.name,
          slug: form.slug,
          ownerName: form.ownerName,
          ownerEmail: form.ownerEmail,
          ownerPassword: form.ownerPassword,
        },
      });
      navigate(`/platform/tenants/${data.tenant.id}`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageTitle>Tambah Toko Langganan</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      <form onSubmit={submit}>
        <Field label="Nama toko">
          <input value={form.name} onChange={(e) => set('name', e.target.value)} required minLength={2} />
        </Field>
        <br />
        <Field label="Kode toko (huruf kecil, angka, tanda hubung)">
          <input value={form.slug} onChange={(e) => set('slug', e.target.value.toLowerCase())} required minLength={3} maxLength={32} placeholder="contoh: tb-maju-jaya" />
        </Field>
        <br />
        <Field label="Nama pemilik toko">
          <input value={form.ownerName} onChange={(e) => set('ownerName', e.target.value)} required minLength={2} />
        </Field>
        <br />
        <Field label="Email pemilik">
          <input type="email" value={form.ownerEmail} onChange={(e) => set('ownerEmail', e.target.value)} required />
        </Field>
        <br />
        <Field label="Kata sandi awal (minimal 8 karakter)">
          <input type="password" value={form.ownerPassword} onChange={(e) => set('ownerPassword', e.target.value)} required minLength={8} autoComplete="new-password" />
        </Field>
        <br />
        <Field label="Ulangi kata sandi awal">
          <input type="password" value={form.confirm} onChange={(e) => set('confirm', e.target.value)} required minLength={8} autoComplete="new-password" />
        </Field>
        <br />
        <button type="submit" disabled={busy}>
          {busy ? 'Menyimpan...' : 'Simpan Toko'}
        </button>{' '}
        <Link to="/platform">Batal</Link>
      </form>
    </>
  );
}

export function PlatformTenantDetailPage() {
  const { id } = useParams();
  const [version, setVersion] = useState(0);
  const state = useAsync(
    (signal) => api<TenantOverview>(`/api/platform/tenants/${id}/overview`, { signal }),
    [id, version],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function changeStatus(status: 'active' | 'suspended') {
    if (!state.data) return;
    if (!window.confirm(`Ubah status toko menjadi ${statusLabel(status)}?`)) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/platform/tenants/${id}`, { method: 'PATCH', body: { status } });
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorBox>{state.error}</ErrorBox>;
  const data = state.data;
  if (!data) return null;
  const { tenant, summary } = data;
  return (
    <>
      <PageTitle>{tenant.name}</PageTitle>
      <p>
        <Link to="/platform">← Kembali ke daftar toko</Link>
      </p>
      <InfoModeNote />
      <ErrorBox>{error}</ErrorBox>
      <table>
        <tbody>
          <tr>
            <th>Kode toko</th>
            <td>{tenant.slug}</td>
          </tr>
          <tr>
            <th>Status</th>
            <td>{statusLabel(tenant.status)}</td>
          </tr>
          <tr>
            <th>Pemilik</th>
            <td>
              {tenant.ownerName} — {tenant.ownerEmail}
            </td>
          </tr>
          <tr>
            <th>Halaman masuk pemilik toko</th>
            <td>
              <code>/t/{tenant.slug}/login</code>
            </td>
          </tr>
          <tr>
            <th>Database</th>
            <td>{tenant.dbSlot}</td>
          </tr>
        </tbody>
      </table>
      <h2>Ringkasan Toko (Mode Bantuan — hanya baca)</h2>
      <p className="muted">Setiap pembukaan ringkasan melalui mode bantuan dicatat.</p>
      <table>
        <tbody>
          <tr>
            <th>Jumlah cabang</th>
            <td>{summary.branches}</td>
          </tr>
          <tr>
            <th>Jumlah pengguna</th>
            <td>{summary.users}</td>
          </tr>
          <tr>
            <th>Jumlah barang</th>
            <td>{summary.products}</td>
          </tr>
          <tr>
            <th>Penjualan hari ini</th>
            <td>
              {summary.salesTodayCount} transaksi, Rp{summary.salesTodayTotal.toLocaleString('id-ID')}
            </td>
          </tr>
          <tr>
            <th>Piutang belum lunas</th>
            <td>
              {summary.receivablesCount} bon, Rp{summary.receivablesTotal.toLocaleString('id-ID')}
            </td>
          </tr>
          <tr>
            <th>Barang stok menipis</th>
            <td>{summary.lowStockCount}</td>
          </tr>
        </tbody>
      </table>
      <p>
        {tenant.status === 'active' ? (
          <button type="button" disabled={busy} onClick={() => changeStatus('suspended')}>
            Tangguhkan Toko
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={() => changeStatus('active')}>
            Aktifkan Toko
          </button>
        )}
      </p>
    </>
  );
}

function InfoModeNote() {
  return <div className="info">Mode bantuan — hanya baca. Tidak ada data toko yang diubah dari halaman ini.</div>;
}
