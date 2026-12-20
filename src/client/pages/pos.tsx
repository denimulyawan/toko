import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { Branch, Customer, Payment, Product, Receivable, Sale, StockRow } from '../../shared/api';
import {
  calculateLine,
  formatDateOnly,
  formatDateTime,
  formatQty,
  formatRupiah,
  jakartaDateString,
  parseQtyInput,
  parseRupiahInput,
  priceForLevel,
} from '../../shared/domain';
import { api, errorText, newKey, useAsync } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle } from '../components';
import { useTenantContext } from './tenant';

type CartLine = { productId: string; qtyMilli: number };

type MasterData = {
  branches: Branch[];
  products: Product[];
  customers: Customer[];
};

export function PosPage() {
  const { slug } = useTenantContext();
  const navigate = useNavigate();
  const initial = useAsync(async (signal) => {
    const [branches, products, customers] = await Promise.all([
      api<{ branches: Branch[] }>(`/api/t/${encodeURIComponent(slug)}/branches`, { signal }),
      api<{ products: Product[] }>(`/api/t/${encodeURIComponent(slug)}/products`, { signal }),
      api<{ customers: Customer[] }>(`/api/t/${encodeURIComponent(slug)}/customers`, { signal }),
    ]);
    return { branches: branches.branches, products: products.products, customers: customers.customers } satisfies MasterData;
  }, [slug]);

  const [branches, setBranches] = useState<Branch[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [branchId, setBranchId] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [qtyInputs, setQtyInputs] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [saleType, setSaleType] = useState<'cash' | 'credit'>('cash');
  const [cashReceived, setCashReceived] = useState('');
  const [downPayment, setDownPayment] = useState('');
  const [dueDate, setDueDate] = useState(jakartaDateString(new Date(Date.now() + 14 * 86400000)));
  const [idempotencyKey, setIdempotencyKey] = useState(() => newKey('sale'));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!initial.data) return;
    const activeBranches = initial.data.branches.filter((b) => b.isActive);
    const activeProducts = initial.data.products.filter((p) => p.isActive);
    const activeCustomers = initial.data.customers.filter((c) => c.isActive);
    setBranches(activeBranches);
    setProducts(activeProducts);
    setCustomers(activeCustomers);
    setBranchId((current) => (activeBranches.some((b) => b.id === current) ? current : activeBranches[0]?.id ?? ''));
  }, [initial.data]);

  const stockState = useAsync(
    (signal) =>
      branchId
        ? api<{ stocks: StockRow[] }>(`/api/t/${encodeURIComponent(slug)}/stocks?branchId=${encodeURIComponent(branchId)}`, { signal })
        : Promise.resolve(null),
    [slug, branchId],
  );

  const stockMap = useMemo(() => new Map((stockState.data?.stocks ?? []).map((row) => [row.productId, row.qtyMilli])), [stockState.data]);
  const selectedCustomer = customers.find((c) => c.id === customerId) ?? null;
  const priceLevel = selectedCustomer?.priceLevel ?? 'retail';

  const cartDetails = useMemo(() => {
    const rows: {
      product: Product;
      qtyMilli: number;
      unitPrice: number;
      lineTotal: number;
      qtyBaseMilli: number;
    }[] = [];
    for (const line of cart) {
      const product = products.find((p) => p.id === line.productId);
      if (!product) continue;
      try {
        const unitPrice = priceForLevel(product, priceLevel);
        const calc = calculateLine(line.qtyMilli, product.conversionFactorMilli, unitPrice);
        rows.push({ product, qtyMilli: line.qtyMilli, unitPrice, ...calc });
      } catch {
        // Baris tidak valid ditolak saat pengguna mengubah jumlah.
      }
    }
    return rows;
  }, [cart, products, priceLevel]);
  const total = cartDetails.reduce((sum, row) => sum + row.lineTotal, 0);
  const filteredProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return products;
    return products.filter((p) => p.name.toLowerCase().includes(term) || p.sku.toLowerCase().includes(term));
  }, [products, search]);

  function changeBranch(nextBranchId: string) {
    setBranchId(nextBranchId);
    setCart([]);
    setQtyInputs({});
    setError(null);
  }

  function addToCart(product: Product) {
    setError(null);
    const text = qtyInputs[product.id] ?? '';
    const qtyMilli = parseQtyInput(text);
    if (!qtyMilli) {
      setError('Jumlah tidak valid. Gunakan angka lebih dari nol dengan maksimal 3 angka desimal.');
      return;
    }
    let qtyBaseMilli: number;
    try {
      qtyBaseMilli = calculateLine(qtyMilli, product.conversionFactorMilli, priceForLevel(product, priceLevel)).qtyBaseMilli;
    } catch (err) {
      setError(errorText(err));
      return;
    }
    const available = stockMap.get(product.id) ?? 0;
    const existing = cart.find((line) => line.productId === product.id);
    const existingQtyBase = existing
      ? cartDetails.find((row) => row.product.id === product.id)?.qtyBaseMilli ?? 0
      : 0;
    if (existingQtyBase + qtyBaseMilli > available) {
      setError(`Stok ${product.name} di cabang ini tidak cukup. Tersedia ${formatQty(available)} ${product.baseUnit}.`);
      return;
    }
    setCart((current) =>
      existing
        ? current.map((line) => (line.productId === product.id ? { ...line, qtyMilli: line.qtyMilli + qtyMilli } : line))
        : [...current, { productId: product.id, qtyMilli }],
    );
    setQtyInputs((current) => ({ ...current, [product.id]: '' }));
  }

  function updateQty(productId: string, text: string) {
    setError(null);
    const qtyMilli = parseQtyInput(text);
    if (!qtyMilli) return;
    const product = products.find((p) => p.id === productId);
    if (!product) return;
    try {
      const qtyBaseMilli = calculateLine(qtyMilli, product.conversionFactorMilli, priceForLevel(product, priceLevel)).qtyBaseMilli;
      const available = stockMap.get(productId) ?? 0;
      if (qtyBaseMilli > available) {
        setError(`Stok ${product.name} di cabang ini tidak cukup. Tersedia ${formatQty(available)} ${product.baseUnit}.`);
        return;
      }
      setCart((current) => current.map((line) => (line.productId === productId ? { ...line, qtyMilli } : line)));
    } catch (err) {
      setError(errorText(err));
    }
  }

  function removeLine(productId: string) {
    setCart((current) => current.filter((line) => line.productId !== productId));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!branchId) {
      setError('Pilih cabang terlebih dahulu.');
      return;
    }
    if (cart.length === 0) {
      setError('Keranjang masih kosong.');
      return;
    }
    if (saleType === 'credit' && !customerId) {
      setError('Pelanggan wajib dipilih untuk penjualan bon.');
      return;
    }
    let cashReceivedValue: number | null = null;
    let downPaymentValue: number | undefined;
    if (saleType === 'cash') {
      cashReceivedValue = parseRupiahInput(cashReceived);
      if (cashReceivedValue === null) {
        setError('Uang diterima tidak valid. Isi angka Rupiah, misalnya 150000.');
        return;
      }
      if (cashReceivedValue < total) {
        setError('Uang diterima kurang dari total belanja.');
        return;
      }
    } else {
      downPaymentValue = downPayment.trim() === '' ? 0 : parseRupiahInput(downPayment) ?? -1;
      if (downPaymentValue < 0) {
        setError('DP tidak valid. Kosongkan bila tanpa DP, atau isi angka Rupiah.');
        return;
      }
      if (downPaymentValue > total) {
        setError('DP tidak boleh melebihi total belanja.');
        return;
      }
      if (!dueDate) {
        setError('Isi tanggal jatuh tempo.');
        return;
      }
    }
    setBusy(true);
    try {
      const result = await api<{ sale: Sale; warning?: string | null; idempotent?: boolean }>(
        `/api/t/${encodeURIComponent(slug)}/sales`,
        {
          method: 'POST',
          body: {
            idempotencyKey,
            branchId,
            customerId: customerId || null,
            saleType,
            items: cart,
            ...(saleType === 'cash' ? { cashReceived: cashReceivedValue } : { downPayment: downPaymentValue, dueDate }),
          },
        },
      );
      if (result.warning) sessionStorage.setItem(`toko:warning:${result.sale.id}`, result.warning);
      setIdempotencyKey(newKey('sale'));
      setCart([]);
      setCashReceived('');
      setDownPayment('');
      navigate(`/t/${encodeURIComponent(slug)}/sales/${result.sale.id}`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (initial.loading) return <Loading />;
  if (initial.error) return <ErrorBox>{initial.error}</ErrorBox>;

  const change = saleType === 'cash' ? (parseRupiahInput(cashReceived) ?? 0) - total : 0;

  return (
    <>
      <PageTitle>Kasir</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      {branches.length === 0 ? (
        <p>Belum ada cabang aktif. Pemilik toko perlu menambah atau mengaktifkan cabang terlebih dahulu.</p>
      ) : (
        <form onSubmit={submit}>
          <p>
            <Field label="Cabang">
              <select value={branchId} onChange={(e) => changeBranch(e.target.value)}>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.code} — {branch.name}
                  </option>
                ))}
              </select>
            </Field>{' '}
            <MutedText>
              Stok yang ditampilkan mengikuti cabang ini. Mengganti cabang mengosongkan keranjang.
            </MutedText>
          </p>
          {stockState.error && <ErrorBox>{stockState.error}</ErrorBox>}
          <div className="row">
            <div className="col">
              <h2>Pilih Barang</h2>
              <p>
                <Field label="Cari nama atau kode barang">
                  <input value={search} onChange={(e) => setSearch(e.target.value)} />
                </Field>
              </p>
              {products.length === 0 ? (
                <p>
                  Belum ada barang aktif. {userIsManagerHint(slug)}
                </p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Kode</th>
                      <th>Barang</th>
                      <th>Harga</th>
                      <th>Stok</th>
                      <th>Jumlah</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredProducts.map((product) => {
                      const stock = stockMap.get(product.id) ?? 0;
                      const price = priceForLevel(product, priceLevel);
                      return (
                        <tr key={product.id}>
                          <td>{product.sku}</td>
                          <td>
                            {product.name}
                            <br />
                            <span className="muted">1 {product.sellUnit} = {formatQty(product.conversionFactorMilli)} {product.baseUnit}</span>
                          </td>
                          <td className="num">{formatRupiah(price)}</td>
                          <td className="num">
                            {formatQty(stock)} {product.baseUnit}
                          </td>
                          <td>
                            <input
                              type="number"
                              min="0"
                              step="0.001"
                              style={{ width: 85 }}
                              value={qtyInputs[product.id] ?? ''}
                              onChange={(e) => setQtyInputs((current) => ({ ...current, [product.id]: e.target.value }))}
                              aria-label={`Jumlah ${product.name}`}
                            />{' '}
                            <span className="muted">{product.sellUnit}</span>{' '}
                            <button type="button" onClick={() => addToCart(product)}>
                              Tambah
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <div className="col">
              <h2>Keranjang</h2>
              {cartDetails.length === 0 ? (
                <p>Keranjang kosong.</p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Barang</th>
                      <th>Jumlah</th>
                      <th>Harga</th>
                      <th>Subtotal</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {cartDetails.map((row) => (
                      <tr key={row.product.id}>
                        <td>{row.product.name}</td>
                        <td>
                          <input
                            type="number"
                            min="0"
                            step="0.001"
                            style={{ width: 85 }}
                            value={row.qtyMilli / 1000}
                            onChange={(e) => updateQty(row.product.id, e.target.value)}
                            aria-label={`Jumlah keranjang ${row.product.name}`}
                          />{' '}
                          {row.product.sellUnit}
                        </td>
                        <td className="num">{formatRupiah(row.unitPrice)}</td>
                        <td className="num">{formatRupiah(row.lineTotal)}</td>
                        <td>
                          <button type="button" onClick={() => removeLine(row.product.id)}>
                            Hapus
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              <p>
                <Field label="Pelanggan (wajib untuk bon)">
                  <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                    <option value="">Umum / tanpa pelanggan</option>
                    {customers.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </p>
              {selectedCustomer && (
                <p className="muted">
                  Kategori harga: {selectedCustomer.priceLevel === 'retail' ? 'Eceran' : selectedCustomer.priceLevel === 'wholesale' ? 'Grosir' : 'Proyek'}.
                  {selectedCustomer.creditLimit > 0 ? ` Batas bon: ${formatRupiah(selectedCustomer.creditLimit)}.` : ' Tanpa batas bon khusus.'}
                </p>
              )}
              <p>
                <label>
                  <input type="radio" name="saleType" value="cash" checked={saleType === 'cash'} onChange={() => setSaleType('cash')} /> Tunai
                </label>{' '}
                <label>
                  <input type="radio" name="saleType" value="credit" checked={saleType === 'credit'} onChange={() => setSaleType('credit')} /> Bon
                </label>
              </p>
              {saleType === 'cash' ? (
                <p>
                  <Field label="Uang diterima (Rp)">
                    <input inputMode="numeric" value={cashReceived} onChange={(e) => setCashReceived(e.target.value)} placeholder={`minimal ${total}`} />
                  </Field>
                  {parseRupiahInput(cashReceived) !== null && parseRupiahInput(cashReceived)! >= total && (
                    <span> Kembalian: {formatRupiah(change)}</span>
                  )}
                </p>
              ) : (
                <p>
                  <Field label="DP (Rp, boleh kosong)">
                    <input inputMode="numeric" value={downPayment} onChange={(e) => setDownPayment(e.target.value)} />
                  </Field>{' '}
                  <Field label="Jatuh tempo">
                    <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                  </Field>
                  {parseRupiahInput(downPayment) !== null && total > 0 && (
                    <span> Sisa bon: {formatRupiah(Math.max(0, total - parseRupiahInput(downPayment)!))}</span>
                  )}
                </p>
              )}
              <p>
                <strong>Total: {formatRupiah(total)}</strong>
              </p>
              <button type="submit" disabled={busy || cart.length === 0}>
                {busy ? 'Menyimpan...' : 'Simpan Penjualan'}
              </button>
              {busy && <span className="muted"> Jangan menutup halaman.</span>}
            </div>
          </div>
        </form>
      )}
    </>
  );
}

function MutedText({ children }: { children: ReactNode }) {
  return <span className="muted">{children}</span>;
}

function userIsManagerHint(slug: string): string {
  return `Pemilik atau admin dapat menambah barang di menu Barang (/t/${slug}/products).`;
}

type LocationState = { warning?: string | null } | null;

export function ReceiptPage() {
  const { slug, user, tenantName } = useTenantContext();
  const { id } = useParams();
  const location = useLocation();
  const state = useAsync(
    (signal) => api<{ sale: Sale }>(`/api/t/${encodeURIComponent(slug)}/sales/${encodeURIComponent(id ?? '')}`, { signal }),
    [slug, id],
  );
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    const fromState = (location.state as LocationState)?.warning ?? null;
    const stored = sessionStorage.getItem(`toko:warning:${id}`);
    if (stored) {
      setWarning(stored);
      sessionStorage.removeItem(`toko:warning:${id}`);
    } else if (fromState) {
      setWarning(fromState);
    }
  }, [id, location.state]);

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorBox>{state.error}</ErrorBox>;
  const sale = state.data?.sale;
  if (!sale) return null;
  const isManager = user.role === 'owner' || user.role === 'admin';

  return (
    <>
      <div className="no-print">
        <p>
          <Link to={`/t/${slug}/pos`}>← Kembali ke Kasir</Link>
          {isManager && (
            <>
              {' · '}
              <Link to={`/t/${slug}`}>Dashboard</Link>
            </>
          )}
          {' · '}
          <button type="button" onClick={() => window.print()}>
            Cetak Nota
          </button>
        </p>
      </div>
      {warning && <ErrorBox>{warning}</ErrorBox>}
      <PageTitle>Nota {sale.invoiceNo}</PageTitle>
      <p>
        <strong>{tenantName || slug}</strong>
        <br />
        Cabang: {sale.branchName}
        <br />
        Waktu: {formatDateTime(sale.createdAt)}
        <br />
        Kasir: {sale.cashierName}
        <br />
        Pelanggan: {sale.customerName ?? 'Umum'}
        <br />
        Jenis: {sale.saleType === 'cash' ? 'Tunai' : 'Bon'}
      </p>
      <table>
        <thead>
          <tr>
            <th>Barang</th>
            <th>Jumlah</th>
            <th>Harga satuan</th>
            <th>Subtotal</th>
          </tr>
        </thead>
        <tbody>
          {(sale.items ?? []).map((item) => (
            <tr key={item.id}>
              <td>
                {item.productName}
                <br />
                <span className="muted">{item.sku}</span>
              </td>
              <td>
                {formatQty(item.qtyMilli)} {item.sellUnit}
              </td>
              <td className="num">{formatRupiah(item.unitPrice)}</td>
              <td className="num">{formatRupiah(item.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table>
        <tbody>
          <tr>
            <th>Total</th>
            <td className="num">{formatRupiah(sale.total)}</td>
          </tr>
          <tr>
            <th>Sudah dibayar / DP</th>
            <td className="num">{formatRupiah(sale.paidAmount)}</td>
          </tr>
          {sale.saleType === 'cash' ? (
            <>
              <tr>
                <th>Uang diterima</th>
                <td className="num">{formatRupiah(sale.cashReceived ?? 0)}</td>
              </tr>
              <tr>
                <th>Kembalian</th>
                <td className="num">{formatRupiah(sale.changeAmount)}</td>
              </tr>
            </>
          ) : (
            <>
              <tr>
                <th>Sisa bon</th>
                <td className="num">{formatRupiah(sale.remaining)}</td>
              </tr>
              <tr>
                <th>Jatuh tempo</th>
                <td>{sale.dueDate ? formatDateOnly(sale.dueDate) : '-'}</td>
              </tr>
              <tr>
                <th>Status</th>
                <td>{sale.remaining <= 0 ? 'Lunas' : 'Belum lunas'}</td>
              </tr>
            </>
          )}
        </tbody>
      </table>
      {(sale.payments ?? []).length > 0 && (
        <>
          <h2>Riwayat Pembayaran Bon</h2>
          <table>
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Metode</th>
                <th>Nominal</th>
                <th>Catatan</th>
                <th>Diterima oleh</th>
              </tr>
            </thead>
            <tbody>
              {(sale.payments ?? []).map((payment: Payment) => (
                <tr key={payment.id}>
                  <td>{formatDateTime(payment.createdAt)}</td>
                  <td>{payment.method === 'cash' ? 'Tunai' : 'Transfer'}</td>
                  <td className="num">{formatRupiah(payment.amount)}</td>
                  <td>{payment.note ?? '-'}</td>
                  <td>{payment.receivedByName ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {sale.saleType === 'credit' && sale.remaining > 0 && (
        <p className="no-print">
          <Link to={`/t/${slug}/receivables`}>Catat pembayaran di menu Piutang</Link>
        </p>
      )}
    </>
  );
}
