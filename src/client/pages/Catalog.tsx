import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { formatQty, formatRupiah, parseQtyInput, parseRupiahInput } from '../../shared/domain';
import { can } from '../types';
import { api, errorText } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle } from '../components';
import { useTenantCtx } from './Tenant';

type UnitPrice = { retail: number | null; wholesale: number | null; project: number | null };
type ProductUnit = {
  id: string;
  name: string;
  conversionFactorMilli: number;
  isDefault: boolean;
  prices: UnitPrice;
};
type CatalogProduct = {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  itemType: 'goods' | 'service';
  baseUnit: string | null;
  isActive: boolean;
  units: ProductUnit[];
};

function milliToInput(value: number): string {
  const whole = Math.floor(Math.abs(value) / 1000);
  const fraction = String(Math.abs(value) % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${value < 0 ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

const UNIT_OPTIONS = ['pcs', 'buah', 'unit', 'set', 'lusin', 'kg', 'gram', 'ton', 'liter', 'ml', 'meter', 'cm', 'm2', 'm3', 'batang', 'lembar', 'sak', 'kardus', 'dus', 'pack', 'roll', 'rit', 'ikat', 'kaleng', 'tabung', 'jasa'];

type UnitForm = {
  id?: string;
  name: string;
  conversion: string;
  isDefault: boolean;
  retail: string;
  wholesale: string;
  project: string;
  showAdvanced: boolean;
};

type ProductForm = {
  sku: string;
  name: string;
  category: string;
  itemType: 'goods' | 'service';
  baseUnit: string;
  isActive: boolean;
  units: UnitForm[];
};

function emptyUnit(defaultFlag: boolean): UnitForm {
  return { name: '', conversion: '1', isDefault: defaultFlag, retail: '', wholesale: '', project: '', showAdvanced: false };
}

const emptyProductForm: ProductForm = {
  sku: '',
  name: '',
  category: '',
  itemType: 'goods',
  baseUnit: '',
  isActive: true,
  units: [emptyUnit(true)],
};

function productToForm(product: CatalogProduct): ProductForm {
  return {
    sku: product.sku,
    name: product.name,
    category: product.category ?? '',
    itemType: product.itemType,
    baseUnit: product.baseUnit ?? '',
    isActive: product.isActive,
    units: product.units.map((unit) => ({
      id: unit.id,
      name: unit.name,
      conversion: milliToInput(unit.conversionFactorMilli),
      isDefault: unit.isDefault,
      retail: unit.prices.retail === null ? '' : String(unit.prices.retail),
      wholesale: unit.prices.wholesale === null ? '' : String(unit.prices.wholesale),
      project: unit.prices.project === null ? '' : String(unit.prices.project),
      showAdvanced: unit.prices.wholesale !== null || unit.prices.project !== null,
    })),
  };
}

export function ProductsPage() {
  const { session, basePath } = useTenantCtx();
  const p = session.user.permissions;
  const canView = can(p, 'tenant.catalog.view');
  const canManage = can(p, 'tenant.catalog.manage') && can(p, 'tenant.prices.manage');
  const canDelete = can(p, 'tenant.catalog.manage');
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [form, setForm] = useState<ProductForm>(emptyProductForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat katalog.');
      const data = await api<{ products: CatalogProduct[] }>('/api/tenant/products');
      setProducts(data.products);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);

  function reset() {
    setForm(emptyProductForm);
    setEditingId(null);
  }

  function updateUnit(index: number, patch: Partial<UnitForm>) {
    setForm((f) => ({ ...f, units: f.units.map((unit, i) => (i === index ? { ...unit, ...patch } : unit)) }));
  }

  function setDefaultUnit(index: number) {
    setForm((f) => ({ ...f, units: f.units.map((unit, i) => ({ ...unit, isDefault: i === index })) }));
  }

  function removeUnit(index: number) {
    setForm((f) => {
      if (f.units.length <= 1) return f;
      const units = f.units.filter((_, i) => i !== index);
      if (!units.some((unit) => unit.isDefault)) units[0] = { ...units[0]!, isDefault: true };
      return { ...f, units };
    });
  }

  function addUnit() {
    setForm((f) => ({ ...f, units: [...f.units, emptyUnit(!f.units.some((u) => u.isDefault))] }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (form.itemType === 'goods' && !form.baseUnit.trim()) throw new Error('Satuan dasar stok wajib diisi untuk barang.');
      const units = form.units.map((unit, index) => {
        const name = unit.name.trim();
        if (!name) throw new Error(`Nama satuan baris ${index + 1} wajib diisi.`);
        const conversionFactorMilli = form.itemType === 'service' ? 1000 : parseQtyInput(unit.conversion);
        if (!conversionFactorMilli || conversionFactorMilli <= 0) throw new Error(`Konversi satuan "${name}" tidak valid.`);
        const retail = parseRupiahInput(unit.retail);
        if (retail === null) throw new Error(`Harga eceran satuan "${name}" tidak valid.`);
        const optionalPrice = (value: string, label: string) => {
          if (!value.trim()) return null;
          const parsed = parseRupiahInput(value);
          if (parsed === null) throw new Error(`${label} satuan "${name}" tidak valid.`);
          return parsed;
        };
        return {
          ...(unit.id ? { id: unit.id } : {}),
          name,
          conversionFactorMilli,
          isDefault: unit.isDefault,
          prices: {
            retail,
            wholesale: optionalPrice(unit.wholesale, 'Harga grosir'),
            project: optionalPrice(unit.project, 'Harga proyek'),
          },
        };
      });
      const body = {
        sku: form.sku.trim() || undefined,
        name: form.name,
        category: form.category.trim() || null,
        itemType: form.itemType,
        baseUnit: form.itemType === 'goods' ? form.baseUnit : null,
        isActive: form.isActive,
        units,
      };
      if (editingId) {
        await api(`/api/tenant/products/${editingId}`, { method: 'PATCH', body });
        setMessage('Barang berhasil diubah.');
      } else {
        await api('/api/tenant/products', { method: 'POST', body });
        setMessage('Barang berhasil ditambahkan.');
      }
      reset();
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeProduct(product: CatalogProduct) {
    if (!window.confirm(`Hapus permanen barang "${product.name}"? Tidak ada masa pemulihan.`)) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await api(`/api/tenant/products/${product.id}`, { method: 'DELETE' });
      setMessage('Barang dihapus.');
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  return (
    <>
      <PageTitle>Katalog Barang</PageTitle>
      <p><Link to={basePath}>← Ruang Manajemen Tenant</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      {canManage && (
        <fieldset>
          <legend>{editingId ? 'Ubah Barang' : 'Tambah Barang'}</legend>
          <form onSubmit={submit}>
            <Field label="Nama barang"><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required minLength={2} /></Field>
            <Field label="Jenis barang">
              <select value={form.itemType} onChange={(e) => setForm((f) => ({ ...f, itemType: e.target.value as ProductForm['itemType'] }))}>
                <option value="goods">Barang stok</option>
                <option value="service">Jasa (tanpa stok)</option>
              </select>
            </Field>
            <details>
              <summary>Detail tambahan (opsional)</summary>
              <Field label="Kode barang (kosongkan agar dibuat otomatis)"><input value={form.sku} onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))} maxLength={40} /></Field>
              <Field label="Kategori"><input value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} maxLength={100} /></Field>
            </details>
            {form.itemType === 'goods' && (
              <Field label="Satuan dasar stok">
                <select
                  value={form.baseUnit}
                  onChange={(e) => {
                    const value = e.target.value;
                    setForm((f) => ({
                      ...f,
                      baseUnit: value,
                      units: f.units.map((unit) => (unit.name === f.baseUnit || unit.name === '' ? { ...unit, name: value, conversion: '1' } : unit)),
                    }));
                  }}
                  required
                >
                  <option value="">Pilih satuan dasar</option>
                  {UNIT_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              </Field>
            )}
            <label><input type="checkbox" checked={form.isActive} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} /> Aktif</label>
            {form.units.map((unit, index) => (
              <fieldset key={index}>
                <legend>Satuan jual {index + 1}</legend>
                <Field label="Satuan jual">
                  <select
                    value={unit.name}
                    onChange={(e) => {
                      const name = e.target.value;
                      updateUnit(index, form.itemType === 'goods' && name === form.baseUnit ? { name, conversion: '1' } : { name });
                    }}
                    required
                  >
                    <option value="">Pilih satuan jual</option>
                    {unit.name && !UNIT_OPTIONS.includes(unit.name) && <option value={unit.name}>{unit.name}</option>}
                    {UNIT_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                  </select>
                </Field>
                {form.itemType === 'goods' && unit.name !== form.baseUnit && (
                  <Field label={`1 ${unit.name || 'satuan jual'} = berapa ${form.baseUnit || 'satuan dasar'}`}><input type="number" min="0.001" step="0.001" value={unit.conversion} onChange={(e) => updateUnit(index, { conversion: e.target.value })} required /></Field>
                )}
                <label><input type="radio" name="default-unit" checked={unit.isDefault} onChange={() => setDefaultUnit(index)} /> Satuan default</label>
                <br />
                <Field label="Harga eceran (Rp)"><input inputMode="numeric" value={unit.retail} onChange={(e) => updateUnit(index, { retail: e.target.value })} required /></Field>
                {unit.showAdvanced ? (
                  <>
                    <Field label="Harga grosir (Rp, opsional)"><input inputMode="numeric" value={unit.wholesale} onChange={(e) => updateUnit(index, { wholesale: e.target.value })} /></Field>
                    <Field label="Harga proyek (Rp, opsional)"><input inputMode="numeric" value={unit.project} onChange={(e) => updateUnit(index, { project: e.target.value })} /></Field>
                  </>
                ) : (
                  <button type="button" onClick={() => updateUnit(index, { showAdvanced: true })}>Atur harga grosir/proyek (opsional)</button>
                )}
                {form.units.length > 1 && <button type="button" onClick={() => removeUnit(index)}>Hapus Satuan</button>}
              </fieldset>
            ))}
            <p>
              <button type="button" onClick={addUnit}>Tambah Satuan</button>{' '}
              <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambah Barang'}</button>{' '}
              {editingId && <button type="button" onClick={reset}>Batal</button>}
            </p>
          </form>
        </fieldset>
      )}
      {!canManage && canView && <p className="muted">Anda dapat melihat katalog, tetapi tidak memiliki izin mengelola katalog dan harga.</p>}
      {products.length === 0 ? (
        <p>Belum ada barang.</p>
      ) : (
        <table>
          <thead><tr><th>Kode</th><th>Nama</th><th>Jenis</th><th>Satuan &amp; harga</th><th>Status</th><th>Aksi</th></tr></thead>
          <tbody>
            {products.map((product) => (
              <tr key={product.id}>
                <td>{product.sku}</td>
                <td>{product.name}{product.category ? <><br /><span className="muted">{product.category}</span></> : null}</td>
                <td>{product.itemType === 'service' ? 'Jasa' : `Stok (${product.baseUnit})`}</td>
                <td>
                  {product.units.map((unit) => (
                    <div key={unit.id}>
                      {unit.name}{unit.isDefault ? ' (default)' : ''}{product.itemType === 'goods' ? ` = ${formatQty(unit.conversionFactorMilli)} ${product.baseUnit}` : ''} — {unit.prices.retail === null ? '-' : formatRupiah(unit.prices.retail)}
                    </div>
                  ))}
                </td>
                <td>{product.isActive ? 'Aktif' : 'Nonaktif'}</td>
                <td>
                  {canManage && (
                    <button type="button" onClick={() => { setEditingId(product.id); setForm(productToForm(product)); setError(null); setMessage(null); window.scrollTo(0, 0); }}>Ubah</button>
                  )}{' '}
                  {canDelete && <button type="button" disabled={busy} onClick={() => removeProduct(product)}>Hapus</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Customers

type Customer = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  priceLevel: 'retail' | 'wholesale' | 'project';
  creditLimit: number;
  creditTermDays: number;
  isActive: boolean;
};
type CustomerForm = {
  name: string;
  phone: string;
  address: string;
  priceLevel: Customer['priceLevel'];
  creditLimit: string;
  creditTermDays: string;
  isActive: boolean;
};
const emptyCustomerForm: CustomerForm = { name: '', phone: '', address: '', priceLevel: 'retail', creditLimit: '0', creditTermDays: '14', isActive: true };

export function CustomersPage() {
  const { session, basePath } = useTenantCtx();
  const p = session.user.permissions;
  const canView = can(p, 'tenant.customers.view');
  const canManage = can(p, 'tenant.customers.manage');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [form, setForm] = useState<CustomerForm>(emptyCustomerForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat pelanggan.');
      const data = await api<{ customers: Customer[] }>('/api/tenant/customers');
      setCustomers(data.customers);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  function reset() { setForm(emptyCustomerForm); setEditingId(null); }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null); setMessage(null);
    try {
      const creditLimit = parseRupiahInput(form.creditLimit || '0');
      if (creditLimit === null) throw new Error('Batas bon tidak valid.');
      const term = Number(form.creditTermDays);
      if (!Number.isInteger(term) || term < 0 || term > 365) throw new Error('Tempo pembayaran harus 0–365 hari.');
      const body = { name: form.name, phone: form.phone.trim() || null, address: form.address.trim() || null, priceLevel: form.priceLevel, creditLimit, creditTermDays: term, isActive: form.isActive };
      if (editingId) {
        await api(`/api/tenant/customers/${editingId}`, { method: 'PATCH', body });
        setMessage('Pelanggan berhasil diubah.');
      } else {
        await api('/api/tenant/customers', { method: 'POST', body });
        setMessage('Pelanggan berhasil ditambahkan.');
      }
      reset(); await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function removeCustomer(customer: Customer) {
    if (!window.confirm(`Hapus permanen pelanggan "${customer.name}"? Tidak ada masa pemulihan.`)) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await api(`/api/tenant/customers/${customer.id}`, { method: 'DELETE' });
      setMessage('Pelanggan dihapus.'); await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  return (
    <>
      <PageTitle>Pelanggan Tenant</PageTitle>
      <p><Link to={basePath}>← Ruang Manajemen Tenant</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      {canManage && (
        <fieldset>
          <legend>{editingId ? 'Ubah Pelanggan' : 'Tambah Pelanggan'}</legend>
          <form onSubmit={submit}>
            <Field label="Nama pelanggan"><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required minLength={2} /></Field>
            <Field label="Telepon"><input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} /></Field>
            <Field label="Alamat"><input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} /></Field>
            <Field label="Kategori harga">
              <select value={form.priceLevel} onChange={(e) => setForm((f) => ({ ...f, priceLevel: e.target.value as CustomerForm['priceLevel'] }))}>
                <option value="retail">Eceran</option><option value="wholesale">Grosir</option><option value="project">Proyek</option>
              </select>
            </Field>
            <Field label="Batas bon (Rp; 0 = tanpa batas khusus)"><input inputMode="numeric" value={form.creditLimit} onChange={(e) => setForm((f) => ({ ...f, creditLimit: e.target.value }))} /></Field>
            <Field label="Tempo pembayaran (hari)"><input type="number" min="0" max="365" value={form.creditTermDays} onChange={(e) => setForm((f) => ({ ...f, creditTermDays: e.target.value }))} /></Field>
            <label><input type="checkbox" checked={form.isActive} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} /> Aktif</label>
            <br />
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambah Pelanggan'}</button>{' '}
            {editingId && <button type="button" onClick={reset}>Batal</button>}
          </form>
        </fieldset>
      )}
      {customers.length === 0 ? <p>Belum ada pelanggan.</p> : (
        <table>
          <thead><tr><th>Nama</th><th>Telepon</th><th>Alamat</th><th>Harga</th><th>Batas bon</th><th>Tempo</th><th>Status</th><th>Aksi</th></tr></thead>
          <tbody>
            {customers.map((customer) => (
              <tr key={customer.id}>
                <td>{customer.name}</td><td>{customer.phone ?? '-'}</td><td>{customer.address ?? '-'}</td>
                <td>{customer.priceLevel === 'retail' ? 'Eceran' : customer.priceLevel === 'wholesale' ? 'Grosir' : 'Proyek'}</td>
                <td className="num">{customer.creditLimit === 0 ? 'Tanpa batas khusus' : formatRupiah(customer.creditLimit)}</td>
                <td>{customer.creditTermDays} hari</td><td>{customer.isActive ? 'Aktif' : 'Nonaktif'}</td>
                <td>
                  {canManage && (
                    <>
                      <button type="button" onClick={() => { setEditingId(customer.id); setForm({ name: customer.name, phone: customer.phone ?? '', address: customer.address ?? '', priceLevel: customer.priceLevel, creditLimit: String(customer.creditLimit), creditTermDays: String(customer.creditTermDays), isActive: customer.isActive }); setError(null); setMessage(null); window.scrollTo(0, 0); }}>Ubah</button>{' '}
                      <button type="button" disabled={busy} onClick={() => removeCustomer(customer)}>Hapus</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Suppliers

type Supplier = { id: string; name: string; phone: string | null; address: string | null; notes: string | null; isActive: boolean };
type SupplierForm = { name: string; phone: string; address: string; notes: string; isActive: boolean };
const emptySupplierForm: SupplierForm = { name: '', phone: '', address: '', notes: '', isActive: true };

export function SuppliersPage() {
  const { session, basePath } = useTenantCtx();
  const p = session.user.permissions;
  const canView = can(p, 'tenant.suppliers.view');
  const canManage = can(p, 'tenant.suppliers.manage');
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [form, setForm] = useState<SupplierForm>(emptySupplierForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat pemasok.');
      const data = await api<{ suppliers: Supplier[] }>('/api/tenant/suppliers');
      setSuppliers(data.suppliers);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  function reset() { setForm(emptySupplierForm); setEditingId(null); }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null); setMessage(null);
    try {
      const body = { name: form.name, phone: form.phone.trim() || null, address: form.address.trim() || null, notes: form.notes.trim() || null, isActive: form.isActive };
      if (editingId) {
        await api(`/api/tenant/suppliers/${editingId}`, { method: 'PATCH', body });
        setMessage('Pemasok berhasil diubah.');
      } else {
        await api('/api/tenant/suppliers', { method: 'POST', body });
        setMessage('Pemasok berhasil ditambahkan.');
      }
      reset(); await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function removeSupplier(supplier: Supplier) {
    if (!window.confirm(`Hapus permanen pemasok "${supplier.name}"? Tidak ada masa pemulihan.`)) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await api(`/api/tenant/suppliers/${supplier.id}`, { method: 'DELETE' });
      setMessage('Pemasok dihapus.'); await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  return (
    <>
      <PageTitle>Pemasok Tenant</PageTitle>
      <p><Link to={basePath}>← Ruang Manajemen Tenant</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      {canManage && (
        <fieldset>
          <legend>{editingId ? 'Ubah Pemasok' : 'Tambah Pemasok'}</legend>
          <form onSubmit={submit}>
            <Field label="Nama pemasok"><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required minLength={2} /></Field>
            <Field label="Telepon"><input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} /></Field>
            <Field label="Alamat"><input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} /></Field>
            <Field label="Catatan"><input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} maxLength={500} /></Field>
            <label><input type="checkbox" checked={form.isActive} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} /> Aktif</label>
            <br />
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambah Pemasok'}</button>{' '}
            {editingId && <button type="button" onClick={reset}>Batal</button>}
          </form>
        </fieldset>
      )}
      {suppliers.length === 0 ? <p>Belum ada pemasok.</p> : (
        <table>
          <thead><tr><th>Nama</th><th>Telepon</th><th>Alamat</th><th>Catatan</th><th>Status</th><th>Aksi</th></tr></thead>
          <tbody>
            {suppliers.map((supplier) => (
              <tr key={supplier.id}>
                <td>{supplier.name}</td><td>{supplier.phone ?? '-'}</td><td>{supplier.address ?? '-'}</td><td>{supplier.notes ?? '-'}</td>
                <td>{supplier.isActive ? 'Aktif' : 'Nonaktif'}</td>
                <td>
                  {canManage && (
                    <>
                      <button type="button" onClick={() => { setEditingId(supplier.id); setForm({ name: supplier.name, phone: supplier.phone ?? '', address: supplier.address ?? '', notes: supplier.notes ?? '', isActive: supplier.isActive }); setError(null); setMessage(null); window.scrollTo(0, 0); }}>Ubah</button>{' '}
                      <button type="button" disabled={busy} onClick={() => removeSupplier(supplier)}>Hapus</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
