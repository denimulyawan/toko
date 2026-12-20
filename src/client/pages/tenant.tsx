import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, NavLink, Outlet, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import type { ReportSummary, TenantUser } from '../../shared/api';
import { formatDateOnly, formatDateTime, formatRupiah } from '../../shared/domain';
import { api, errorText, isUnauthorized, useAsync } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle, roleLabel } from '../components';

export type TenantContext = {
  slug: string;
  user: TenantUser;
  tenantName: string;
  reloadSession: () => void;
};

export function useTenantContext(): TenantContext {
  return useOutletContext<TenantContext>();
}

export function TenantLoginPage() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await api<{ user: TenantUser }>(`/api/t/${encodeURIComponent(slug)}/auth/login`, {
        method: 'POST',
        body: { email, password },
      });
      navigate(data.user.role === 'cashier' ? `/t/${slug}/pos` : `/t/${slug}`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <PageTitle>Masuk Toko: {slug}</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      <form onSubmit={submit}>
        <Field label="Email">
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
        </Field>
        <br />
        <Field label="Kata sandi">
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
        </Field>
        <br />
        <button type="submit" disabled={busy}>
          {busy ? 'Memproses...' : 'Masuk'}
        </button>
      </form>
      <p>
        <Link to="/">Kembali ke beranda</Link>
      </p>
    </main>
  );
}

export function TenantLayout() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const [user, setUser] = useState<TenantUser | null>(null);
  const [tenantName, setTenantName] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api<{ user: TenantUser; tenant: { name: string } }>(`/api/t/${encodeURIComponent(slug)}/auth/me`)
      .then((data) => {
        if (!active) return;
        setUser(data.user);
        setTenantName(data.tenant.name);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (isUnauthorized(err)) navigate(`/t/${encodeURIComponent(slug)}/login`, { replace: true });
        else setError(errorText(err));
      });
    return () => {
      active = false;
    };
  }, [slug, navigate]);

  async function logout() {
    try {
      await api(`/api/t/${encodeURIComponent(slug)}/auth/logout`, { method: 'POST' });
    } finally {
      navigate(`/t/${encodeURIComponent(slug)}/login`);
    }
  }

  if (error) {
    return (
      <main>
        <ErrorBox>{error}</ErrorBox>
        <p>
          <Link to={`/t/${encodeURIComponent(slug)}/login`}>Ke halaman masuk toko</Link>
        </p>
      </main>
    );
  }
  if (!user) return <Loading />;

  const manager = user.role === 'owner' || user.role === 'admin';
  return (
    <main>
      <p>
        <strong>{tenantName || slug}</strong> — {user.name} ({roleLabel(user.role)}){' '}
        <button type="button" onClick={logout}>
          Keluar
        </button>
      </p>
      <nav>
        {manager ? (
          <>
            <NavLink to={`/t/${slug}`} end>
              Dashboard
            </NavLink>
            <NavLink to={`/t/${slug}/pos`}>Kasir</NavLink>
            <NavLink to={`/t/${slug}/products`}>Barang</NavLink>
            <NavLink to={`/t/${slug}/customers`}>Pelanggan</NavLink>
            <NavLink to={`/t/${slug}/branches-users`}>Cabang &amp; Pengguna</NavLink>
            <NavLink to={`/t/${slug}/stock`}>Stok</NavLink>
            <NavLink to={`/t/${slug}/receivables`}>Piutang</NavLink>
            <NavLink to={`/t/${slug}/reports`}>Laporan</NavLink>
          </>
        ) : (
          <>
            <NavLink to={`/t/${slug}/pos`}>Kasir</NavLink>
            <NavLink to={`/t/${slug}/receivables`}>Piutang</NavLink>
          </>
        )}
      </nav>
      <Outlet context={{ slug, user, tenantName, reloadSession: () => {} } satisfies TenantContext} />
    </main>
  );
}

export function TenantDashboardPage() {
  const context = useTenantContext();
  const { slug, user } = context;
  const state = useAsync(
    (signal) =>
      user.role === 'cashier'
        ? Promise.resolve(null)
        : api<{ summary: ReportSummary }>(`/api/t/${encodeURIComponent(slug)}/reports/summary`, { signal }),
    [slug, user.role],
  );

  if (user.role === 'cashier') return <Navigate to={`/t/${slug}/pos`} replace />;
  if (state.loading) return <Loading />;
  if (state.error) return <ErrorBox>{state.error}</ErrorBox>;
  const summary = state.data?.summary;
  if (!summary) return null;
  return (
    <>
      <PageTitle>Dashboard Toko</PageTitle>
      <p className="muted">Tanggal toko (WIB): {summary.date}</p>
      <table>
        <tbody>
          <tr>
            <th>Penjualan hari ini</th>
            <td>{formatRupiah(summary.salesTotal)}</td>
          </tr>
          <tr>
            <th>Jumlah transaksi hari ini</th>
            <td>{summary.salesCount}</td>
          </tr>
          <tr>
            <th>Total piutang belum lunas</th>
            <td>
              {formatRupiah(summary.receivablesTotal)} ({summary.receivablesCount} bon)
            </td>
          </tr>
          <tr>
            <th>Barang dengan stok menipis</th>
            <td>{summary.lowStockCount}</td>
          </tr>
        </tbody>
      </table>
      <p>
        Jalan cepat: <Link to={`/t/${slug}/pos`}>Kasir</Link> · <Link to={`/t/${slug}/products`}>Barang</Link> ·{' '}
        <Link to={`/t/${slug}/stock`}>Stok</Link> · <Link to={`/t/${slug}/receivables`}>Piutang</Link> ·{' '}
        <Link to={`/t/${slug}/reports`}>Laporan</Link>
      </p>
      <h2>Bon jatuh tempo terdekat</h2>
      {summary.dueReceivables.length === 0 ? (
        <p>Belum ada piutang belum lunas.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Nota</th>
              <th>Pelanggan</th>
              <th>Jatuh tempo</th>
              <th>Sisa</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {summary.dueReceivables.map((row) => (
              <tr key={row.id}>
                <td>{row.invoiceNo}</td>
                <td>{row.customerName}</td>
                <td>{formatDateOnly(row.dueDate)}</td>
                <td className="num">{formatRupiah(row.remaining)}</td>
                <td>{row.status === 'overdue' ? 'Terlambat' : row.status === 'partial' ? 'Dibayar sebagian' : 'Belum lunas'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>Penjualan terakhir</h2>
      {summary.recentSales.length === 0 ? (
        <p>Belum ada penjualan.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Waktu</th>
              <th>Nota</th>
              <th>Pelanggan</th>
              <th>Jenis</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {summary.recentSales.map((sale) => (
              <tr key={sale.id}>
                <td>{formatDateTime(sale.createdAt)}</td>
                <td>
                  <Link to={`/t/${slug}/sales/${sale.id}`}>{sale.invoiceNo}</Link>
                </td>
                <td>{sale.customerName ?? 'Umum'}</td>
                <td>{sale.saleType === 'cash' ? 'Tunai' : 'Bon'}</td>
                <td className="num">{formatRupiah(sale.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
