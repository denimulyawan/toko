import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { can } from '../types';
import { formatDateOnly, formatQty, formatRupiah, jakartaDateString } from '../../shared/domain';
import { api, errorText } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle } from '../components';
import { useStoreCtx } from './Store';

type ReportSummary = {
  store: { id: string; code: string; name: string };
  range: { from: string; to: string };
  summary: { count: number; gross: number; discount: number; net: number; cashCount: number; cashTotal: number; creditCount: number; creditTotal: number };
  daily: { date: string; count: number; total: number }[];
  topProducts: { productId: string; productName: string; unitName: string; qtyMilli: number; total: number }[];
  receivablesTotal: number;
  payablesTotal: number;
  lowStockCount: number;
};

export function ReportsPage() {
  const { session, store, storeBase } = useStoreCtx();
  const p = session.user.permissions;
  const canView = can(p, 'store.reports.view');
  const today = jakartaDateString();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load(start = from, end = to) {
    if (!canView) throw new Error('Anda tidak memiliki izin melihat laporan toko.');
    const data = await api<ReportSummary>(`/api/tenant/stores/${store.id}/reports/summary?from=${encodeURIComponent(start)}&to=${encodeURIComponent(end)}`);
    setReport(data);
    setError(null);
  }

  useEffect(() => {
    load()
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setLoading(false));
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null);
    try { await load(from, to); }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  if (!canView) return <><PageTitle>Laporan — {store.name}</PageTitle><ErrorBox>{error ?? 'Anda tidak memiliki izin melihat laporan toko.'}</ErrorBox></>;
  return (
    <>
      <PageTitle>Laporan — {store.name}</PageTitle>
      <p><Link to={storeBase}>← Ruang Toko</Link></p>
      <ErrorBox>{error}</ErrorBox>
      <form onSubmit={submit}>
        <Field label="Dari tanggal"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} required /></Field>{' '}
        <Field label="Sampai tanggal"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} required /></Field>{' '}
        <button type="submit" disabled={busy}>{busy ? 'Memuat...' : 'Tampilkan Laporan'}</button>
      </form>
      {report && (
        <>
          <p className="muted">Periode {formatDateOnly(report.range.from)} — {formatDateOnly(report.range.to)}</p>
          <h2>Ringkasan Penjualan</h2>
          <table>
            <tbody>
              <tr><th>Jumlah nota</th><td className="num">{report.summary.count}</td></tr>
              <tr><th>Subtotal penjualan</th><td className="num">{formatRupiah(report.summary.gross)}</td></tr>
              <tr><th>Diskon</th><td className="num">{formatRupiah(report.summary.discount)}</td></tr>
              <tr><th>Total penjualan bersih</th><td className="num">{formatRupiah(report.summary.net)}</td></tr>
              <tr><th>Penjualan tunai</th><td className="num">{report.summary.cashCount} nota · {formatRupiah(report.summary.cashTotal)}</td></tr>
              <tr><th>Penjualan bon</th><td className="num">{report.summary.creditCount} nota · {formatRupiah(report.summary.creditTotal)}</td></tr>
              <tr><th>Total piutang pelanggan (semua toko tenant)</th><td className="num">{formatRupiah(report.receivablesTotal)}</td></tr>
              <tr><th>Total utang pemasok toko ini</th><td className="num">{formatRupiah(report.payablesTotal)}</td></tr>
              <tr><th>Barang stok menipis</th><td className="num">{report.lowStockCount}</td></tr>
            </tbody>
          </table>
          <h2>Penjualan per Hari</h2>
          {report.daily.length === 0 ? <p>Belum ada penjualan pada periode ini.</p> : (
            <table>
              <thead><tr><th>Tanggal</th><th>Jumlah nota</th><th>Total penjualan</th></tr></thead>
              <tbody>
                {report.daily.map((row) => <tr key={row.date}><td>{formatDateOnly(row.date)}</td><td className="num">{row.count}</td><td className="num">{formatRupiah(row.total)}</td></tr>)}
              </tbody>
            </table>
          )}
          <h2>Barang Terlaris</h2>
          {report.topProducts.length === 0 ? <p>Belum ada barang terjual pada periode ini.</p> : (
            <table>
              <thead><tr><th>Barang</th><th>Satuan</th><th>Jumlah</th><th>Nilai penjualan</th></tr></thead>
              <tbody>
                {report.topProducts.map((row, index) => <tr key={index}><td>{row.productName}</td><td>{row.unitName}</td><td>{formatQty(row.qtyMilli)}</td><td className="num">{formatRupiah(row.total)}</td></tr>)}
              </tbody>
            </table>
          )}
        </>
      )}
    </>
  );
}
