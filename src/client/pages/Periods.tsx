import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { formatDateTime, jakartaDateString } from '../../shared/domain';
import { api, errorText } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle } from '../components';
import { useTenantCtx } from './Tenant';

type Period = { period: string; note: string | null; closedByName: string; closedAt: string };

export function PeriodsPage() {
  const { session, basePath } = useTenantCtx();
  const p = session.user.permissions;
  const canManage = canManagePeriods(p);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [period, setPeriod] = useState(jakartaDateString().slice(0, 7));
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canManage) throw new Error('Anda tidak memiliki izin mengelola kunci periode.');
      const data = await api<{ periods: Period[] }>('/api/tenant/periods');
      setPeriods(data.periods);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function submitClose(event: FormEvent) {
    event.preventDefault();
    if (!window.confirm(`Tutup periode ${period}? Semua transaksi baru pada bulan itu akan ditolak sampai periode dibuka kembali.`)) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await api('/api/tenant/periods/close', { method: 'POST', body: { period, note: note.trim() || null } });
      setMessage(`Periode ${period} ditutup.`); setNote('');
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function reopen(periodValue: string) {
    const reason = window.prompt(`Buka kembali periode ${periodValue}? Tulis alasan pembukaan kembali.`);
    if (!reason) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await api('/api/tenant/periods/reopen', { method: 'POST', body: { period: periodValue, reason } });
      setMessage(`Periode ${periodValue} dibuka kembali.`); await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  return (
    <>
      <PageTitle>Kunci Periode</PageTitle>
      <p><Link to={basePath}>← Ruang Manajemen Tenant</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      <p className="muted">Periode ditutup dalam format bulan YYYY-MM. Setelah ditutup, penjualan, pembelian, pembayaran, retur, void, mutasi stok, kas, transfer, dan pengiriman baru pada bulan tersebut ditolak. Membuka kembali periode wajib beralasan dan tercatat di audit.</p>
      {canManage && (
        <fieldset>
          <legend>Tutup Periode</legend>
          <form onSubmit={submitClose}>
            <Field label="Bulan periode"><input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} required /></Field>{' '}
            <Field label="Catatan penutupan (opsional)"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>{' '}
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Tutup Periode'}</button>
          </form>
        </fieldset>
      )}
      <h2>Periode Ditutup</h2>
      {periods.length === 0 ? <p>Belum ada periode yang ditutup.</p> : (
        <table>
          <thead><tr><th>Bulan</th><th>Ditutup oleh</th><th>Waktu</th><th>Catatan</th><th>Aksi</th></tr></thead>
          <tbody>
            {periods.map((row) => (
              <tr key={row.period}>
                <td>{row.period}</td><td>{row.closedByName}</td><td>{formatDateTime(row.closedAt)}</td><td>{row.note ?? '-'}</td>
                <td>{canManage && <button type="button" className="danger" disabled={busy} onClick={() => reopen(row.period)}>Buka Kembali</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function canManagePeriods(permissions: string[]): boolean {
  return permissions.includes('tenant.periods.manage');
}
