import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { can } from '../types';
import { formatDateTime, formatRupiah, parseRupiahInput } from '../../shared/domain';
import { api, errorText, newKey } from '../lib/api';
import { ErrorBox, Field, Loading, MoneyInput, PageTitle } from '../components';
import { useStoreCtx } from './Store';

type CashAccount = { id: string; name: string; kind: 'cash' | 'bank'; balance: number };
type CashShift = {
  id: string;
  cashierName: string;
  openingBalance: number;
  openedAt: string;
  closedAt: string | null;
  countedBalance: number | null;
  systemBalance: number | null;
  difference: number | null;
  closeNote: string | null;
  status: 'open' | 'closed';
};
type CashMovement = {
  id: string;
  accountName: string;
  direction: 'in' | 'out';
  amount: number;
  category: string;
  note: string | null;
  createdByName: string;
  createdAt: string;
  shiftId: string | null;
  refType: string | null;
};
type CashData = { accounts: CashAccount[]; openShift: (CashShift & { systemBalance: number }) | null; movements: CashMovement[]; recentShifts: CashShift[] };

export function CashPage() {
  const { session, store, storeBase } = useStoreCtx();
  const p = session.user.permissions;
  const canView = can(p, 'store.cash.view');
  const canShift = can(p, 'store.cash.shift');
  const canManage = can(p, 'store.cash.manage');
  const [data, setData] = useState<CashData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openBalance, setOpenBalance] = useState('0');
  const [openKey, setOpenKey] = useState(() => newKey('shift'));
  const [counted, setCounted] = useState('');
  const [closeNote, setCloseNote] = useState('');
  const [movement, setMovement] = useState({ accountId: '', direction: 'in' as 'in' | 'out', amount: '', category: '', note: '' });

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat kas dan shift.');
      const result = await api<CashData>(`/api/tenant/stores/${store.id}/cash`);
      setData(result);
      setCounted(result.openShift ? String(result.openShift.systemBalance) : '');
      setMovement((current) => ({ ...current, accountId: current.accountId || result.accounts.find((account) => account.kind === 'cash')?.id || result.accounts[0]?.id || '' }));
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function submitOpen(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null); setMessage(null);
    try {
      const value = parseRupiahInput(openBalance);
      if (value === null) throw new Error('Saldo awal shift harus berupa angka Rupiah.');
      await api(`/api/tenant/stores/${store.id}/cash/shifts/open`, { method: 'POST', body: { idempotencyKey: openKey, openingBalance: value } });
      setMessage('Shift dibuka. Kas awal sudah tercatat.');
      setOpenKey(newKey('shift')); setOpenBalance('0');
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function submitClose(event: FormEvent) {
    event.preventDefault();
    if (!data?.openShift) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      const value = parseRupiahInput(counted);
      if (value === null) throw new Error('Kas fisik hasil hitung harus berupa angka Rupiah.');
      const result = await api<{ shift: CashShift }>(`/api/tenant/stores/${store.id}/cash/shifts/${data.openShift.id}/close`, {
        method: 'POST', body: { countedBalance: value, note: closeNote.trim() || null },
      });
      setMessage(`Shift ditutup. Selisih kas: ${formatRupiah(result.shift.difference ?? 0)}.`);
      setCloseNote('');
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function submitMovement(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null); setMessage(null);
    try {
      const value = parseRupiahInput(movement.amount);
      if (value === null || value <= 0) throw new Error('Nominal kas masuk/keluar harus angka Rupiah lebih dari nol.');
      if (!movement.accountId) throw new Error('Pilih akun kas/bank.');
      if (movement.category.trim().length < 2) throw new Error('Kategori kas wajib diisi.');
      if (movement.note.trim().length < 2) throw new Error('Catatan kas wajib diisi.');
      await api(`/api/tenant/stores/${store.id}/cash/movements`, {
        method: 'POST', body: { accountId: movement.accountId, direction: movement.direction, amount: value, category: movement.category.trim(), note: movement.note.trim() },
      });
      setMessage('Mutasi kas berhasil dicatat.');
      setMovement((current) => ({ ...current, amount: '', category: '', note: '' }));
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  if (!canView) return <><PageTitle>Kas &amp; Shift — {store.name}</PageTitle><ErrorBox>{error ?? 'Anda tidak memiliki izin melihat kas dan shift.'}</ErrorBox></>;
  return (
    <>
      <PageTitle>Kas &amp; Shift — {store.name}</PageTitle>
      <p><Link to={storeBase}>← Ruang Toko</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}

      <h2>Shift Kasir</h2>
      {data?.openShift ? (
        <div className="info">
          <p>
            <strong>Shift terbuka</strong> oleh {data.openShift.cashierName} sejak {formatDateTime(data.openShift.openedAt)}.<br />
            Saldo awal: {formatRupiah(data.openShift.openingBalance)} · Kas sistem: <strong>{formatRupiah(data.openShift.systemBalance)}</strong>
          </p>
          {canShift && (
            <form onSubmit={submitClose}>
              <Field label="Kas fisik hasil hitung (Rp)"><MoneyInput value={counted} onChange={setCounted} required /></Field>{' '}
              <Field label="Catatan tutup shift (wajib bila ada selisih)"><input value={closeNote} onChange={(e) => setCloseNote(e.target.value)} maxLength={500} /></Field>{' '}
              <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Tutup Shift'}</button>
            </form>
          )}
        </div>
      ) : (
        <>
          <p>Belum ada shift terbuka.</p>
          {canShift && (
            <form onSubmit={submitOpen}>
              <Field label="Saldo awal kas shift (Rp)"><MoneyInput value={openBalance} onChange={setOpenBalance} required /></Field>{' '}
              <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Buka Shift'}</button>
            </form>
          )}
        </>
      )}

      <h2>Akun Kas &amp; Bank</h2>
      {data && data.accounts.length > 0 ? (
        <table>
          <thead><tr><th>Akun</th><th>Jenis</th><th>Saldo</th></tr></thead>
          <tbody>
            {data.accounts.map((account) => (
              <tr key={account.id}><td>{account.name}</td><td>{account.kind === 'cash' ? 'Kas' : 'Bank'}</td><td className="num">{formatRupiah(account.balance)}</td></tr>
            ))}
          </tbody>
        </table>
      ) : <p>Belum ada akun kas.</p>}

      {canManage && (
        <fieldset>
          <legend>Kas Masuk / Keluar</legend>
          <form onSubmit={submitMovement}>
            <Field label="Akun kas/bank">
              <select value={movement.accountId} onChange={(e) => setMovement((m) => ({ ...m, accountId: e.target.value }))} required>
                <option value="">Pilih akun</option>
                {data?.accounts.map((account) => <option key={account.id} value={account.id}>{account.name} ({account.kind === 'cash' ? 'Kas' : 'Bank'})</option>)}
              </select>
            </Field>{' '}
            <Field label="Arah kas">
              <select value={movement.direction} onChange={(e) => setMovement((m) => ({ ...m, direction: e.target.value as 'in' | 'out' }))}>
                <option value="in">Kas masuk</option><option value="out">Kas keluar</option>
              </select>
            </Field>{' '}
            <Field label="Nominal (Rp)"><MoneyInput value={movement.amount} onChange={(value) => setMovement((m) => ({ ...m, amount: value }))} required /></Field>{' '}
            <Field label="Kategori"><input value={movement.category} onChange={(e) => setMovement((m) => ({ ...m, category: e.target.value }))} required maxLength={60} /></Field>{' '}
            <Field label="Catatan"><input value={movement.note} onChange={(e) => setMovement((m) => ({ ...m, note: e.target.value }))} required maxLength={300} /></Field>{' '}
            <br /><button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Catat Kas Masuk/Keluar'}</button>
          </form>
        </fieldset>
      )}

      <h2>Mutasi Kas Terbaru</h2>
      {data && data.movements.length > 0 ? (
        <table>
          <thead><tr><th>Waktu</th><th>Akun</th><th>Kategori</th><th>Masuk</th><th>Keluar</th><th>Catatan</th><th>Petugas</th></tr></thead>
          <tbody>
            {data.movements.map((row) => (
              <tr key={row.id}>
                <td>{formatDateTime(row.createdAt)}</td><td>{row.accountName}</td><td>{row.category}</td>
                <td className="num">{row.direction === 'in' ? formatRupiah(row.amount) : ''}</td>
                <td className="num">{row.direction === 'out' ? formatRupiah(row.amount) : ''}</td>
                <td>{row.note ?? '-'}</td><td>{row.createdByName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p>Belum ada mutasi kas.</p>}

      {data && data.recentShifts.length > 0 && (
        <>
          <h2>Riwayat Shift</h2>
          <table>
            <thead><tr><th>Dibuka</th><th>Kasir</th><th>Saldo Awal</th><th>Kas Sistem</th><th>Kas Fisik</th><th>Selisih</th><th>Status</th><th>Catatan</th></tr></thead>
            <tbody>
              {data.recentShifts.map((shift) => (
                <tr key={shift.id}>
                  <td>{formatDateTime(shift.openedAt)}</td><td>{shift.cashierName}</td><td className="num">{formatRupiah(shift.openingBalance)}</td>
                  <td className="num">{shift.systemBalance === null ? '-' : formatRupiah(shift.systemBalance)}</td>
                  <td className="num">{shift.countedBalance === null ? '-' : formatRupiah(shift.countedBalance)}</td>
                  <td className="num">{shift.difference === null ? '-' : formatRupiah(shift.difference)}</td>
                  <td>{shift.status === 'open' ? 'Terbuka' : 'Ditutup'}</td><td>{shift.closeNote ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
