import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { can } from '../types';
import { formatDateOnly, formatDateTime, formatQty, formatRupiah, jakartaDateString, parseQtyInput, parseRupiahInput } from '../../shared/domain';
import { api, errorText, newKey } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle } from '../components';
import { useStoreCtx } from './Store';

type Supplier = { id: string; name: string; isActive: boolean };
type Unit = { id: string; name: string; conversionFactorMilli: number; isDefault: boolean };
type Product = { id: string; sku: string; name: string; itemType: 'goods' | 'service'; isActive: boolean; units: Unit[] };
type PurchaseItem = {
  id: string;
  productName: string;
  sku: string;
  unitName: string;
  baseUnit: string | null;
  conversionFactorMilli: number;
  qtyMilli: number;
  qtyReceivedMilli: number;
  qtyReturnedMilli: number;
  unitCost: number;
  lineTotal: number;
};
type Receipt = {
  id: string;
  receiptNo: string;
  note: string | null;
  createdByName: string;
  createdAt: string;
  items: { id: string; purchaseItemId: string; qtyMilli: number; unitCost: number; lineTotal: number }[];
};
type Payment = { id: string; amount: number; method: string; note: string | null; paidByName: string; createdAt: string };
type PurchaseReturn = {
  id: string;
  returnNo: string;
  reason: string;
  total: number;
  supplierCreditAmount: number;
  createdByName: string;
  createdAt: string;
  items: { purchaseItemId: string; qtyMilli: number; unitCost: number; lineTotal: number }[];
};
type Purchase = {
  id: string;
  purchaseNo: string;
  supplierId: string;
  supplierName: string;
  purchaseDate: string;
  dueDate: string;
  status: 'open' | 'partial' | 'received' | 'cancelled';
  total: number;
  receivedTotal: number;
  returnedTotal: number;
  paidAmount: number;
  remaining: number;
  note: string | null;
  createdByName: string;
  createdAt: string;
  items: PurchaseItem[];
  receipts: Receipt[];
  payments: Payment[];
  returns: PurchaseReturn[];
};

function qtyToInput(qtyMilli: number): string {
  const whole = Math.floor(Math.abs(qtyMilli) / 1000);
  const frac = String(Math.abs(qtyMilli) % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${whole}${frac ? `.${frac}` : ''}`;
}

function statusLabel(status: Purchase['status']): string {
  return status === 'open' ? 'Belum diterima' : status === 'partial' ? 'Diterima sebagian' : status === 'received' ? 'Diterima lengkap' : 'Dibatalkan';
}

export function PurchasesPage() {
  const { session, store, storeBase } = useStoreCtx();
  const navigate = useNavigate();
  const p = session.user.permissions;
  const canView = can(p, 'store.purchases.view');
  const canManage = can(p, 'store.purchases.manage');
  const canProducts = can(p, 'tenant.catalog.view');
  const canSuppliers = can(p, 'tenant.suppliers.view');
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(jakartaDateString());
  const [dueDate, setDueDate] = useState(jakartaDateString(new Date(Date.now() + 14 * 86400000)));
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<{ productId: string; unitId: string; qty: string; unitCost: string }[]>([{ productId: '', unitId: '', qty: '', unitCost: '' }]);
  const [idempotencyKey, setIdempotencyKey] = useState(() => newKey('po'));

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat pembelian.');
      const [purchaseData, productData, supplierData] = await Promise.all([
        api<{ purchases: Purchase[] }>(`/api/tenant/stores/${store.id}/purchases`),
        canProducts ? api<{ products: Product[] }>('/api/tenant/products') : Promise.resolve({ products: [] as Product[] }),
        canSuppliers ? api<{ suppliers: Supplier[] }>('/api/tenant/suppliers') : Promise.resolve({ suppliers: [] as Supplier[] }),
      ]);
      setPurchases(purchaseData.purchases);
      setProducts(productData.products.filter((product) => product.isActive && product.itemType === 'goods'));
      setSuppliers(supplierData.suppliers.filter((supplier) => supplier.isActive));
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  function resetForm() {
    setSupplierId(''); setPurchaseDate(jakartaDateString()); setDueDate(jakartaDateString(new Date(Date.now() + 14 * 86400000)));
    setNote(''); setRows([{ productId: '', unitId: '', qty: '', unitCost: '' }]);
    setIdempotencyKey(newKey('po'));
  }

  function updateRow(index: number, patch: Partial<(typeof rows)[number]>) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function chooseProduct(index: number, productId: string) {
    const product = products.find((item) => item.id === productId);
    const defaultUnit = product?.units.find((unit) => unit.isDefault) ?? product?.units[0];
    updateRow(index, { productId, unitId: defaultUnit?.id ?? '' });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!supplierId) { setError('Pilih pemasok terlebih dahulu.'); return; }
    if (dueDate < purchaseDate) { setError('Tanggal jatuh tempo tidak boleh sebelum tanggal pembelian.'); return; }
    const items: { productId: string; productUnitId: string; qtyMilli: number; unitCost: number }[] = [];
    for (const [index, row] of rows.entries()) {
      if (!row.productId || !row.unitId) { setError(`Baris ${index + 1}: pilih barang dan satuan.`); return; }
      const qtyMilli = parseQtyInput(row.qty);
      if (!qtyMilli) { setError(`Baris ${index + 1}: jumlah harus lebih dari nol, maksimal 3 desimal.`); return; }
      const unitCost = parseRupiahInput(row.unitCost);
      if (unitCost === null) { setError(`Baris ${index + 1}: harga beli harus angka Rupiah yang valid, misalnya 60000.`); return; }
      if (items.some((item) => item.productUnitId === row.unitId)) { setError('Satuan barang yang sama muncul di lebih dari satu baris.'); return; }
      items.push({ productId: row.productId, productUnitId: row.unitId, qtyMilli, unitCost });
    }
    if (items.length === 0) { setError('Daftar barang pembelian masih kosong.'); return; }
    setBusy(true);
    try {
      const result = await api<{ purchase: Purchase }>(`/api/tenant/stores/${store.id}/purchases`, {
        method: 'POST',
        body: { idempotencyKey, supplierId, purchaseDate, dueDate, note: note.trim() || null, items },
      });
      resetForm();
      navigate(`${storeBase}/purchases/${result.purchase.id}`);
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  if (!canView) return <><PageTitle>Pembelian — {store.name}</PageTitle><ErrorBox>{error ?? 'Anda tidak memiliki izin melihat pembelian.'}</ErrorBox></>;
  return (
    <>
      <PageTitle>Pembelian — {store.name}</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      {canManage && (
        <fieldset>
          <legend>Buat Pesanan Pembelian</legend>
          {(!canSuppliers || !canProducts) && (
            <div className="info">Profil Anda juga perlu izin melihat pemasok dan katalog untuk membuat pembelian.{!canSuppliers ? ' Data pemasok belum dapat dibaca.' : ''}{!canProducts ? ' Data katalog belum dapat dibaca.' : ''}</div>
          )}
          <form onSubmit={submit}>
            <Field label="Pemasok">
              <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required>
                <option value="">Pilih pemasok</option>
                {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
              </select>
            </Field>{' '}
            <Field label="Tanggal pembelian"><input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} required /></Field>{' '}
            <Field label="Tanggal jatuh tempo"><input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required /></Field>{' '}
            <Field label="Catatan pembelian (opsional)"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
            <h3>Barang Dibeli</h3>
            {rows.map((row, index) => {
              const product = products.find((item) => item.id === row.productId);
              return (
                <fieldset key={index}>
                  <legend>Baris {index + 1}</legend>
                  <Field label="Barang">
                    <select value={row.productId} onChange={(e) => chooseProduct(index, e.target.value)} required>
                      <option value="">Pilih barang</option>
                      {products.map((item) => <option key={item.id} value={item.id}>{item.sku} — {item.name}</option>)}
                    </select>
                  </Field>{' '}
                  <Field label="Satuan beli">
                    <select value={row.unitId} onChange={(e) => updateRow(index, { unitId: e.target.value })} required>
                      <option value="">Pilih satuan</option>
                      {product?.units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
                    </select>
                  </Field>{' '}
                  <Field label="Jumlah"><input type="number" min="0.001" step="0.001" value={row.qty} onChange={(e) => updateRow(index, { qty: e.target.value })} required /></Field>{' '}
                  <Field label="Harga beli per satuan (Rp)"><input inputMode="numeric" value={row.unitCost} onChange={(e) => updateRow(index, { unitCost: e.target.value })} required /></Field>{' '}
                  {rows.length > 1 && <button type="button" onClick={() => setRows((current) => current.filter((_, i) => i !== index))}>Hapus Baris</button>}
                </fieldset>
              );
            })}
            <p><button type="button" onClick={() => setRows((current) => [...current, { productId: '', unitId: '', qty: '', unitCost: '' }])}>+ Tambah baris barang</button></p>
            <div className="form-actions">
              <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Simpan Pesanan Pembelian'}</button>
            </div>
          </form>
        </fieldset>
      )}
      <h2>Daftar Pembelian</h2>
      {purchases.length === 0 ? <p>Belum ada pembelian.</p> : (
        <table>
          <thead><tr><th>Nomor</th><th>Pemasok</th><th>Tanggal</th><th>Jatuh tempo</th><th>Status</th><th>Total</th><th>Diterima</th><th>Sudah dibayar</th><th>Sisa utang</th><th>Aksi</th></tr></thead>
          <tbody>
            {purchases.map((purchase) => (
              <tr key={purchase.id}>
                <td>{purchase.purchaseNo}</td><td>{purchase.supplierName}</td>
                <td>{formatDateOnly(purchase.purchaseDate)}</td><td>{formatDateOnly(purchase.dueDate)}</td>
                <td>{statusLabel(purchase.status)}</td>
                <td className="num">{formatRupiah(purchase.total)}</td>
                <td className="num">{formatRupiah(purchase.receivedTotal)}</td>
                <td className="num">{formatRupiah(purchase.paidAmount)}</td>
                <td className="num">{formatRupiah(purchase.remaining)}</td>
                <td><Link to={`${storeBase}/purchases/${purchase.id}`}>Buka</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

export function PurchaseDetailPage() {
  const { session, store, storeBase } = useStoreCtx();
  const { purchaseId } = useParams();
  const p = session.user.permissions;
  const canManage = can(p, 'store.purchases.manage');
  const canPay = can(p, 'store.payables.pay');
  const canReturn = can(p, 'store.purchases.return');
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [receiveQty, setReceiveQty] = useState<Record<string, string>>({});
  const [receiveNote, setReceiveNote] = useState('');
  const [receiveKey, setReceiveKey] = useState(() => newKey('grn'));
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'cash' | 'transfer' | 'qris' | 'other'>('cash');
  const [payNote, setPayNote] = useState('');
  const [payKey, setPayKey] = useState(() => newKey('pay'));
  const [returnQty, setReturnQty] = useState<Record<string, string>>({});
  const [returnReason, setReturnReason] = useState('');
  const [returnKey, setReturnKey] = useState(() => newKey('pr'));

  async function load() {
    setLoading(true); setError(null);
    try {
      const data = await api<{ purchase: Purchase }>(`/api/tenant/stores/${store.id}/purchases/${purchaseId}`);
      setPurchase(data.purchase);
      setAmount(String(data.purchase.remaining));
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [purchaseId]);

  function fillRemaining() {
    if (!purchase) return;
    const next: Record<string, string> = {};
    for (const item of purchase.items) {
      const remaining = item.qtyMilli - item.qtyReceivedMilli;
      next[item.id] = remaining > 0 ? qtyToInput(remaining) : '';
    }
    setReceiveQty(next);
  }

  async function submitReceive(event: FormEvent) {
    event.preventDefault();
    if (!purchase) return;
    setError(null); setMessage(null);
    const items: { itemId: string; qtyMilli: number }[] = [];
    for (const item of purchase.items) {
      const text = receiveQty[item.id]?.trim() ?? '';
      if (!text) continue;
      const qtyMilli = parseQtyInput(text);
      if (!qtyMilli) { setError(`Jumlah diterima untuk ${item.productName} tidak valid.`); return; }
      items.push({ itemId: item.id, qtyMilli });
    }
    if (items.length === 0) { setError('Isi jumlah yang diterima untuk minimal satu barang.'); return; }
    setBusy(true);
    try {
      const data = await api<{ purchase: Purchase }>(`/api/tenant/stores/${store.id}/purchases/${purchase.id}/receive`, {
        method: 'POST', body: { idempotencyKey: receiveKey, note: receiveNote.trim() || null, items },
      });
      setPurchase(data.purchase);
      setReceiveQty({}); setReceiveNote(''); setReceiveKey(newKey('grn'));
      setAmount(String(data.purchase.remaining));
      setMessage('Penerimaan barang berhasil dicatat. Stok toko sudah diperbarui.');
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function submitPayment(event: FormEvent) {
    event.preventDefault();
    if (!purchase) return;
    setError(null); setMessage(null);
    const value = parseRupiahInput(amount);
    if (value === null || value <= 0) { setError('Nominal pembayaran harus angka Rupiah lebih dari nol.'); return; }
    if (value > purchase.remaining) { setError(`Nominal melebihi sisa utang sebesar ${formatRupiah(purchase.remaining)}.`); return; }
    setBusy(true);
    try {
      const data = await api<{ purchase: Purchase }>(`/api/tenant/stores/${store.id}/purchases/${purchase.id}/payments`, {
        method: 'POST', body: { idempotencyKey: payKey, amount: value, method, note: payNote.trim() || null },
      });
      setPurchase(data.purchase);
      setAmount(String(data.purchase.remaining)); setPayNote(''); setPayKey(newKey('pay'));
      setMessage('Pembayaran utang pemasok berhasil dicatat.');
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function submitReturn(event: FormEvent) {
    event.preventDefault();
    if (!purchase) return;
    setError(null); setMessage(null);
    const items: { purchaseItemId: string; qtyMilli: number }[] = [];
    for (const item of purchase.items) {
      const text = returnQty[item.id]?.trim() ?? '';
      if (!text) continue;
      const qtyMilli = parseQtyInput(text);
      if (!qtyMilli) { setError(`Jumlah retur ${item.productName} tidak valid.`); return; }
      items.push({ purchaseItemId: item.id, qtyMilli });
    }
    if (items.length === 0) { setError('Isi jumlah retur untuk minimal satu barang.'); return; }
    if (returnReason.trim().length < 3) { setError('Alasan retur pembelian wajib diisi minimal 3 karakter.'); return; }
    setBusy(true);
    try {
      await api(`/api/tenant/stores/${store.id}/purchases/${purchase.id}/returns`, {
        method: 'POST', body: { idempotencyKey: returnKey, reason: returnReason.trim(), items },
      });
      setReturnQty({}); setReturnReason(''); setReturnKey(newKey('pr'));
      setMessage('Retur pembelian berhasil dicatat. Stok dan utang pemasok sudah diperbarui.');
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  if (!purchase) return <><PageTitle>Detail Pembelian</PageTitle><ErrorBox>{error ?? 'Pembelian tidak ditemukan.'}</ErrorBox><p><Link to={`${storeBase}/purchases`}>← Daftar Pembelian</Link></p></>;
  const itemNames = new Map(purchase.items.map((item) => [item.id, item]));
  const hasRemainingItems = purchase.items.some((item) => item.qtyMilli > item.qtyReceivedMilli);
  return (
    <>
      <PageTitle>{purchase.purchaseNo}</PageTitle>
      <p><Link to={`${storeBase}/purchases`}>← Daftar Pembelian</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      <table>
        <tbody>
          <tr><th>Pemasok</th><td>{purchase.supplierName}</td></tr>
          <tr><th>Tanggal pembelian</th><td>{formatDateOnly(purchase.purchaseDate)}</td></tr>
          <tr><th>Jatuh tempo</th><td>{formatDateOnly(purchase.dueDate)}</td></tr>
          <tr><th>Status</th><td>{statusLabel(purchase.status)}</td></tr>
          <tr><th>Total pesanan</th><td className="num">{formatRupiah(purchase.total)}</td></tr>
          <tr><th>Sudah diterima</th><td className="num">{formatRupiah(purchase.receivedTotal)}</td></tr>
          {purchase.returnedTotal > 0 && <tr><th>Nilai retur pembelian</th><td className="num">{formatRupiah(purchase.returnedTotal)}</td></tr>}
          <tr><th>Sudah dibayar</th><td className="num">{formatRupiah(purchase.paidAmount)}</td></tr>
          <tr><th>Sisa utang</th><td className="num">{formatRupiah(purchase.remaining)}</td></tr>
          <tr><th>Catatan</th><td>{purchase.note ?? '-'}</td></tr>
          <tr><th>Dibuat oleh</th><td>{purchase.createdByName}</td></tr>
        </tbody>
      </table>

      <h2>Barang</h2>
      <table>
        <thead><tr><th>Barang</th><th>Dipesan</th><th>Diterima</th><th>Diretur</th><th>Sisa</th><th>Harga beli</th><th>Total pesanan</th></tr></thead>
        <tbody>
          {purchase.items.map((item) => (
            <tr key={item.id}>
              <td>{item.productName}<br /><span className="muted">{item.sku} · {item.unitName}{item.baseUnit ? ` (1 = ${formatQty(item.conversionFactorMilli)} ${item.baseUnit})` : ''}</span></td>
              <td>{formatQty(item.qtyMilli)} {item.unitName}</td>
              <td>{formatQty(item.qtyReceivedMilli)} {item.unitName}</td>
              <td>{formatQty(item.qtyReturnedMilli)} {item.unitName}</td>
              <td>{formatQty(item.qtyMilli - item.qtyReceivedMilli)} {item.unitName}</td>
              <td className="num">{formatRupiah(item.unitCost)}</td>
              <td className="num">{formatRupiah(item.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {canManage && hasRemainingItems && purchase.status !== 'cancelled' && (
        <fieldset>
          <legend>Terima Barang</legend>
          <p className="muted">Boleh diterima sebagian. Jumlah kosong dilewati. Stok dan utang diakui dari jumlah yang diterima.</p>
          <form onSubmit={submitReceive}>
            {purchase.items.filter((item) => item.qtyMilli > item.qtyReceivedMilli).map((item) => (
              <div key={item.id}>
                <strong>{item.productName}</strong> ({item.unitName}) — sisa {formatQty(item.qtyMilli - item.qtyReceivedMilli)} {' '}
                <Field label={`Jumlah diterima ${item.productName}`}>
                  <input type="number" min="0.001" step="0.001" value={receiveQty[item.id] ?? ''} onChange={(e) => setReceiveQty((current) => ({ ...current, [item.id]: e.target.value }))} />
                </Field>
              </div>
            ))}
            <p><button type="button" onClick={fillRemaining}>Isi Semua Sisa</button>{' '}<button type="button" onClick={() => setReceiveQty({})}>Kosongkan</button></p>
            <Field label="Catatan penerimaan (opsional)"><input value={receiveNote} onChange={(e) => setReceiveNote(e.target.value)} maxLength={500} /></Field>{' '}
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Catat Penerimaan'}</button>
          </form>
        </fieldset>
      )}

      {canPay && purchase.remaining > 0 && (
        <fieldset>
          <legend>Bayar Utang Pemasok</legend>
          <form onSubmit={submitPayment}>
            <p>Sisa utang: <strong>{formatRupiah(purchase.remaining)}</strong></p>
            <Field label="Nominal pembayaran utang (Rp)"><input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>{' '}
            <Field label="Metode pembayaran utang">
              <select value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                <option value="cash">Tunai</option><option value="transfer">Transfer</option><option value="qris">QRIS</option><option value="other">Lainnya</option>
              </select>
            </Field>{' '}
            <Field label="Catatan pembayaran utang (opsional)"><input value={payNote} onChange={(e) => setPayNote(e.target.value)} maxLength={500} /></Field>{' '}
            <br /><button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Catat Pembayaran Utang'}</button>
          </form>
        </fieldset>
      )}

      {canReturn && purchase.items.some((item) => item.qtyReceivedMilli - item.qtyReturnedMilli > 0) && (
        <fieldset>
          <legend>Retur ke Pemasok</legend>
          <p className="muted">Kuantitas tidak boleh melebihi barang yang sudah diterima dan belum diretur. Stok toko harus mencukupi; barang yang sudah terjual tidak bisa diretur ke pemasok. Nilai retur mengurangi utang, dan kelebihannya menjadi kredit pemasok.</p>
          <form onSubmit={submitReturn}>
            {purchase.items.filter((item) => item.qtyReceivedMilli - item.qtyReturnedMilli > 0).map((item) => (
              <div key={item.id}>
                <strong>{item.productName}</strong> ({item.unitName}) — tersisa {formatQty(item.qtyReceivedMilli - item.qtyReturnedMilli)} {item.unitName} yang dapat diretur {' '}
                <Field label={`Jumlah retur pembelian ${item.productName}`}>
                  <input type="number" min="0.001" step="0.001" value={returnQty[item.id] ?? ''} onChange={(e) => setReturnQty((current) => ({ ...current, [item.id]: e.target.value }))} />
                </Field>
              </div>
            ))}
            <Field label="Alasan retur pembelian"><input value={returnReason} onChange={(e) => setReturnReason(e.target.value)} required maxLength={500} /></Field>{' '}
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Catat Retur Pembelian'}</button>
          </form>
        </fieldset>
      )}

      {purchase.receipts.length > 0 && (
        <>
          <h2>Riwayat Penerimaan</h2>
          {purchase.receipts.map((receipt) => (
            <div key={receipt.id}>
              <p><strong>{receipt.receiptNo}</strong> — {formatDateTime(receipt.createdAt)} oleh {receipt.createdByName}{receipt.note ? ` — ${receipt.note}` : ''}</p>
              <ul>
                {receipt.items.map((item) => {
                  const purchaseItem = itemNames.get(item.purchaseItemId);
                  return <li key={item.id}>{purchaseItem?.productName ?? item.purchaseItemId}: {formatQty(item.qtyMilli)} {purchaseItem?.unitName ?? ''} × {formatRupiah(item.unitCost)} = {formatRupiah(item.lineTotal)}</li>;
                })}
              </ul>
            </div>
          ))}
        </>
      )}
      {purchase.payments.length > 0 && (
        <>
          <h2>Riwayat Pembayaran Utang</h2>
          <table>
            <thead><tr><th>Waktu</th><th>Metode</th><th>Nominal</th><th>Catatan</th><th>Dibayar oleh</th></tr></thead>
            <tbody>
              {purchase.payments.map((payment) => (
                <tr key={payment.id}><td>{formatDateTime(payment.createdAt)}</td><td>{payment.method}</td><td className="num">{formatRupiah(payment.amount)}</td><td>{payment.note ?? '-'}</td><td>{payment.paidByName}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {purchase.returns.length > 0 && (
        <>
          <h2>Riwayat Retur Pembelian</h2>
          {purchase.returns.map((ret) => (
            <div key={ret.id}>
              <p><strong>{ret.returnNo}</strong> — {formatDateTime(ret.createdAt)} oleh {ret.createdByName} — {ret.reason}</p>
              <ul>
                {ret.items.map((item, index) => {
                  const purchaseItem = itemNames.get(item.purchaseItemId);
                  return <li key={index}>{purchaseItem?.productName ?? item.purchaseItemId}: {formatQty(item.qtyMilli)} {purchaseItem?.unitName ?? ''} × {formatRupiah(item.unitCost)} = {formatRupiah(item.lineTotal)}</li>;
                })}
              </ul>
              <p>Nilai retur: {formatRupiah(ret.total)}{ret.supplierCreditAmount > 0 ? ` · Kredit pemasok: ${formatRupiah(ret.supplierCreditAmount)}` : ''}</p>
            </div>
          ))}
        </>
      )}
    </>
  );
}
