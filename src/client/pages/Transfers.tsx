import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { can } from '../types';
import { formatDateTime, formatQty, parseQtyInput } from '../../shared/domain';
import { api, errorText, newKey } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle } from '../components';
import { useStoreCtx } from './Store';

type Transfer = {
  id: string;
  transferNo: string;
  sourceStoreId: string;
  sourceStoreName: string;
  destinationStoreId: string;
  destinationStoreName: string;
  direction: 'out' | 'in';
  otherStoreName: string;
  status: 'in_transit' | 'received';
  note: string | null;
  createdByName: string;
  createdAt: string;
  receivedByName: string | null;
  receivedAt: string | null;
  receiveNote: string | null;
  items: { id: string; productId: string; productName: string; sku: string; baseUnit: string; qtySentMilli: number; qtyReceivedMilli: number; unitCostMilli: number }[];
};
type TransferProduct = { id: string; sku: string; name: string; itemType: 'goods' | 'service'; baseUnit: string | null; isActive: boolean };
type StockRow = { productId: string; qtyMilli: number; baseUnit: string };

function qtyToInput(qtyMilli: number): string {
  const whole = Math.floor(Math.abs(qtyMilli) / 1000);
  const frac = String(Math.abs(qtyMilli) % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${whole}${frac ? `.${frac}` : ''}`;
}

export function TransfersPage() {
  const { session, store, storeBase } = useStoreCtx();
  const p = session.user.permissions;
  const canView = can(p, 'store.stock.view');
  const canTransfer = can(p, 'store.stock.transfer');
  const canProducts = can(p, 'tenant.catalog.view');
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [products, setProducts] = useState<TransferProduct[]>([]);
  const [stockMap, setStockMap] = useState<Map<string, StockRow>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [destinationId, setDestinationId] = useState('');
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<{ productId: string; qty: string }[]>([{ productId: '', qty: '' }]);
  const [sendKey, setSendKey] = useState(() => newKey('transfer'));
  const [receiving, setReceiving] = useState<Transfer | null>(null);
  const [receivedQty, setReceivedQty] = useState<Record<string, string>>({});
  const [receiveNote, setReceiveNote] = useState('');
  const destinations = session.stores.filter((item) => item.isActive && item.id !== store.id);

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat stok.');
      const [transferData, productData, stockData] = await Promise.all([
        api<{ transfers: Transfer[] }>(`/api/tenant/stores/${store.id}/stock-transfers`),
        canProducts ? api<{ products: TransferProduct[] }>('/api/tenant/products') : Promise.resolve({ products: [] as TransferProduct[] }),
        api<{ stocks: StockRow[] }>(`/api/tenant/stores/${store.id}/stocks`),
      ]);
      setTransfers(transferData.transfers);
      setProducts(productData.products.filter((product) => product.isActive && product.itemType === 'goods'));
      setStockMap(new Map(stockData.stocks.map((row) => [row.productId, row])));
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  function updateRow(index: number, patch: Partial<(typeof rows)[number]>) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  async function submitSend(event: FormEvent) {
    event.preventDefault();
    setError(null); setMessage(null);
    if (!destinationId) { setError('Pilih toko tujuan.'); return; }
    const items: { productId: string; qtyMilli: number }[] = [];
    for (const [index, row] of rows.entries()) {
      if (!row.productId) { setError(`Baris ${index + 1}: pilih barang.`); return; }
      const qtyMilli = parseQtyInput(row.qty);
      if (!qtyMilli) { setError(`Baris ${index + 1}: jumlah harus lebih dari nol, maksimal 3 desimal.`); return; }
      if (items.some((item) => item.productId === row.productId)) { setError('Barang yang sama muncul lebih dari sekali.'); return; }
      items.push({ productId: row.productId, qtyMilli });
    }
    setBusy(true);
    try {
      await api(`/api/tenant/stores/${store.id}/stock-transfers`, { method: 'POST', body: { idempotencyKey: sendKey, destinationStoreId: destinationId, note: note.trim() || null, items } });
      setMessage('Transfer dikirim. Stok toko asal sudah berkurang; barang tercatat dalam perjalanan.');
      setDestinationId(''); setNote(''); setRows([{ productId: '', qty: '' }]); setSendKey(newKey('transfer'));
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  function openReceive(transfer: Transfer) {
    setReceiving(transfer);
    setReceiveNote('');
    setReceivedQty(Object.fromEntries(transfer.items.map((item) => [item.id, qtyToInput(item.qtySentMilli)])));
    setError(null); setMessage(null);
  }

  async function submitReceive(event: FormEvent) {
    event.preventDefault();
    if (!receiving) return;
    setError(null); setMessage(null);
    const items: { itemId: string; qtyReceivedMilli: number }[] = [];
    for (const item of receiving.items) {
      const qtyReceivedMilli = parseQtyInput(receivedQty[item.id] ?? '');
      if (qtyReceivedMilli === null) { setError(`Jumlah diterima ${item.productName} tidak valid.`); return; }
      items.push({ itemId: item.id, qtyReceivedMilli });
    }
    setBusy(true);
    try {
      await api(`/api/tenant/stores/${store.id}/stock-transfers/${receiving.id}/receive`, { method: 'POST', body: { note: receiveNote.trim() || null, items } });
      setMessage('Penerimaan transfer tercatat. Stok toko ini sudah diperbarui.');
      setReceiving(null); setReceiveNote(''); setReceivedQty({});
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  if (!canView) return <><PageTitle>Transfer Stok — {store.name}</PageTitle><ErrorBox>{error ?? 'Anda tidak memiliki izin melihat stok.'}</ErrorBox></>;
  return (
    <>
      <PageTitle>Transfer Stok — {store.name}</PageTitle>
      <p><Link to={storeBase}>← Ruang Toko</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}

      {canTransfer && (
        <fieldset>
          <legend>Kirim Barang ke Toko Lain</legend>
          {destinations.length === 0 && <p className="muted">Tidak ada toko aktif lain yang dapat Anda akses. Profil perlu akses ke toko tujuan.</p>}
          <form onSubmit={submitSend}>
            <Field label="Toko tujuan">
              <select value={destinationId} onChange={(e) => setDestinationId(e.target.value)} required>
                <option value="">Pilih toko tujuan</option>
                {destinations.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.code})</option>)}
              </select>
            </Field>{' '}
            <Field label="Catatan transfer (opsional)"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
            {rows.map((row, index) => {
              const product = products.find((item) => item.id === row.productId);
              const stock = stockMap.get(row.productId);
              return (
                <fieldset key={index}>
                  <legend>Barang {index + 1}</legend>
                  <Field label="Barang">
                    <select value={row.productId} onChange={(e) => updateRow(index, { productId: e.target.value })} required>
                      <option value="">Pilih barang</option>
                      {products.map((item) => <option key={item.id} value={item.id}>{item.name} — stok {formatQty(stockMap.get(item.id)?.qtyMilli ?? 0)} {item.baseUnit ?? ''}</option>)}
                    </select>
                  </Field>{' '}
                  <Field label={`Jumlah dikirim (${product?.baseUnit ?? 'satuan dasar'})`}>
                    <input type="number" min="0.001" step="0.001" value={row.qty} onChange={(e) => updateRow(index, { qty: e.target.value })} required />
                  </Field>
                  {stock && <p className="muted">Tersedia di toko ini: {formatQty(stock.qtyMilli)} {stock.baseUnit}</p>}
                  {rows.length > 1 && <button type="button" className="danger" onClick={() => setRows((current) => current.filter((_, i) => i !== index))}>Hapus Barang</button>}
                </fieldset>
              );
            })}
            <p><button type="button" onClick={() => setRows((current) => [...current, { productId: '', qty: '' }])}>+ Tambah barang</button></p>
            <div className="form-actions"><button type="submit" disabled={busy || destinations.length === 0}>{busy ? 'Menyimpan...' : 'Kirim Transfer'}</button></div>
          </form>
        </fieldset>
      )}

      {receiving && (
        <fieldset>
          <legend>Terima Transfer {receiving.transferNo} dari {receiving.sourceStoreName}</legend>
          <p className="muted">Isi jumlah fisik yang benar-benar diterima. Jika ada selisih dengan jumlah dikirim, catatan alasan wajib diisi.</p>
          <form onSubmit={submitReceive}>
            {receiving.items.map((item) => (
              <Field key={item.id} label={`Jumlah diterima ${item.productName} (dari ${formatQty(item.qtySentMilli)} ${item.baseUnit})`}>
                <input type="number" min="0" step="0.001" value={receivedQty[item.id] ?? ''} onChange={(e) => setReceivedQty((current) => ({ ...current, [item.id]: e.target.value }))} required />
              </Field>
            ))}
            <Field label="Catatan penerimaan (wajib bila ada selisih)"><input value={receiveNote} onChange={(e) => setReceiveNote(e.target.value)} maxLength={500} /></Field>{' '}
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Catat Penerimaan Transfer'}</button>{' '}
            <button type="button" onClick={() => { setReceiving(null); setError(null); }} disabled={busy}>Batal</button>
          </form>
        </fieldset>
      )}

      <h2>Daftar Transfer</h2>
      {transfers.length === 0 ? <p>Belum ada transfer stok.</p> : (
        <table>
          <thead><tr><th>Nomor</th><th>Arah</th><th>Toko Lain</th><th>Status</th><th>Barang</th><th>Dibuat</th><th>Aksi</th></tr></thead>
          <tbody>
            {transfers.map((transfer) => (
              <tr key={transfer.id}>
                <td>{transfer.transferNo}</td>
                <td>{transfer.direction === 'out' ? 'Kirim' : 'Terima'}</td>
                <td>{transfer.otherStoreName}</td>
                <td>{transfer.status === 'in_transit' ? 'Dalam perjalanan' : 'Sudah diterima'}</td>
                <td>{transfer.items.map((item) => <div key={item.id}>{item.productName}: {formatQty(item.qtySentMilli)} {item.baseUnit}{transfer.status === 'received' && item.qtyReceivedMilli !== item.qtySentMilli ? ` (diterima ${formatQty(item.qtyReceivedMilli)})` : ''}</div>)}</td>
                <td>{formatDateTime(transfer.createdAt)}<br /><span className="muted">oleh {transfer.createdByName}</span></td>
                <td>
                  {transfer.direction === 'in' && transfer.status === 'in_transit' && canTransfer
                    ? <button type="button" onClick={() => openReceive(transfer)}>Terima</button>
                    : transfer.status === 'received' ? <span className="muted">Oleh {transfer.receivedByName ?? '-'} {transfer.receiveNote ? `— ${transfer.receiveNote}` : ''}</span> : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
