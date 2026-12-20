import { useEffect, useState, type FormEvent } from 'react';
import type { Branch, Customer, Product, StockRow, TenantUser } from '../../shared/api';
import type { TenantRole } from '../../shared/domain';
import { formatQty, formatRupiah, parseQtyInput, parseRupiahInput } from '../../shared/domain';
import { api, errorText, useAsync } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle, roleLabel } from '../components';
import { useTenantContext } from './tenant';

// ---------------------------------------------------------------- Barang

type ProductForm = {
  sku: string;
  name: string;
  category: string;
  baseUnit: string;
  sellUnit: string;
  conversion: string;
  priceRetail: string;
  priceWholesale: string;
  priceProject: string;
  minStock: string;
  isActive: boolean;
};

const emptyProductForm: ProductForm = {
  sku: '',
  name: '',
  category: '',
  baseUnit: '',
  sellUnit: '',
  conversion: '1',
  priceRetail: '',
  priceWholesale: '',
  priceProject: '',
  minStock: '0',
  isActive: true,
};

function milliToDecimalInput(value: number): string {
  const whole = Math.floor(Math.abs(value) / 1000);
  const fraction = String(Math.abs(value) % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${value < 0 ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

function productToForm(product: Product): ProductForm {
  return {
    sku: product.sku,
    name: product.name,
    category: product.category ?? '',
    baseUnit: product.baseUnit,
    sellUnit: product.sellUnit,
    conversion: milliToDecimalInput(product.conversionFactorMilli),
    priceRetail: String(product.priceRetail),
    priceWholesale: product.priceWholesale === null ? '' : String(product.priceWholesale),
    priceProject: product.priceProject === null ? '' : String(product.priceProject),
    minStock: milliToDecimalInput(product.minStockMilli),
    isActive: product.isActive,
  };
}

export function ProductsPage() {
  const { slug } = useTenantContext();
  const state = useAsync((signal) => api<{ products: Product[] }>(`/api/t/${encodeURIComponent(slug)}/products`, { signal }), [slug]);
  const [form, setForm] = useState<ProductForm>(emptyProductForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function set<K extends keyof ProductForm>(key: K, value: ProductForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function reset() {
    setForm(emptyProductForm);
    setEditingId(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    const conversionFactorMilli = parseQtyInput(form.conversion);
    if (!conversionFactorMilli || conversionFactorMilli <= 0) {
      setError('Konversi tidak valid. Contoh: 1 sak = 50 kg, isi 50.');
      return;
    }
    const priceRetail = parseRupiahInput(form.priceRetail);
    if (priceRetail === null) {
      setError('Harga eceran tidak valid.');
      return;
    }
    let priceWholesale: number | null = null;
    if (form.priceWholesale.trim()) {
      priceWholesale = parseRupiahInput(form.priceWholesale);
      if (priceWholesale === null) {
        setError('Harga grosir tidak valid.');
        return;
      }
    }
    let priceProject: number | null = null;
    if (form.priceProject.trim()) {
      priceProject = parseRupiahInput(form.priceProject);
      if (priceProject === null) {
        setError('Harga proyek tidak valid.');
        return;
      }
    }
    const minStockMilli = parseQtyInput(form.minStock || '0');
    if (minStockMilli === null) {
      setError('Stok minimum tidak valid.');
      return;
    }
    const payload = {
      sku: form.sku.trim() || undefined,
      name: form.name,
      category: form.category.trim() || null,
      baseUnit: form.baseUnit,
      sellUnit: form.sellUnit,
      conversionFactorMilli,
      priceRetail,
      priceWholesale,
      priceProject,
      minStockMilli,
      isActive: form.isActive,
    };
    setBusy(true);
    try {
      if (editingId) {
        await api(`/api/t/${encodeURIComponent(slug)}/products/${editingId}`, { method: 'PATCH', body: payload });
        setSuccess('Barang berhasil diubah.');
      } else {
        await api(`/api/t/${encodeURIComponent(slug)}/products`, { method: 'POST', body: payload });
        setSuccess('Barang berhasil ditambahkan.');
      }
      reset();
      state.reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorBox>{state.error}</ErrorBox>;
  const products = state.data?.products ?? [];
  return (
    <>
      <PageTitle>Barang</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      {success && <div className="success">{success}</div>}
      <fieldset>
        <legend>{editingId ? 'Ubah Barang' : 'Tambah Barang'}</legend>
        <form onSubmit={submit}>
          <Field label="Kode / SKU (kosongkan untuk otomatis)">
            <input value={form.sku} onChange={(e) => set('sku', e.target.value)} maxLength={40} />
          </Field>
          <Field label="Nama barang">
            <input value={form.name} onChange={(e) => set('name', e.target.value)} required minLength={2} />
          </Field>
          <Field label="Kategori (opsional)">
            <input value={form.category} onChange={(e) => set('category', e.target.value)} />
          </Field>
          <Field label="Satuan dasar stok (contoh: kg, m3, batang)">
            <input value={form.baseUnit} onChange={(e) => set('baseUnit', e.target.value)} required />
          </Field>
          <Field label="Satuan jual (contoh: sak, m3, batang)">
            <input value={form.sellUnit} onChange={(e) => set('sellUnit', e.target.value)} required />
          </Field>
          <Field label="1 satuan jual = berapa satuan dasar">
            <input type="number" min="0.001" step="0.001" value={form.conversion} onChange={(e) => set('conversion', e.target.value)} required />
          </Field>
          <br />
          <Field label="Harga eceran (Rp)">
            <input inputMode="numeric" value={form.priceRetail} onChange={(e) => set('priceRetail', e.target.value)} required />
          </Field>
          <Field label="Harga grosir (Rp, opsional)">
            <input inputMode="numeric" value={form.priceWholesale} onChange={(e) => set('priceWholesale', e.target.value)} />
          </Field>
          <Field label="Harga proyek (Rp, opsional)">
            <input inputMode="numeric" value={form.priceProject} onChange={(e) => set('priceProject', e.target.value)} />
          </Field>
          <Field label="Stok minimum dalam satuan dasar">
            <input type="number" min="0" step="0.001" value={form.minStock} onChange={(e) => set('minStock', e.target.value)} />
          </Field>
          <label>
            <input type="checkbox" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} /> Aktif dijual
          </label>
          <br />
          <button type="submit" disabled={busy}>
            {busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambah Barang'}
          </button>
          {editingId && (
            <>
              {' '}
              <button type="button" onClick={reset}>
                Batal Ubah
              </button>
            </>
          )}
        </form>
      </fieldset>

      <h2>Daftar Barang</h2>
      {products.length === 0 ? (
        <p>Belum ada barang.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Kode</th>
              <th>Nama</th>
              <th>Satuan</th>
              <th>Harga eceran</th>
              <th>Grosir</th>
              <th>Proyek</th>
              <th>Stok min</th>
              <th>Status</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {products.map((product) => (
              <tr key={product.id}>
                <td>{product.sku}</td>
                <td>
                  {product.name}
                  {product.category ? <><br /><span className="muted">{product.category}</span></> : null}
                </td>
                <td>
                  1 {product.sellUnit} = {formatQty(product.conversionFactorMilli)} {product.baseUnit}
                </td>
                <td className="num">{formatRupiah(product.priceRetail)}</td>
                <td className="num">{product.priceWholesale === null ? '-' : formatRupiah(product.priceWholesale)}</td>
                <td className="num">{product.priceProject === null ? '-' : formatRupiah(product.priceProject)}</td>
                <td className="num">
                  {formatQty(product.minStockMilli)} {product.baseUnit}
                </td>
                <td>{product.isActive ? 'Aktif' : 'Nonaktif'}</td>
                <td>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(product.id);
                      setForm(productToForm(product));
                      setSuccess(null);
                      setError(null);
                      window.scrollTo(0, 0);
                    }}
                  >
                    Ubah
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Pelanggan

type CustomerForm = {
  name: string;
  phone: string;
  address: string;
  priceLevel: 'retail' | 'wholesale' | 'project';
  creditLimit: string;
  creditTermDays: string;
  isActive: boolean;
};

const emptyCustomerForm: CustomerForm = {
  name: '',
  phone: '',
  address: '',
  priceLevel: 'retail',
  creditLimit: '0',
  creditTermDays: '14',
  isActive: true,
};

function customerToForm(customer: Customer): CustomerForm {
  return {
    name: customer.name,
    phone: customer.phone ?? '',
    address: customer.address ?? '',
    priceLevel: customer.priceLevel,
    creditLimit: String(customer.creditLimit),
    creditTermDays: String(customer.creditTermDays),
    isActive: customer.isActive,
  };
}

export function CustomersPage() {
  const { slug } = useTenantContext();
  const state = useAsync((signal) => api<{ customers: Customer[] }>(`/api/t/${encodeURIComponent(slug)}/customers`, { signal }), [slug]);
  const [form, setForm] = useState<CustomerForm>(emptyCustomerForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  function set<K extends keyof CustomerForm>(key: K, value: CustomerForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }
  function reset() {
    setForm(emptyCustomerForm);
    setEditingId(null);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    const creditLimit = parseRupiahInput(form.creditLimit || '0');
    if (creditLimit === null) {
      setError('Batas bon tidak valid.');
      return;
    }
    const creditTermDays = Number(form.creditTermDays);
    if (!Number.isInteger(creditTermDays) || creditTermDays < 0 || creditTermDays > 365) {
      setError('Tempo pembayaran harus 0 sampai 365 hari.');
      return;
    }
    const payload = {
      name: form.name,
      phone: form.phone.trim() || null,
      address: form.address.trim() || null,
      priceLevel: form.priceLevel,
      creditLimit,
      creditTermDays,
      isActive: form.isActive,
    };
    setBusy(true);
    try {
      if (editingId) {
        await api(`/api/t/${encodeURIComponent(slug)}/customers/${editingId}`, { method: 'PATCH', body: payload });
        setSuccess('Pelanggan berhasil diubah.');
      } else {
        await api(`/api/t/${encodeURIComponent(slug)}/customers`, { method: 'POST', body: payload });
        setSuccess('Pelanggan berhasil ditambahkan.');
      }
      reset();
      state.reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  if (state.loading) return <Loading />;
  if (state.error) return <ErrorBox>{state.error}</ErrorBox>;
  const customers = state.data?.customers ?? [];
  return (
    <>
      <PageTitle>Pelanggan Toko</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      {success && <div className="success">{success}</div>}
      <fieldset>
        <legend>{editingId ? 'Ubah Pelanggan' : 'Tambah Pelanggan'}</legend>
        <form onSubmit={submit}>
          <Field label="Nama pelanggan">
            <input value={form.name} onChange={(e) => set('name', e.target.value)} required minLength={2} />
          </Field>
          <Field label="Telepon">
            <input value={form.phone} onChange={(e) => set('phone', e.target.value)} />
          </Field>
          <Field label="Alamat">
            <input value={form.address} onChange={(e) => set('address', e.target.value)} />
          </Field>
          <br />
          <Field label="Kategori harga">
            <select value={form.priceLevel} onChange={(e) => set('priceLevel', e.target.value as CustomerForm['priceLevel'])}>
              <option value="retail">Eceran</option>
              <option value="wholesale">Grosir</option>
              <option value="project">Proyek</option>
            </select>
          </Field>
          <Field label="Batas bon (Rp; 0 = tanpa batas khusus)">
            <input inputMode="numeric" value={form.creditLimit} onChange={(e) => set('creditLimit', e.target.value)} />
          </Field>
          <Field label="Tempo pembayaran (hari)">
            <input type="number" min="0" max="365" value={form.creditTermDays} onChange={(e) => set('creditTermDays', e.target.value)} />
          </Field>
          <label>
            <input type="checkbox" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} /> Aktif
          </label>
          <br />
          <button type="submit" disabled={busy}>
            {busy ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambah Pelanggan'}
          </button>
          {editingId && (
            <>
              {' '}
              <button type="button" onClick={reset}>
                Batal Ubah
              </button>
            </>
          )}
        </form>
      </fieldset>
      <h2>Daftar Pelanggan</h2>
      {customers.length === 0 ? (
        <p>Belum ada pelanggan.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Nama</th>
              <th>Telepon</th>
              <th>Alamat</th>
              <th>Harga</th>
              <th>Batas bon</th>
              <th>Tempo</th>
              <th>Status</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((customer) => (
              <tr key={customer.id}>
                <td>{customer.name}</td>
                <td>{customer.phone ?? '-'}</td>
                <td>{customer.address ?? '-'}</td>
                <td>{customer.priceLevel === 'retail' ? 'Eceran' : customer.priceLevel === 'wholesale' ? 'Grosir' : 'Proyek'}</td>
                <td className="num">{customer.creditLimit === 0 ? 'Tanpa batas khusus' : formatRupiah(customer.creditLimit)}</td>
                <td>{customer.creditTermDays} hari</td>
                <td>{customer.isActive ? 'Aktif' : 'Nonaktif'}</td>
                <td>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(customer.id);
                      setForm(customerToForm(customer));
                      setSuccess(null);
                      setError(null);
                      window.scrollTo(0, 0);
                    }}
                  >
                    Ubah
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Cabang dan Pengguna

type BranchForm = { code: string; name: string; address: string; phone: string; isActive: boolean };
const emptyBranchForm: BranchForm = { code: '', name: '', address: '', phone: '', isActive: true };

type UserForm = {
  name: string;
  email: string;
  password: string;
  role: 'admin' | 'cashier';
  branchIds: string[];
  isActive: boolean;
};

const emptyUserForm: UserForm = { name: '', email: '', password: '', role: 'cashier', branchIds: [], isActive: true };

export function BranchesUsersPage() {
  const { slug, user: currentUser } = useTenantContext();
  const state = useAsync(async (signal) => {
    const [branches, users] = await Promise.all([
      api<{ branches: Branch[] }>(`/api/t/${encodeURIComponent(slug)}/branches`, { signal }),
      api<{ users: TenantUser[] }>(`/api/t/${encodeURIComponent(slug)}/users`, { signal }),
    ]);
    return { branches: branches.branches, users: users.users };
  }, [slug]);

  const [branchForm, setBranchForm] = useState<BranchForm>(emptyBranchForm);
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [userForm, setUserForm] = useState<UserForm>(emptyUserForm);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [userError, setUserError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function resetBranch() {
    setBranchForm(emptyBranchForm);
    setEditingBranchId(null);
  }
  function resetUser() {
    setUserForm(emptyUserForm);
    setEditingUserId(null);
  }

  async function submitBranch(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      const body = {
        code: branchForm.code,
        name: branchForm.name,
        address: branchForm.address.trim() || null,
        phone: branchForm.phone.trim() || null,
        isActive: branchForm.isActive,
      };
      if (editingBranchId) {
        await api(`/api/t/${encodeURIComponent(slug)}/branches/${editingBranchId}`, { method: 'PATCH', body });
        setSuccess('Cabang berhasil diubah.');
      } else {
        await api(`/api/t/${encodeURIComponent(slug)}/branches`, { method: 'POST', body });
        setSuccess('Cabang berhasil ditambahkan.');
      }
      resetBranch();
      state.reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitUser(event: FormEvent) {
    event.preventDefault();
    setUserError(null);
    setSuccess(null);
    if (!editingUserId && userForm.password.length < 8) {
      setUserError('Kata sandi minimal 8 karakter.');
      return;
    }
    if (editingUserId && userForm.password && userForm.password.length < 8) {
      setUserError('Kata sandi baru minimal 8 karakter. Kosongkan bila tidak diubah.');
      return;
    }
    if (userForm.role === 'cashier' && userForm.branchIds.length === 0) {
      setUserError('Pilih minimal satu cabang untuk kasir.');
      return;
    }
    setBusy(true);
    try {
      if (editingUserId) {
        const editing = state.data?.users.find((u) => u.id === editingUserId);
        const body: Record<string, unknown> = { name: userForm.name, isActive: userForm.isActive };
        if (userForm.password) body.password = userForm.password;
        if (editing?.role === 'cashier') body.branchIds = userForm.branchIds;
        await api(`/api/t/${encodeURIComponent(slug)}/users/${editingUserId}`, { method: 'PATCH', body });
        setSuccess('Pengguna berhasil diubah.');
      } else {
        await api(`/api/t/${encodeURIComponent(slug)}/users`, {
          method: 'POST',
          body: {
            name: userForm.name,
            email: userForm.email,
            password: userForm.password,
            role: userForm.role,
            branchIds: userForm.role === 'cashier' ? userForm.branchIds : [],
          },
        });
        setSuccess('Pengguna berhasil ditambahkan.');
      }
      resetUser();
      state.reload();
    } catch (err) {
      setUserError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (state.loading) return <Loading />;
  if (state.error) return <ErrorBox>{state.error}</ErrorBox>;
  const branches = state.data?.branches ?? [];
  const users = state.data?.users ?? [];
  const branchName = new Map(branches.map((b) => [b.id, b.name]));

  return (
    <>
      <PageTitle>Cabang &amp; Pengguna</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      <ErrorBox>{userError}</ErrorBox>
      {success && <div className="success">{success}</div>}

      <h2>Cabang</h2>
      <fieldset>
        <legend>{editingBranchId ? 'Ubah Cabang' : 'Tambah Cabang'}</legend>
        <form onSubmit={submitBranch}>
          <Field label="Kode cabang">
            <input value={branchForm.code} onChange={(e) => setBranchForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} required minLength={2} maxLength={16} />
          </Field>
          <Field label="Nama cabang">
            <input value={branchForm.name} onChange={(e) => setBranchForm((f) => ({ ...f, name: e.target.value }))} required minLength={2} />
          </Field>
          <Field label="Alamat">
            <input value={branchForm.address} onChange={(e) => setBranchForm((f) => ({ ...f, address: e.target.value }))} />
          </Field>
          <Field label="Telepon">
            <input value={branchForm.phone} onChange={(e) => setBranchForm((f) => ({ ...f, phone: e.target.value }))} />
          </Field>
          <label>
            <input type="checkbox" checked={branchForm.isActive} onChange={(e) => setBranchForm((f) => ({ ...f, isActive: e.target.checked }))} /> Aktif
          </label>
          <br />
          <button type="submit" disabled={busy}>{editingBranchId ? 'Simpan Perubahan' : 'Tambah Cabang'}</button>
          {editingBranchId && (
            <>
              {' '}
              <button type="button" onClick={resetBranch}>Batal Ubah</button>
            </>
          )}
        </form>
      </fieldset>
      <table>
        <thead>
          <tr>
            <th>Kode</th>
            <th>Nama</th>
            <th>Alamat</th>
            <th>Telepon</th>
            <th>Status</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>
          {branches.map((branch) => (
            <tr key={branch.id}>
              <td>{branch.code}</td>
              <td>{branch.name}</td>
              <td>{branch.address ?? '-'}</td>
              <td>{branch.phone ?? '-'}</td>
              <td>{branch.isActive ? 'Aktif' : 'Nonaktif'}</td>
              <td>
                <button
                  type="button"
                  onClick={() => {
                    setEditingBranchId(branch.id);
                    setBranchForm({ code: branch.code, name: branch.name, address: branch.address ?? '', phone: branch.phone ?? '', isActive: branch.isActive });
                    setError(null);
                    setSuccess(null);
                  }}
                >
                  Ubah
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Pengguna</h2>
      <fieldset>
        <legend>{editingUserId ? 'Ubah Pengguna' : 'Tambah Pengguna'}</legend>
        <form onSubmit={submitUser}>
          <Field label="Nama">
            <input value={userForm.name} onChange={(e) => setUserForm((f) => ({ ...f, name: e.target.value }))} required minLength={2} />
          </Field>
          <Field label="Email">
            <input type="email" value={userForm.email} onChange={(e) => setUserForm((f) => ({ ...f, email: e.target.value }))} required disabled={Boolean(editingUserId)} />
          </Field>
          {editingUserId ? (
            <span className="muted"> Peran: {roleLabel(state.data?.users.find((u) => u.id === editingUserId)?.role ?? '')} (tidak dapat diubah di sini)</span>
          ) : (
            <Field label="Peran">
              <select value={userForm.role} onChange={(e) => setUserForm((f) => ({ ...f, role: e.target.value as 'admin' | 'cashier' }))}>
                <option value="cashier">Kasir</option>
                {currentUser.role === 'owner' && <option value="admin">Admin</option>}
              </select>
            </Field>
          )}
          <Field label={editingUserId ? 'Kata sandi baru (kosongkan bila tidak diubah)' : 'Kata sandi (minimal 8 karakter)'}>
            <input type="password" value={userForm.password} onChange={(e) => setUserForm((f) => ({ ...f, password: e.target.value }))} required={!editingUserId} minLength={8} autoComplete="new-password" />
          </Field>
          {editingUserId && (
            <label>
              <input type="checkbox" checked={userForm.isActive} onChange={(e) => setUserForm((f) => ({ ...f, isActive: e.target.checked }))} /> Aktif
            </label>
          )}
          <div>
            <span className="muted">Cabang yang ditugaskan (wajib untuk kasir):</span>
            {branches.filter((b) => b.isActive).map((branch) => (
              <label key={branch.id}>
                <input
                  type="checkbox"
                  checked={userForm.branchIds.includes(branch.id)}
                  onChange={(e) =>
                    setUserForm((f) => ({
                      ...f,
                      branchIds: e.target.checked ? [...f.branchIds, branch.id] : f.branchIds.filter((id) => id !== branch.id),
                    }))
                  }
                />{' '}
                {branch.name}
              </label>
            ))}
          </div>
          <button type="submit" disabled={busy}>{editingUserId ? 'Simpan Perubahan' : 'Tambah Pengguna'}</button>
          {editingUserId && (
            <>
              {' '}
              <button type="button" onClick={resetUser}>Batal Ubah</button>
            </>
          )}
        </form>
      </fieldset>
      <table>
        <thead>
          <tr>
            <th>Nama</th>
            <th>Email</th>
            <th>Peran</th>
            <th>Cabang</th>
            <th>Status</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => {
            const editable = currentUser.role === 'owner' ? user.role !== 'owner' : user.role === 'cashier';
            return (
              <tr key={user.id}>
                <td>{user.name}</td>
                <td>{user.email}</td>
                <td>{roleLabel(user.role)}</td>
                <td>{user.role === 'cashier' ? user.branchIds.map((id) => branchName.get(id) ?? id).join(', ') : 'Semua cabang'}</td>
                <td>{user.isActive ? 'Aktif' : 'Nonaktif'}</td>
                <td>
                  {editable ? (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingUserId(user.id);
                        setUserForm({
                          name: user.name,
                          email: user.email,
                          password: '',
                          role: user.role === 'admin' ? 'admin' : 'cashier',
                          branchIds: user.branchIds,
                          isActive: user.isActive,
                        });
                        setUserError(null);
                        setSuccess(null);
                      }}
                    >
                      Ubah
                    </button>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

// ---------------------------------------------------------------- Stok

export function StockPage() {
  const { slug, user } = useTenantContext();
  const branchesState = useAsync((signal) => api<{ branches: Branch[] }>(`/api/t/${encodeURIComponent(slug)}/branches`, { signal }), [slug]);
  const [branchId, setBranchId] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!branchesState.data) return;
    const active = branchesState.data.branches.filter((b) => b.isActive);
    setBranchId((current) => (active.some((b) => b.id === current) ? current : active[0]?.id ?? ''));
  }, [branchesState.data]);
  const stockState = useAsync(
    (signal) =>
      branchId
        ? api<{ stocks: StockRow[] }>(`/api/t/${encodeURIComponent(slug)}/stocks?branchId=${encodeURIComponent(branchId)}`, { signal })
        : Promise.resolve(null),
    [slug, branchId, version],
  );
  const [opening, setOpening] = useState({ productId: '', qty: '', note: '' });
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submitOpening(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    const qtyMilli = parseQtyInput(opening.qty);
    if (!qtyMilli) {
      setError('Jumlah stok awal tidak valid. Isi angka lebih dari nol, maksimal 3 desimal.');
      return;
    }
    if (!opening.productId) {
      setError('Pilih barang terlebih dahulu.');
      return;
    }
    if (!opening.note.trim()) {
      setError('Catatan wajib diisi.');
      return;
    }
    setBusy(true);
    try {
      await api(`/api/t/${encodeURIComponent(slug)}/stocks/opening`, {
        method: 'POST',
        body: { branchId, productId: opening.productId, qtyMilli, note: opening.note.trim() },
      });
      setSuccess('Stok awal berhasil dicatat.');
      setOpening({ productId: '', qty: '', note: '' });
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (branchesState.loading) return <Loading />;
  if (branchesState.error) return <ErrorBox>{branchesState.error}</ErrorBox>;
  const branches = (branchesState.data?.branches ?? []).filter((b) => b.isActive);
  const stocks = stockState.data?.stocks ?? [];
  const selectedProduct = stocks.find((s) => s.productId === opening.productId);
  return (
    <>
      <PageTitle>Stok</PageTitle>
      <ErrorBox>{error}</ErrorBox>
      {success && <div className="success">{success}</div>}
      {branches.length === 0 ? (
        <p>Belum ada cabang aktif.</p>
      ) : (
        <>
          <p>
            <Field label="Cabang">
              <select value={branchId} onChange={(e) => { setBranchId(e.target.value); setOpening({ productId: '', qty: '', note: '' }); }}>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>{branch.code} — {branch.name}</option>
                ))}
              </select>
            </Field>{' '}
            <button type="button" onClick={() => setVersion((v) => v + 1)}>Muat ulang</button>
          </p>
          {stockState.error && <ErrorBox>{stockState.error}</ErrorBox>}
          {stockState.loading ? (
            <Loading />
          ) : stocks.length === 0 ? (
            <p>Belum ada barang aktif.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Kode</th>
                  <th>Barang</th>
                  <th>Stok saat ini</th>
                  <th>Stok minimum</th>
                  <th>Keterangan</th>
                </tr>
              </thead>
              <tbody>
                {stocks.map((row) => (
                  <tr key={row.productId}>
                    <td>{row.sku}</td>
                    <td>{row.name}</td>
                    <td className="num">{formatQty(row.qtyMilli)} {row.baseUnit}</td>
                    <td className="num">{formatQty(row.minStockMilli)} {row.baseUnit}</td>
                    <td>{row.isLow ? 'Menipis' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {(user.role === 'owner' || user.role === 'admin') && (
            <fieldset>
              <legend>Catat Stok Awal</legend>
              <p className="muted">Satu barang per cabang hanya dapat dicatat sekali dari layar ini. Jumlah diisi dalam satuan dasar barang.</p>
              <form onSubmit={submitOpening}>
                <Field label="Barang">
                  <select value={opening.productId} onChange={(e) => setOpening((o) => ({ ...o, productId: e.target.value }))} required>
                    <option value="">Pilih barang</option>
                    {stocks.map((row) => (
                      <option key={row.productId} value={row.productId}>
                        {row.sku} — {row.name} ({row.baseUnit})
                      </option>
                    ))}
                  </select>
                </Field>{' '}
                <Field label={`Jumlah dalam satuan dasar${selectedProduct ? ` (${selectedProduct.baseUnit})` : ''}`}>
                  <input type="number" min="0.001" step="0.001" value={opening.qty} onChange={(e) => setOpening((o) => ({ ...o, qty: e.target.value }))} required />
                </Field>{' '}
                <Field label="Catatan">
                  <input value={opening.note} onChange={(e) => setOpening((o) => ({ ...o, note: e.target.value }))} required placeholder="contoh: stok awal gudang" />
                </Field>{' '}
                <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Catat Stok Awal'}</button>
              </form>
            </fieldset>
          )}
        </>
      )}
    </>
  );
}
