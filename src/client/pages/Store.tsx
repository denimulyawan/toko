import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import type { SessionStore } from '../types';
import { can } from '../types';
import {
  calculateLine,
  formatDateOnly,
  formatDateTime,
  formatQty,
  formatRupiah,
  jakartaDateString,
  parseQtyInput,
  parseRupiahInput,
} from '../../shared/domain';
import { api, errorText, newKey } from '../lib/api';
import { ErrorBox, Field, Loading, MoneyInput, PageTitle } from '../components';
import { useTenantCtx } from './Tenant';

type TenantCtx = ReturnType<typeof useTenantCtx>;
type StoreCtx = TenantCtx & { store: SessionStore; storeBase: string };
export function useStoreCtx() {
  return useOutletContext<StoreCtx>();
}

export function StoreLayout() {
  const tenant = useTenantCtx();
  const { storeId } = useParams();
  const store = tenant.session.stores.find((item) => item.id === storeId);
  if (!store) return <ErrorBox>Toko tidak ditemukan atau tidak termasuk akses profil Anda.</ErrorBox>;
  if (!store.isActive) {
    return (
      <>
        <ErrorBox>Toko ini nonaktif. Aktifkan kembali melalui Kelola Toko untuk membuka operasional.</ErrorBox>
        <p><Link to={tenant.basePath}>← Ruang Manajemen Tenant</Link></p>
      </>
    );
  }
  const p = tenant.session.user.permissions;
  const storeBase = `${tenant.basePath}/stores/${store.id}`;
  const canStock = can(p, 'store.stock.view');
  const canSales = can(p, 'store.sales.create') || can(p, 'store.sales.credit') || can(p, 'store.sales.view');
  const canReceivables = can(p, 'store.receivables.view');
  const canPurchases = can(p, 'store.purchases.view');
  const canReports = can(p, 'store.reports.view');
  const canCash = can(p, 'store.cash.view');
  const canTransfers = can(p, 'store.stock.view');
  const canDeliveries = can(p, 'store.delivery.view');
  return (
    <>
      <p>
        <strong>{store.name}</strong> ({store.code}) <span className="muted">— Ruang Toko</span>{' '}
        <Link to={tenant.basePath}>← Manajemen Tenant</Link>
      </p>
      <nav>
        <NavLink to={storeBase} end>Ringkasan</NavLink>
        {canSales && <NavLink to={`${storeBase}/pos`}>Kasir</NavLink>}
        {canStock && <NavLink to={`${storeBase}/stock`}>Stok</NavLink>}
        {canTransfers && <NavLink to={`${storeBase}/transfers`}>Transfer</NavLink>}
        {canReceivables && <NavLink to={`${storeBase}/receivables`}>Piutang</NavLink>}
        {canPurchases && <NavLink to={`${storeBase}/purchases`}>Pembelian</NavLink>}
        {canReports && <NavLink to={`${storeBase}/reports`}>Laporan</NavLink>}
        {canCash && <NavLink to={`${storeBase}/cash`}>Kas &amp; Shift</NavLink>}
        {canDeliveries && <NavLink to={`${storeBase}/deliveries`}>Pengiriman</NavLink>}
      </nav>
      <Outlet context={{ ...tenant, store, storeBase } satisfies StoreCtx} />
    </>
  );
}

export function StoreHomePage() {
  const { session, store, storeBase } = useStoreCtx();
  const p = session.user.permissions;
  const links: { to: string; label: string; show: boolean }[] = [
    { to: `${storeBase}/pos`, label: 'Kasir / Penjualan', show: can(p, 'store.sales.create') || can(p, 'store.sales.credit') || can(p, 'store.sales.view') },
    { to: `${storeBase}/stock`, label: 'Stok Toko', show: can(p, 'store.stock.view') },
    { to: `${storeBase}/receivables`, label: 'Piutang Pelanggan', show: can(p, 'store.receivables.view') },
    { to: `${storeBase}/purchases`, label: 'Pembelian & Utang Pemasok', show: can(p, 'store.purchases.view') },
    { to: `${storeBase}/reports`, label: 'Laporan Toko', show: can(p, 'store.reports.view') },
    { to: `${storeBase}/cash`, label: 'Kas & Shift', show: can(p, 'store.cash.view') },
    { to: `${storeBase}/transfers`, label: 'Transfer Stok Antar-Toko', show: can(p, 'store.stock.view') },
    { to: `${storeBase}/deliveries`, label: 'Pengiriman Barang', show: can(p, 'store.delivery.view') },
  ];
  return (
    <>
      <PageTitle>{store.name}</PageTitle>
      <table>
        <tbody>
          <tr><th>Kode toko</th><td>{store.code}</td></tr>
          <tr><th>Alamat</th><td>{store.address ?? '-'}</td></tr>
          <tr><th>Telepon</th><td>{store.phone ?? '-'}</td></tr>
          <tr><th>Profil Anda</th><td>{session.user.profileName}</td></tr>
        </tbody>
      </table>
      <h2>Menu Toko</h2>
      {links.some((link) => link.show) ? (
        <ul>
          {links.filter((link) => link.show).map((link) => <li key={link.to}><Link to={link.to}>{link.label}</Link></li>)}
        </ul>
      ) : (
        <p>Profil Anda belum memiliki izin operasional untuk toko ini.</p>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Stock

type Stock = {
  productId: string;
  sku: string;
  name: string;
  category: string | null;
  baseUnit: string;
  qtyMilli: number;
  minStockMilli: number;
  isLow: boolean;
};

function parseSignedQty(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed.startsWith('-')) {
    const parsed = parseQtyInput(trimmed.slice(1));
    return parsed === null ? null : -parsed;
  }
  return parseQtyInput(trimmed);
}

export function StockPage() {
  const { session, store, basePath } = useStoreCtx();
  const p = session.user.permissions;
  const canView = can(p, 'store.stock.view');
  const canOpening = can(p, 'store.stock.opening');
  const canAdjust = can(p, 'store.stock.adjust');
  const canOpname = can(p, 'store.stock.opname');
  const [stocks, setStocks] = useState<Stock[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<'opening' | 'adjust' | 'opname'>(canOpening ? 'opening' : canAdjust ? 'adjust' : 'opname');
  const [stockProductId, setStockProductId] = useState('');
  const [stockQty, setStockQty] = useState('');
  const [stockNote, setStockNote] = useState('');
  const [stockKey, setStockKey] = useState(() => newKey('opname'));

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat stok.');
      const data = await api<{ stocks: Stock[] }>(`/api/tenant/stores/${store.id}/stocks`);
      setStocks(data.stocks);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function submitStock(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null); setMessage(null);
    try {
      if (!stockProductId) throw new Error('Pilih barang terlebih dahulu.');
      if (action === 'opening') {
        const qtyMilli = parseQtyInput(stockQty);
        if (!qtyMilli) throw new Error('Jumlah stok awal tidak valid. Gunakan angka lebih dari nol, maksimal 3 desimal.');
        await api(`/api/tenant/stores/${store.id}/stocks/opening`, { method: 'POST', body: { productId: stockProductId, qtyMilli, note: stockNote.trim() || null } });
        setMessage('Stok awal berhasil dicatat.');
      } else if (action === 'adjust') {
        const qtyMilli = parseSignedQty(stockQty);
        if (!qtyMilli) throw new Error('Jumlah penyesuaian tidak valid dan tidak boleh nol.');
        if (stockNote.trim().length < 3) throw new Error('Catatan alasan penyesuaian wajib diisi minimal 3 karakter.');
        await api(`/api/tenant/stores/${store.id}/stocks/adjust`, { method: 'POST', body: { productId: stockProductId, qtyMilli, note: stockNote.trim() } });
        setMessage('Penyesuaian stok berhasil dicatat.');
      } else {
        const countedQtyMilli = parseQtyInput(stockQty);
        if (countedQtyMilli === null) throw new Error('Jumlah hitung fisik tidak valid. Isi angka tidak negatif, maksimal 3 desimal.');
        if (stockNote.trim().length < 3) throw new Error('Catatan alasan opname wajib diisi minimal 3 karakter.');
        const result = await api<{ differenceMilli: number; qtyMilli: number }>(`/api/tenant/stores/${store.id}/stocks/opname`, {
          method: 'POST', body: { idempotencyKey: stockKey, productId: stockProductId, countedQtyMilli, note: stockNote.trim() },
        });
        setMessage(`Opname tercatat. Selisih ${formatQty(result.differenceMilli)} satuan dasar; stok sekarang ${formatQty(result.qtyMilli)}.`);
        setStockKey(newKey('opname'));
      }
      setStockProductId(''); setStockQty(''); setStockNote('');
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  if (!canView) return <ErrorBox>{error ?? 'Anda tidak memiliki izin melihat stok.'}</ErrorBox>;
  return (
    <>
      <PageTitle>Stok — {store.name}</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      {stocks.length === 0 ? <p>Belum ada barang stok di katalog.</p> : (
        <table>
          <thead><tr><th>Barang</th><th>Stok saat ini</th><th>Keterangan</th></tr></thead>
          <tbody>
            {stocks.map((row) => (
              <tr key={row.productId}>
                <td>{row.name}<br /><span className="muted">{row.sku}</span></td>
                <td className="num">{formatQty(row.qtyMilli)} {row.baseUnit}</td>
                <td>{row.isLow ? 'Menipis' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {(canOpening || canAdjust || canOpname) && (
        <fieldset>
          <legend>Catat Perubahan Stok</legend>
          <p className="muted">Pilih satu tindakan. Stok awal hanya untuk pertama kali; opname untuk hasil hitung fisik; penyesuaian untuk tambah/kurangi biasa.</p>
          <form onSubmit={submitStock}>
            <Field label="Tindakan stok">
              <select value={action} onChange={(e) => { setAction(e.target.value as typeof action); setStockQty(''); setStockNote(''); setError(null); setMessage(null); }}>
                {canOpening && <option value="opening">Stok awal — catat pertama kali</option>}
                {canAdjust && <option value="adjust">Penyesuaian stok — tambah/kurangi</option>}
                {canOpname && <option value="opname">Stok opname — isi jumlah fisik</option>}
              </select>
            </Field>{' '}
            <Field label="Barang">
              <select value={stockProductId} onChange={(e) => setStockProductId(e.target.value)} required>
                <option value="">Pilih barang</option>
                {stocks.map((row) => <option key={row.productId} value={row.productId}>{row.name} — stok {formatQty(row.qtyMilli)} {row.baseUnit}</option>)}
              </select>
            </Field>{' '}
            <Field label={action === 'opening' ? 'Jumlah stok awal (satuan dasar)' : action === 'adjust' ? 'Tambah/kurangi stok (contoh -2.5; satuan dasar)' : 'Jumlah fisik hasil hitung (satuan dasar)'}>
              <input type="number" step="0.001" min={action === 'adjust' ? undefined : 0} value={stockQty} onChange={(e) => setStockQty(e.target.value)} required />
            </Field>{' '}
            <Field label={action === 'opening' ? 'Catatan stok awal (opsional)' : action === 'adjust' ? 'Alasan penyesuaian' : 'Alasan opname'}>
              <input value={stockNote} onChange={(e) => setStockNote(e.target.value)} required={action !== 'opening'} maxLength={300} />
            </Field>{' '}
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : action === 'opening' ? 'Catat Stok Awal' : action === 'adjust' ? 'Catat Penyesuaian' : 'Catat Opname'}</button>
          </form>
        </fieldset>
      )}

      <p><Link to={basePath}>← Ruang Manajemen Tenant</Link></p>
    </>
  );
}

// ---------------------------------------------------------------- POS

type ProductUnit = { id: string; name: string; conversionFactorMilli: number; isDefault: boolean; sellPrice: number };
type PosProduct = { id: string; sku: string; name: string; itemType: 'goods' | 'service'; baseUnit: string | null; isActive: boolean; units: ProductUnit[] };
type PosCustomer = { id: string; name: string; isActive: boolean };
type CartLine = { productId: string; productUnitId: string; qtyMilli: number };

export function PosPage() {
  const { session, store, storeBase } = useStoreCtx();
  const navigate = useNavigate();
  const p = session.user.permissions;
  const canCash = can(p, 'store.sales.create');
  const canCredit = can(p, 'store.sales.credit');
  const canStock = can(p, 'store.stock.view');
  const canProducts = can(p, 'tenant.catalog.view');
  const canCustomers = can(p, 'tenant.customers.view');
  const canDiscount = can(p, 'store.sales.discount');
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [customers, setCustomers] = useState<PosCustomer[]>([]);
  const [stockMap, setStockMap] = useState<Map<string, number>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [qtyInputs, setQtyInputs] = useState<Record<string, string>>({});
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [saleType, setSaleType] = useState<'cash' | 'credit'>(canCash ? 'cash' : 'credit');
  const [cashReceived, setCashReceived] = useState('');
  const [discount, setDiscount] = useState('');
  const [downPayment, setDownPayment] = useState('');
  const [dueDate, setDueDate] = useState(jakartaDateString(new Date(Date.now() + 14 * 86400000)));
  const [idempotencyKey, setIdempotencyKey] = useState(() => newKey('sale'));

  useEffect(() => {
    let active = true;
    setLoading(true); setError(null);
    Promise.all([
      canProducts ? api<{ products: PosProduct[] }>('/api/tenant/products') : Promise.resolve({ products: [] }),
      canCustomers ? api<{ customers: PosCustomer[] }>('/api/tenant/customers') : Promise.resolve({ customers: [] }),
      canStock ? api<{ stocks: { productId: string; qtyMilli: number }[] }>(`/api/tenant/stores/${store.id}/stocks`) : Promise.resolve({ stocks: [] }),
    ])
      .then(([productData, customerData, stockData]) => {
        if (!active) return;
        setProducts(productData.products.filter((product) => product.isActive));
        setCustomers(customerData.customers.filter((customer) => customer.isActive));
        setStockMap(new Map(stockData.stocks.map((row) => [row.productId, row.qtyMilli])));
      })
      .catch((err: unknown) => { if (active) setError(errorText(err)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const selectedCustomer = customers.find((customer) => customer.id === customerId) ?? null;
  const visibleProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return products;
    return products.filter((product) => product.name.toLowerCase().includes(term) || product.sku.toLowerCase().includes(term));
  }, [products, search]);

  const cartDetails = cart.map((line) => {
    const product = products.find((item) => item.id === line.productId);
    const unit = product?.units.find((item) => item.id === line.productUnitId);
    if (!product || !unit) return null;
    const unitPrice = unit.sellPrice;
    let calc = { qtyBaseMilli: 0, lineTotal: 0 };
    try { calc = calculateLine(line.qtyMilli, unit.conversionFactorMilli, unitPrice); } catch { return null; }
    return { ...line, product, unit, unitPrice, ...calc };
  }).filter((row): row is NonNullable<typeof row> => row !== null);
  const grossTotal = cartDetails.reduce((sum, row) => sum + row.lineTotal, 0);
  const discountValue = discount.trim() === '' ? 0 : parseRupiahInput(discount);
  const appliedDiscount = discountValue !== null && discountValue <= grossTotal ? discountValue : 0;
  const total = grossTotal - appliedDiscount;

  function resolveUnit(product: PosProduct, unit: ProductUnit): number {
    if (unit.sellPrice <= 0) throw new Error(`Harga jual ${product.name} satuan ${unit.name} belum diatur.`);
    return unit.sellPrice;
  }

  function addToCart(product: PosProduct, unit: ProductUnit) {
    setError(null);
    const qtyMilli = parseQtyInput(qtyInputs[unit.id] ?? '');
    if (!qtyMilli) { setError('Jumlah tidak valid. Gunakan angka lebih dari nol, maksimal 3 angka desimal.'); return; }
    try {
      const unitPrice = resolveUnit(product, unit);
      const calc = calculateLine(qtyMilli, unit.conversionFactorMilli, unitPrice);
      if (cart.some((line) => line.productId === product.id)) {
        setError('Barang ini sudah ada di keranjang. Hapus dulu barisnya untuk mengganti jumlah atau satuan.');
        return;
      }
      if (product.itemType === 'goods') {
        const available = stockMap.get(product.id) ?? 0;
        const allowNegative = can(p, 'store.stock.allow_negative');
        if (calc.qtyBaseMilli > available && !allowNegative) {
          setError(`Stok ${product.name} tidak cukup. Tersedia ${formatQty(available)} ${product.baseUnit ?? ''}.`);
          return;
        }
      }
      setCart((current) => [...current, { productId: product.id, productUnitId: unit.id, qtyMilli }]);
      setQtyInputs((current) => ({ ...current, [unit.id]: '' }));
    } catch (err) { setError(errorText(err)); }
  }

  function removeLine(productId: string) {
    setCart((current) => current.filter((line) => line.productId !== productId));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (cart.length === 0) { setError('Keranjang masih kosong.'); return; }
    if (!canCash && saleType === 'cash') { setError('Anda tidak memiliki izin penjualan tunai.'); return; }
    if (!canCredit && saleType === 'credit') { setError('Anda tidak memiliki izin penjualan bon.'); return; }
    if (saleType === 'credit' && !selectedCustomer) { setError('Pelanggan wajib dipilih untuk penjualan bon.'); return; }
    let cashValue: number | null = null;
    let dpValue: number | undefined;
    const body: Record<string, unknown> = {
      idempotencyKey,
      customerId: customerId || null,
      saleType,
      items: cart,
    };
    if (discount.trim()) {
      const discountAmount = parseRupiahInput(discount);
      if (discountAmount === null) { setError('Diskon tidak valid. Isi angka Rupiah.'); return; }
      if (discountAmount > grossTotal) { setError('Diskon tidak boleh melebihi subtotal belanja.'); return; }
      if (discountAmount > 0 && !canDiscount) { setError('Anda tidak memiliki izin memberi diskon.'); return; }
      body.discount = discountAmount;
    }
    if (saleType === 'cash') {
      cashValue = parseRupiahInput(cashReceived);
      if (cashValue === null) { setError('Uang diterima tidak valid. Isi angka Rupiah, misalnya 150000.'); return; }
      if (cashValue < total) { setError('Uang diterima kurang dari total belanja.'); return; }
      body.cashReceived = cashValue;
    } else {
      dpValue = downPayment.trim() === '' ? 0 : parseRupiahInput(downPayment) ?? -1;
      if (dpValue < 0) { setError('DP tidak valid. Kosongkan bila tanpa DP, atau isi angka Rupiah.'); return; }
      if (dpValue > total) { setError('DP tidak boleh melebihi total belanja.'); return; }
      if (!dueDate) { setError('Isi tanggal jatuh tempo.'); return; }
      body.downPayment = dpValue;
      body.dueDate = dueDate;
    }
    setBusy(true);
    try {
      const result = await api<{ sale: { id: string } }>(`/api/tenant/stores/${store.id}/sales`, { method: 'POST', body });
      setIdempotencyKey(newKey('sale'));
      setCart([]);
      setCashReceived('');
      setDownPayment('');
      setDiscount('');
      navigate(`${storeBase}/sales/${result.sale.id}`);
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  if (!canCash && !canCredit) {
    return <><PageTitle>Kasir — {store.name}</PageTitle><ErrorBox>Profil Anda tidak memiliki izin membuat penjualan.</ErrorBox></>;
  }
  return (
    <>
      <PageTitle>Kasir — {store.name}</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      {(!canProducts || !canStock || !canCustomers) && (
        <div className="info">
          Profil Anda perlu izin melihat katalog, stok toko, dan pelanggan agar kasir berfungsi penuh.
          {!canProducts ? ' Katalog belum dapat dibaca.' : ''}{!canStock ? ' Stok belum dapat dibaca.' : ''}{!canCustomers ? ' Pelanggan belum dapat dibaca.' : ''}
        </div>
      )}
      <form onSubmit={submit}>
        <div className="row">
          <div className="col">
            <h2>Barang</h2>
            <Field label="Cari nama atau kode barang"><input value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
            {visibleProducts.length === 0 ? <p>Belum ada barang aktif.</p> : visibleProducts.map((product) => (
              <fieldset key={product.id}>
                <legend>{product.name}{product.sku ? ` — ${product.sku}` : ''}</legend>
                {product.itemType === 'goods' && <p className="muted">Stok tersedia: {formatQty(stockMap.get(product.id) ?? 0)} {product.baseUnit}</p>}
                {product.itemType === 'service' && <p className="muted">Jasa — tanpa stok</p>}
                {product.units.map((unit) => {
                  return (
                    <div key={unit.id}>
                      <strong>{unit.name}</strong>{product.itemType === 'goods' ? ` (1 ${unit.name} = ${formatQty(unit.conversionFactorMilli)} ${product.baseUnit})` : ''} — {unit.sellPrice > 0 ? formatRupiah(unit.sellPrice) : 'harga jual belum diatur'}{' '}
                      <input type="number" min="0" step="0.001" style={{ width: 80 }} value={qtyInputs[unit.id] ?? ''} onChange={(e) => setQtyInputs((c) => ({ ...c, [unit.id]: e.target.value }))} aria-label={`Jumlah ${product.name} ${unit.name}`} />{' '}
                      <button type="button" onClick={() => addToCart(product, unit)}>Tambah</button>
                    </div>
                  );
                })}
              </fieldset>
            ))}
          </div>
          <div className="col">
            <h2>Keranjang</h2>
            {cartDetails.length === 0 ? <p>Keranjang kosong.</p> : (
              <table>
                <thead><tr><th>Barang</th><th>Jumlah</th><th>Harga</th><th>Subtotal</th><th /></tr></thead>
                <tbody>
                  {cartDetails.map((row) => (
                    <tr key={row.productUnitId}>
                      <td>{row.product.name}</td>
                      <td>{formatQty(row.qtyMilli)} {row.unit.name}</td>
                      <td className="num">{formatRupiah(row.unitPrice)}</td>
                      <td className="num">{formatRupiah(row.lineTotal)}</td>
                      <td><button type="button" className="danger" onClick={() => removeLine(row.productId)}>Hapus</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p>
              <Field label="Pelanggan (wajib untuk bon)">
                <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  <option value="">Umum / tanpa pelanggan</option>
                  {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
                </select>
              </Field>
            </p>
            <p>
              <label><input type="radio" name="saleType" value="cash" checked={saleType === 'cash'} disabled={!canCash} onChange={() => setSaleType('cash')} /> Tunai</label>{' '}
              <label><input type="radio" name="saleType" value="credit" checked={saleType === 'credit'} disabled={!canCredit} onChange={() => setSaleType('credit')} /> Bon</label>
            </p>
            {canDiscount && <p><Field label="Diskon (Rp, opsional)"><MoneyInput value={discount} onChange={(value) => setDiscount(value)} /></Field></p>}
            {saleType === 'cash' ? (
              <p>
                <Field label="Uang diterima (Rp)"><MoneyInput value={cashReceived} onChange={(value) => setCashReceived(value)} placeholder={`minimal ${total}`} /></Field>
                {parseRupiahInput(cashReceived) !== null && parseRupiahInput(cashReceived)! >= total && <span> Kembalian: {formatRupiah(parseRupiahInput(cashReceived)! - total)}</span>}
              </p>
            ) : (
              <p>
                <Field label="DP (Rp, boleh kosong)"><MoneyInput value={downPayment} onChange={(value) => setDownPayment(value)} /></Field>{' '}
                <Field label="Jatuh tempo"><input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
              </p>
            )}
            <p>Subtotal: {formatRupiah(grossTotal)}{discountValue !== null && discountValue > 0 ? ` − Diskon: ${formatRupiah(appliedDiscount)}` : ''}<br /><strong>Total: {formatRupiah(total)}</strong></p>
            <button type="submit" disabled={busy || cart.length === 0}>{busy ? 'Menyimpan...' : 'Simpan Penjualan'}</button>
          </div>
        </div>
      </form>
    </>
  );
}

// ---------------------------------------------------------------- Receipt

type SaleItem = {
  id: string;
  productName: string;
  sku: string;
  unitName: string;
  baseUnit: string | null;
  qtyMilli: number;
  unitPrice: number;
  lineTotal: number;
};
type SalePayment = {
  id: string;
  storeId: string;
  amount: number;
  method: string;
  note: string | null;
  receivedByName: string;
  createdAt: string;
};
type SaleDetail = {
  id: string;
  invoiceNo: string;
  storeId: string;
  storeName: string;
  cashierName: string;
  customerName: string | null;
  saleType: 'cash' | 'credit';
  subtotal: number;
  total: number;
  discount: number;
  paidAmount: number;
  returnedTotal: number;
  remaining: number;
  cashReceived: number | null;
  changeAmount: number;
  dueDate: string | null;
  status: string;
  createdAt: string;
  items: SaleItem[];
  payments: SalePayment[];
};

type SaleReturn = {
  id: string;
  returnNo: string;
  saleId: string;
  returnDate: string;
  reason: string;
  total: number;
  refundAmount: number;
  customerCreditAmount: number;
  createdByName: string;
  createdAt: string;
  items: { id: string; saleItemId: string; productName: string; unitName: string; qtyMilli: number; unitPrice: number; lineTotal: number; restock: boolean }[];
};

type DeliveryLite = {
  id: string;
  saleId: string;
  status: 'prepared' | 'in_transit' | 'partial' | 'received' | 'cancelled';
  items: { saleItemId: string; qtyMilli: number }[];
};

export function ReceiptPage() {
  const { session, store, basePath } = useStoreCtx();
  const { saleId } = useParams();
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [returns, setReturns] = useState<SaleReturn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [returnQty, setReturnQty] = useState<Record<string, string>>({});
  const [returnRestock, setReturnRestock] = useState<Record<string, boolean>>({});
  const [returnReason, setReturnReason] = useState('');
  const [returnKey, setReturnKey] = useState(() => newKey('ret'));
  const canReturn = can(session.user.permissions, 'store.sales.return');
  const canVoid = can(session.user.permissions, 'store.sales.void');
  const [voidReason, setVoidReason] = useState('');
  const [voidKey, setVoidKey] = useState(() => newKey('void'));
  const [deliveries, setDeliveries] = useState<DeliveryLite[]>([]);
  const canDeliver = can(session.user.permissions, 'store.delivery.manage');
  const canDeliveryView = can(session.user.permissions, 'store.delivery.view');
  const [deliveryForm, setDeliveryForm] = useState({ recipientName: '', recipientPhone: '', address: '', driverName: '', vehicle: '', note: '' });
  const [deliveryQty, setDeliveryQty] = useState<Record<string, string>>({});
  const [deliveryKey, setDeliveryKey] = useState(() => newKey('delivery'));

  async function fetchData() {
    const deliveryPromise = canDeliveryView
      ? api<{ deliveries: DeliveryLite[] }>(`/api/tenant/stores/${store.id}/deliveries`)
      : Promise.resolve({ deliveries: [] as DeliveryLite[] });
    const [saleData, returnData, deliveryData] = await Promise.all([
      api<{ sale: SaleDetail }>(`/api/tenant/stores/${store.id}/sales/${saleId}`),
      api<{ returns: SaleReturn[] }>(`/api/tenant/stores/${store.id}/sales/${saleId}/returns`),
      deliveryPromise,
    ]);
    setSale(saleData.sale);
    setReturns(returnData.returns);
    setDeliveries(deliveryData.deliveries.filter((delivery) => delivery.saleId === saleId));
    setError(null);
  }

  useEffect(() => {
    let active = true;
    fetchData()
      .catch((err: unknown) => { if (active) setError(errorText(err)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [store.id, saleId]);

  async function submitReturn(event: FormEvent) {
    event.preventDefault();
    setError(null); setMessage(null);
    const items: { saleItemId: string; qtyMilli: number; restock: boolean }[] = [];
    for (const item of sale?.items ?? []) {
      const text = returnQty[item.id]?.trim() ?? '';
      if (!text) continue;
      const qtyMilli = parseQtyInput(text);
      if (!qtyMilli) { setError(`Jumlah retur ${item.productName} tidak valid.`); return; }
      items.push({ saleItemId: item.id, qtyMilli, restock: returnRestock[item.id] !== false });
    }
    if (items.length === 0) { setError('Isi jumlah retur untuk minimal satu barang.'); return; }
    if (!returnReason.trim()) { setError('Alasan retur wajib diisi.'); return; }
    setBusy(true);
    try {
      const result = await api<{ return: SaleReturn }>(`/api/tenant/stores/${store.id}/sales/${saleId}/returns`, {
        method: 'POST', body: { idempotencyKey: returnKey, reason: returnReason.trim(), items },
      });
      const ret = result.return;
      let info = `Retur ${ret.returnNo} tersimpan.`;
      if (ret.refundAmount > 0) info += ` Pengurang kas: ${formatRupiah(ret.refundAmount)}.`;
      if (ret.customerCreditAmount > 0) info += ` Kelebihan retur ${formatRupiah(ret.customerCreditAmount)} menjadi kredit pelanggan.`;
      setMessage(info);
      setReturnQty({}); setReturnRestock({}); setReturnReason(''); setReturnKey(newKey('ret'));
      await fetchData();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function submitVoid(event: FormEvent) {
    event.preventDefault();
    if (!sale) return;
    if (!window.confirm(`Batalkan nota ${sale.invoiceNo}? Stok akan dikembalikan dan nota ditandai batal. Tindakan ini tidak menghapus nota.`)) return;
    setError(null); setMessage(null);
    if (voidReason.trim().length < 3) { setError('Alasan pembatalan wajib diisi minimal 3 karakter.'); return; }
    setBusy(true);
    try {
      const result = await api<{ voidNo?: string }>(`/api/tenant/stores/${store.id}/sales/${sale.id}/void`, {
        method: 'POST', body: { idempotencyKey: voidKey, reason: voidReason.trim() },
      });
      setMessage(`Nota ${sale.invoiceNo} berhasil dibatalkan${result.voidNo ? ` (${result.voidNo})` : ''}. Stok sudah dikembalikan.`);
      setVoidReason(''); setVoidKey(newKey('void'));
      await fetchData();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function submitDelivery(event: FormEvent) {
    event.preventDefault();
    if (!sale) return;
    setError(null); setMessage(null);
    if (deliveryForm.recipientName.trim().length < 2) { setError('Nama penerima wajib diisi.'); return; }
    if (deliveryForm.address.trim().length < 3) { setError('Alamat pengiriman wajib diisi.'); return; }
    if (deliveryForm.driverName.trim().length < 2) { setError('Nama pengemudi wajib diisi.'); return; }
    const items: { saleItemId: string; qtyMilli: number }[] = [];
    for (const item of sale.items) {
      const text = deliveryQty[item.id]?.trim() ?? '';
      if (!text) continue;
      const qtyMilli = parseQtyInput(text);
      if (!qtyMilli) { setError(`Jumlah kirim ${item.productName} tidak valid.`); return; }
      items.push({ saleItemId: item.id, qtyMilli });
    }
    if (items.length === 0) { setError('Isi jumlah kirim untuk minimal satu barang.'); return; }
    setBusy(true);
    try {
      const result = await api<{ delivery: { deliveryNo: string } }>(`/api/tenant/stores/${store.id}/deliveries`, {
        method: 'POST',
        body: {
          idempotencyKey: deliveryKey, saleId: sale.id,
          recipientName: deliveryForm.recipientName.trim(), recipientPhone: deliveryForm.recipientPhone.trim() || null,
          address: deliveryForm.address.trim(), driverName: deliveryForm.driverName.trim(),
          vehicle: deliveryForm.vehicle.trim() || null, note: deliveryForm.note.trim() || null, items,
        },
      });
      setMessage(`Pengiriman ${result.delivery.deliveryNo} dibuat berstatus Disiapkan. Buka menu Pengiriman untuk mengirim dan mencatat penerimaan.`);
      setDeliveryForm({ recipientName: '', recipientPhone: '', address: '', driverName: '', vehicle: '', note: '' });
      setDeliveryQty({}); setDeliveryKey(newKey('delivery'));
      await fetchData();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  const returnedByItem = new Map<string, number>();
  for (const ret of returns) {
    for (const item of ret.items) returnedByItem.set(item.saleItemId, (returnedByItem.get(item.saleItemId) ?? 0) + item.qtyMilli);
  }
  const plannedDeliveryByItem = new Map<string, number>();
  for (const delivery of deliveries) {
    if (delivery.status === 'cancelled') continue;
    for (const item of delivery.items) plannedDeliveryByItem.set(item.saleItemId, (plannedDeliveryByItem.get(item.saleItemId) ?? 0) + item.qtyMilli);
  }

  if (loading) return <Loading />;
  if (error) return <ErrorBox>{error}</ErrorBox>;
  if (!sale) return null;
  return (
    <>
      <div className="no-print">
        <p>
          <Link to={`${basePath}/stores/${store.id}/pos`}>← Kembali ke Kasir</Link>{' · '}
          <Link to={`${basePath}/stores/${store.id}`}>Ruang Toko</Link>{' · '}
          <button type="button" onClick={() => window.print()}>Cetak Nota</button>
        </p>
      </div>
      <PageTitle>Nota {sale.invoiceNo}</PageTitle>
      {sale.status === 'voided' && <div className="info">Nota ini sudah dibatalkan.</div>}
      {message && <div className="success no-print">{message}</div>}
      <p>
        <strong>{sale.storeName}</strong><br />
        Waktu: {formatDateTime(sale.createdAt)}<br />
        Kasir: {sale.cashierName}<br />
        Pelanggan: {sale.customerName ?? 'Umum'}<br />
        Jenis: {sale.saleType === 'cash' ? 'Tunai' : 'Bon'}
      </p>
      <table>
        <thead><tr><th>Barang</th><th>Jumlah</th><th>Harga satuan</th><th>Subtotal</th></tr></thead>
        <tbody>
          {sale.items.map((item) => (
            <tr key={item.id}>
              <td>{item.productName}<br /><span className="muted">{item.sku}</span></td>
              <td>{formatQty(item.qtyMilli)} {item.unitName}</td>
              <td className="num">{formatRupiah(item.unitPrice)}</td>
              <td className="num">{formatRupiah(item.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table>
        <tbody>
          <tr><th>Subtotal</th><td className="num">{formatRupiah(sale.subtotal)}</td></tr>
          {sale.discount > 0 && <tr><th>Diskon</th><td className="num">− {formatRupiah(sale.discount)}</td></tr>}
          <tr><th>Total</th><td className="num">{formatRupiah(sale.total)}</td></tr>
          {sale.returnedTotal > 0 && <tr><th>Nilai retur</th><td className="num">{formatRupiah(sale.returnedTotal)}</td></tr>}
          <tr><th>Sudah dibayar / DP</th><td className="num">{formatRupiah(sale.paidAmount)}</td></tr>
          {sale.saleType === 'cash' ? (
            <>
              <tr><th>Uang diterima</th><td className="num">{formatRupiah(sale.cashReceived ?? 0)}</td></tr>
              <tr><th>Kembalian</th><td className="num">{formatRupiah(sale.changeAmount)}</td></tr>
            </>
          ) : (
            <>
              <tr><th>Sisa bon</th><td className="num">{formatRupiah(sale.remaining)}</td></tr>
              <tr><th>Jatuh tempo</th><td>{sale.dueDate ? formatDateOnly(sale.dueDate) : '-'}</td></tr>
              <tr><th>Status</th><td>{sale.remaining <= 0 ? 'Lunas' : 'Belum lunas'}</td></tr>
            </>
          )}
        </tbody>
      </table>
      {sale.payments.length > 0 && (
        <>
          <h2>Riwayat Pembayaran Bon</h2>
          <table>
            <thead><tr><th>Waktu</th><th>Metode</th><th>Nominal</th><th>Catatan</th><th>Diterima oleh</th></tr></thead>
            <tbody>
              {sale.payments.map((payment) => (
                <tr key={payment.id}><td>{formatDateTime(payment.createdAt)}</td><td>{payment.method}</td><td className="num">{formatRupiah(payment.amount)}</td><td>{payment.note ?? '-'}</td><td>{payment.receivedByName}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {returns.length > 0 && (
        <>
          <h2>Riwayat Retur</h2>
          {returns.map((ret) => (
            <div key={ret.id}>
              <p><strong>{ret.returnNo}</strong> — {formatDateTime(ret.createdAt)} oleh {ret.createdByName} — {ret.reason}</p>
              <ul>
                {ret.items.map((item) => (
                  <li key={item.id}>{item.productName}: {formatQty(item.qtyMilli)} {item.unitName} × {formatRupiah(item.unitPrice)} = {formatRupiah(item.lineTotal)} {item.restock ? '(kembali ke stok)' : '(tidak kembali ke stok)'}</li>
                ))}
              </ul>
              <p>
                Nilai retur: {formatRupiah(ret.total)}
                {ret.refundAmount > 0 ? ` · Pengurang kas: ${formatRupiah(ret.refundAmount)}` : ''}
                {ret.customerCreditAmount > 0 ? ` · Kredit pelanggan: ${formatRupiah(ret.customerCreditAmount)}` : ''}
              </p>
            </div>
          ))}
        </>
      )}
      {sale.saleType === 'credit' && sale.remaining > 0 && (
        <p className="no-print"><Link to={`${basePath}/stores/${store.id}/receivables`}>Catat pembayaran di menu Piutang</Link></p>
      )}
      {canReturn && sale.status === 'posted' && sale.returnedTotal < sale.total && (
        <fieldset className="no-print">
          <legend>Retur Penjualan</legend>
          <p className="muted">Kuantitas retur tidak boleh melebihi jumlah terjual dikurangi retur sebelumnya. Barang yang ditandai tidak kembali ke stok dianggap rusak. Nilai memakai harga satuan saat nota.</p>
          <form onSubmit={submitReturn}>
            {sale.items.filter((item) => item.qtyMilli > (returnedByItem.get(item.id) ?? 0)).map((item) => (
              <div key={item.id}>
                <strong>{item.productName}</strong> ({item.unitName}) — tersisa {formatQty(item.qtyMilli - (returnedByItem.get(item.id) ?? 0))} {item.unitName} yang dapat diretur{' '}
                <Field label={`Jumlah retur ${item.productName}`}>
                  <input type="number" min="0.001" step="0.001" value={returnQty[item.id] ?? ''} onChange={(e) => setReturnQty((current) => ({ ...current, [item.id]: e.target.value }))} />
                </Field>{' '}
                {item.baseUnit && (
                  <label>
                    <input type="checkbox" checked={returnRestock[item.id] !== false} onChange={(e) => setReturnRestock((current) => ({ ...current, [item.id]: e.target.checked }))} /> Kembalikan ke stok
                  </label>
                )}
              </div>
            ))}
            <Field label="Alasan retur"><input value={returnReason} onChange={(e) => setReturnReason(e.target.value)} required maxLength={500} /></Field>{' '}
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Catat Retur Penjualan'}</button>
          </form>
        </fieldset>
      )}
      {canVoid && sale.status === 'posted' && (
        <fieldset className="no-print">
          <legend>Batalkan Nota (Void)</legend>
          {returns.length > 0 ? (
            <p className="muted">Nota ini sudah memiliki retur, jadi tidak dapat dibatalkan. Gunakan retur atau koreksi berikutnya.</p>
          ) : (
            <form onSubmit={submitVoid}>
              <p className="muted">Pembatalan hanya untuk nota salah posting. Stok dikembalikan; nota tetap tersimpan berstatus batal; pembayaran atas nota ini dicatat untuk pengembalian.</p>
              <Field label="Alasan pembatalan nota"><input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} required maxLength={500} /></Field>{' '}
              <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Batalkan Nota'}</button>
            </form>
          )}
        </fieldset>
      )}
      {canDeliveryView && (
        <p className="no-print"><Link to={`${basePath}/stores/${store.id}/deliveries`}>Lihat Daftar Pengiriman</Link></p>
      )}
      {canDeliver && sale.status === 'posted' && (
        <fieldset className="no-print">
          <legend>Buat Pengiriman Barang</legend>
          <p className="muted">Pengiriman tidak mengurangi stok lagi. Setelah dibuat, buka menu Pengiriman untuk menandai dalam perjalanan dan mencatat barang diterima (boleh bertahap).</p>
          <form onSubmit={submitDelivery}>
            <Field label="Nama penerima"><input value={deliveryForm.recipientName} onChange={(e) => setDeliveryForm((f) => ({ ...f, recipientName: e.target.value }))} required maxLength={150} /></Field>{' '}
            <Field label="Telepon penerima"><input value={deliveryForm.recipientPhone} onChange={(e) => setDeliveryForm((f) => ({ ...f, recipientPhone: e.target.value }))} maxLength={40} /></Field>{' '}
            <Field label="Alamat pengiriman"><input value={deliveryForm.address} onChange={(e) => setDeliveryForm((f) => ({ ...f, address: e.target.value }))} required maxLength={500} /></Field>{' '}
            <Field label="Nama pengemudi"><input value={deliveryForm.driverName} onChange={(e) => setDeliveryForm((f) => ({ ...f, driverName: e.target.value }))} required maxLength={150} /></Field>{' '}
            <Field label="Kendaraan (opsional)"><input value={deliveryForm.vehicle} onChange={(e) => setDeliveryForm((f) => ({ ...f, vehicle: e.target.value }))} maxLength={100} /></Field>{' '}
            <Field label="Catatan pengiriman (opsional)"><input value={deliveryForm.note} onChange={(e) => setDeliveryForm((f) => ({ ...f, note: e.target.value }))} maxLength={500} /></Field>
            {sale.items.map((item) => {
              const available = item.qtyMilli - (returnedByItem.get(item.id) ?? 0) - (plannedDeliveryByItem.get(item.id) ?? 0);
              if (available <= 0) return null;
              return (
                <Field key={item.id} label={`Jumlah kirim ${item.productName} (${item.unitName}; sisa dapat dikirim ${formatQty(available)})`}>
                  <input type="number" min="0" step="0.001" value={deliveryQty[item.id] ?? ''} onChange={(e) => setDeliveryQty((current) => ({ ...current, [item.id]: e.target.value }))} />
                </Field>
              );
            })}
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Buat Pengiriman'}</button>
          </form>
        </fieldset>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Receivables

type Receivable = {
  id: string;
  invoiceNo: string;
  storeId: string;
  storeName: string;
  customerId: string;
  customerName: string | null;
  dueDate: string | null;
  total: number;
  paidAmount: number;
  remaining: number;
  createdAt: string;
  statusLabel: 'overdue' | 'partial' | 'unpaid';
};

export function ReceivablesPage() {
  const { session, store, storeBase } = useStoreCtx();
  const p = session.user.permissions;
  const canView = can(p, 'store.receivables.view');
  const canPay = can(p, 'store.receivables.payment');
  const [rows, setRows] = useState<Receivable[]>([]);
  const [selected, setSelected] = useState<Receivable | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'cash' | 'transfer' | 'qris' | 'other'>('cash');
  const [note, setNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => newKey('pay'));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat piutang.');
      const data = await api<{ receivables: Receivable[] }>(`/api/tenant/stores/${store.id}/receivables`);
      setRows(data.receivables);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  function openPayment(row: Receivable) {
    setSelected(row); setAmount(String(row.remaining)); setMethod('cash'); setNote('');
    setIdempotencyKey(newKey('pay')); setError(null); setMessage(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setError(null); setMessage(null);
    const value = parseRupiahInput(amount);
    if (value === null || value <= 0) { setError('Nominal harus angka Rupiah lebih dari nol.'); return; }
    if (value > selected.remaining) { setError(`Nominal melebihi sisa bon sebesar ${formatRupiah(selected.remaining)}.`); return; }
    setBusy(true);
    try {
      await api(`/api/tenant/stores/${store.id}/sales/${selected.id}/payments`, {
        method: 'POST',
        body: { idempotencyKey, amount: value, method, note: note.trim() || null },
      });
      setMessage(`Pembayaran ${formatRupiah(value)} untuk ${selected.invoiceNo} tersimpan.`);
      setSelected(null);
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  if (!canView) return <ErrorBox>{error ?? 'Anda tidak memiliki izin melihat piutang.'}</ErrorBox>;
  return (
    <>
      <PageTitle>Piutang Pelanggan</PageTitle>
      <p><Link to={storeBase}>← Ruang Toko</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      {selected && (
        <fieldset>
          <legend>Catat Pembayaran — {selected.invoiceNo}</legend>
          <p>Pelanggan: {selected.customerName} · Sisa bon: <strong>{formatRupiah(selected.remaining)}</strong></p>
          <form onSubmit={submit}>
            <Field label="Nominal pembayaran (Rp)"><MoneyInput value={amount} onChange={(value) => setAmount(value)} required /></Field>
            <Field label="Metode pembayaran">
              <select value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                <option value="cash">Tunai</option><option value="transfer">Transfer</option><option value="qris">QRIS</option><option value="other">Lainnya</option>
              </select>
            </Field>
            <Field label="Catatan pembayaran (opsional)"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></Field>
            <br />
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Simpan Pembayaran'}</button>{' '}
            <button type="button" onClick={() => { setSelected(null); setError(null); }} disabled={busy}>Batal</button>
          </form>
        </fieldset>
      )}
      {rows.length === 0 ? <p>Belum ada piutang belum lunas.</p> : (
        <table>
          <thead><tr><th>Nota</th><th>Toko Asal</th><th>Pelanggan</th><th>Jatuh tempo</th><th>Total</th><th>Sudah dibayar</th><th>Sisa</th><th>Status</th><th>Aksi</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td><Link to={`${storeBase}/sales/${row.id}`}>{row.invoiceNo}</Link></td>
                <td>{row.storeName}</td><td>{row.customerName}</td>
                <td>{row.dueDate ? formatDateOnly(row.dueDate) : '-'}</td>
                <td className="num">{formatRupiah(row.total)}</td>
                <td className="num">{formatRupiah(row.paidAmount)}</td>
                <td className="num">{formatRupiah(row.remaining)}</td>
                <td>{row.statusLabel === 'overdue' ? 'Terlambat' : row.statusLabel === 'partial' ? 'Dibayar sebagian' : 'Belum lunas'}</td>
                <td>{canPay && <button type="button" onClick={() => openPayment(row)}>Catat Pembayaran</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted">Piutang adalah milik tenant dan dapat dibayar di toko mana pun dalam tenant yang sama. Ini hanya menampilkan bon yang belum lunas.</p>
    </>
  );
}
