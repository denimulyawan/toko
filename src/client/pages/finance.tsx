import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { Branch, Receivable, ReportSummary, Sale } from '../../shared/api';
import { formatDateOnly, formatDateTime, formatQty, formatRupiah, jakartaDateString, parseRupiahInput } from '../../shared/domain';
import { api, errorText, newKey, useAsync } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle } from '../components';
import { useTenantContext } from './tenant';

function receivableStatusLabel(row: Receivable): string {
  if (row.status === 'overdue') return 'Terlambat';
  if (row.status === 'partial') return 'Dibayar sebagian';
  if (row.status === 'paid') return 'Lunas';
  return 'Belum lunas';
}

export function ReceivablesPage() {
  const { slug } = useTenantContext();
  const [version, setVersion] = useState(0);
  const state = useAsync((signal) => api<{ receivables: Receivable[] }>(`/api/t/${encodeURIComponent(slug)}/receivables`, { signal }), [slug, version]);
  const [selected, setSelected] = useState<Receivable | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'cash' | 'transfer'>('cash');
  const [note, setNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => newKey('pay'));
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function openPayment(row: Receivable) {
    setSelected(row);
    setAmount(String(row.remaining));
    setMethod('cash');
    setNote('');
    setIdempotencyKey(newKey('pay'));
    setError(null);
    setSuccess(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setError(null);
    setSuccess(null);
    const value = parseRupiahInput(amount);
    if (value === null || value <= 0) {
      setError('Nominal harus angka Rupiah lebih dari nol.');
      return;
    }
    if (value > selected.remaining) {
      setError(`Nominal melebihi sisa bon sebesar ${formatRupiah(selected.remaining)}.`);
      return;
    }
    setBusy(true);
    try {
      const result = await api<{ sale: Sale }>(
        `/api/t/${encodeURIComponent(slug)}/receivables/${selected.id}/payments`,
        { method: 'POST', body: { idempotencyKey, amount: value, method, note: note.trim() || null } },
      );
      setSuccess(`Pembayaran ${formatRupiah(value)} untuk ${selected.invoiceNo} tersimpan. Sisa bon: ${formatRupiah(result.sale.remaining)}.`);
      setSelected(null);
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorBox>{state.error}</ErrorBox>;
  const receivables = state.data?.receivables ?? [];
  const total = receivables.reduce((sum, row) => sum + row.remaining, 0);
  const overdue = receivables.filter((row) => row.status === 'overdue').length;

  return (
    <>
      <PageTitle>Piutang Belum Lunas</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      {success && <div className="success">{success}</div>}
      <p>
        Jumlah bon belum lunas: <strong>{receivables.length}</strong> · Total sisa: <strong>{formatRupiah(total)}</strong> · Terlambat: <strong>{overdue}</strong>
      </p>
      {selected && (
        <fieldset>
          <legend>Catat Pembayaran — {selected.invoiceNo}</legend>
          <p>
            Pelanggan: {selected.customerName} · Sisa bon: <strong>{formatRupiah(selected.remaining)}</strong>
          </p>
          <form onSubmit={submit}>
            <Field label="Nominal pembayaran (Rp)">
              <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </Field>
            <Field label="Metode">
              <select value={method} onChange={(e) => setMethod(e.target.value as 'cash' | 'transfer')}>
                <option value="cash">Tunai</option>
                <option value="transfer">Transfer</option>
              </select>
            </Field>
            <Field label="Catatan (opsional)">
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
            </Field>
            <br />
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Simpan Pembayaran'}</button>{' '}
            <button type="button" onClick={() => { setSelected(null); setError(null); }} disabled={busy}>Batal</button>
          </form>
        </fieldset>
      )}
      {receivables.length === 0 ? (
        <p>Belum ada piutang belum lunas. Penjualan bon akan tampil di sini.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Nota</th>
              <th>Cabang</th>
              <th>Pelanggan</th>
              <th>Tanggal</th>
              <th>Jatuh tempo</th>
              <th>Total</th>
              <th>Sudah dibayar</th>
              <th>Sisa</th>
              <th>Status</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {receivables.map((row) => (
              <tr key={row.id}>
                <td><Link to={`/t/${slug}/sales/${row.id}`}>{row.invoiceNo}</Link></td>
                <td>{row.branchName}</td>
                <td>{row.customerName}{row.customerPhone ? <><br /><span className="muted">{row.customerPhone}</span></> : null}</td>
                <td>{formatDateTime(row.createdAt)}</td>
                <td>{formatDateOnly(row.dueDate)}</td>
                <td className="num">{formatRupiah(row.total)}</td>
                <td className="num">{formatRupiah(row.paidAmount)}</td>
                <td className="num">{formatRupiah(row.remaining)}</td>
                <td>{receivableStatusLabel(row)}</td>
                <td><button type="button" onClick={() => openPayment(row)}>Catat Pembayaran</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted">Hanya bon belum lunas yang ditampilkan. Bon yang sudah lunas tetap dapat dilihat melalui nota masing-masing.</p>
    </>
  );
}

type ReportsData = {
  summary: ReportSummary;
  sales: Sale[];
  stocks: {
    branchId: string;
    branchName: string;
    productId: string;
    sku: string;
    productName: string;
    baseUnit: string;
    sellUnit: string;
    minStockMilli: number;
    qtyMilli: number;
    isLow: boolean;
  }[];
};

export function ReportsPage() {
  const { slug } = useTenantContext();
  const branchesState = useAsync((signal) => api<{ branches: Branch[] }>(`/api/t/${encodeURIComponent(slug)}/branches`, { signal }), [slug]);
  const [branchId, setBranchId] = useState('');
  const [date, setDate] = useState(jakartaDateString());
  const [version, setVersion] = useState(0);
  const query = branchId ? `&branchId=${encodeURIComponent(branchId)}` : '';
  const state = useAsync(async (signal) => {
    const [summary, sales, stock] = await Promise.all([
      api<{ summary: ReportSummary }>(`/api/t/${encodeURIComponent(slug)}/reports/summary${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`, { signal }),
      api<{ date: string; sales: Sale[] }>(`/api/t/${encodeURIComponent(slug)}/reports/sales?date=${encodeURIComponent(date)}${query}`, { signal }),
      api<{ stocks: ReportsData['stocks'] }>(`/api/t/${encodeURIComponent(slug)}/reports/stock${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`, { signal }),
    ]);
    return { summary: summary.summary, sales: sales.sales, stocks: stock.stocks } satisfies ReportsData;
  }, [slug, branchId, date, version]);

  if (branchesState.loading) return <Loading />;
  if (branchesState.error) return <ErrorBox>{branchesState.error}</ErrorBox>;
  const branches = (branchesState.data?.branches ?? []).filter((b) => b.isActive);
  const data = state.data;

  return (
    <>
      <PageTitle>Laporan</PageTitle>
      <p>
        <Field label="Cabang">
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">Semua cabang</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>{branch.name}</option>
            ))}
          </select>
        </Field>{' '}
        <Field label="Tanggal laporan penjualan">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>{' '}
        <button type="button" onClick={() => setVersion((v) => v + 1)}>Muat ulang</button>
      </p>
      {state.error && <ErrorBox>{state.error}</ErrorBox>}
      {state.loading && <Loading />}
      {data && (
        <>
          <h2>Ringkasan Hari Ini {branchId ? '(cabang terpilih)' : '(semua cabang)'}</h2>
          <p className="muted">Tanggal toko: {data.summary.date}</p>
          <table>
            <tbody>
              <tr><th>Penjualan hari ini</th><td>{formatRupiah(data.summary.salesTotal)}</td></tr>
              <tr><th>Jumlah transaksi hari ini</th><td>{data.summary.salesCount}</td></tr>
              <tr><th>Total piutang belum lunas</th><td>{formatRupiah(data.summary.receivablesTotal)} ({data.summary.receivablesCount} bon)</td></tr>
              <tr><th>Barang dengan stok menipis</th><td>{data.summary.lowStockCount}</td></tr>
            </tbody>
          </table>

          <h2>Laporan Penjualan — {date}</h2>
          {data.sales.length === 0 ? (
            <p>Tidak ada penjualan pada tanggal ini.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Nota</th>
                  <th>Cabang</th>
                  <th>Kasir</th>
                  <th>Pelanggan</th>
                  <th>Jenis</th>
                  <th>Total</th>
                  <th>Dibayar</th>
                  <th>Sisa</th>
                </tr>
              </thead>
              <tbody>
                {data.sales.map((sale) => (
                  <tr key={sale.id}>
                    <td>{formatDateTime(sale.createdAt)}</td>
                    <td><Link to={`/t/${slug}/sales/${sale.id}`}>{sale.invoiceNo}</Link></td>
                    <td>{sale.branchName}</td>
                    <td>{sale.cashierName}</td>
                    <td>{sale.customerName ?? 'Umum'}</td>
                    <td>{sale.saleType === 'cash' ? 'Tunai' : 'Bon'}</td>
                    <td className="num">{formatRupiah(sale.total)}</td>
                    <td className="num">{formatRupiah(sale.paidAmount)}</td>
                    <td className="num">{formatRupiah(sale.remaining)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h2>Laporan Stok</h2>
          {data.stocks.length === 0 ? (
            <p>Belum ada stok untuk ditampilkan.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Cabang</th>
                  <th>Kode</th>
                  <th>Barang</th>
                  <th>Stok</th>
                  <th>Minimum</th>
                  <th>Keterangan</th>
                </tr>
              </thead>
              <tbody>
                {data.stocks.map((row) => (
                  <tr key={`${row.branchId}:${row.productId}`}>
                    <td>{row.branchName}</td>
                    <td>{row.sku}</td>
                    <td>{row.productName}</td>
                    <td className="num">{formatQty(row.qtyMilli)} {row.baseUnit}</td>
                    <td className="num">{formatQty(row.minStockMilli)} {row.baseUnit}</td>
                    <td>{row.isLow ? 'Menipis' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </>
  );
}
