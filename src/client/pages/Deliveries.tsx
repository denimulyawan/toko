import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { can } from '../types';
import { formatDateTime, formatQty, parseQtyInput } from '../../shared/domain';
import { api, errorText } from '../lib/api';
import { ErrorBox, Field, Loading, PageTitle } from '../components';
import { useStoreCtx } from './Store';

type DeliveryItem = { id: string; saleItemId: string; productName: string; unitName: string; qtyMilli: number; qtyReceivedMilli: number };
type Delivery = {
  id: string; deliveryNo: string; saleId: string; invoiceNo: string; customerName: string | null;
  recipientName: string; recipientPhone: string | null; address: string; driverName: string; vehicle: string | null; note: string | null;
  status: 'prepared' | 'in_transit' | 'partial' | 'received' | 'cancelled';
  cancelReason: string | null; createdByName: string; createdAt: string; updatedAt: string; items: DeliveryItem[];
};

function qtyToInput(qtyMilli: number): string {
  const whole = Math.floor(Math.abs(qtyMilli) / 1000);
  const frac = String(Math.abs(qtyMilli) % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${whole}${frac ? `.${frac}` : ''}`;
}

function deliveryStatus(status: Delivery['status']): string {
  return status === 'prepared' ? 'Disiapkan' : status === 'in_transit' ? 'Dalam perjalanan' : status === 'partial' ? 'Diterima sebagian' : status === 'received' ? 'Diterima' : 'Dibatalkan';
}

export function DeliveriesPage() {
  const { session, store, storeBase } = useStoreCtx();
  const p = session.user.permissions;
  const canView = can(p, 'store.delivery.view');
  const canManage = can(p, 'store.delivery.manage');
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [receiving, setReceiving] = useState<Delivery | null>(null);
  const [receiveQty, setReceiveQty] = useState<Record<string, string>>({});

  async function load() {
    setLoading(true); setError(null);
    try {
      if (!canView) throw new Error('Anda tidak memiliki izin melihat pengiriman.');
      const data = await api<{ deliveries: Delivery[] }>(`/api/tenant/stores/${store.id}/deliveries`);
      setDeliveries(data.deliveries);
    } catch (err) { setError(errorText(err)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function dispatch(delivery: Delivery) {
    setBusy(true); setError(null); setMessage(null);
    try {
      await api(`/api/tenant/stores/${store.id}/deliveries/${delivery.id}/dispatch`, { method: 'POST', body: {} });
      setMessage(`Pengiriman ${delivery.deliveryNo} dalam perjalanan.`);
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  async function cancel(delivery: Delivery) {
    const reason = window.prompt(`Batalkan pengiriman ${delivery.deliveryNo}? Tulis alasan pembatalan.`);
    if (!reason) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await api(`/api/tenant/stores/${store.id}/deliveries/${delivery.id}/cancel`, { method: 'POST', body: { reason } });
      setMessage(`Pengiriman ${delivery.deliveryNo} dibatalkan.`);
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  function openReceive(delivery: Delivery) {
    setReceiving(delivery);
    setReceiveQty(Object.fromEntries(delivery.items.filter((item) => item.qtyMilli > item.qtyReceivedMilli).map((item) => [item.id, qtyToInput(item.qtyMilli - item.qtyReceivedMilli)])));
    setError(null); setMessage(null);
  }

  async function submitReceive(event: FormEvent) {
    event.preventDefault();
    if (!receiving) return;
    setError(null); setMessage(null);
    const items: { deliveryItemId: string; qtyMilli: number }[] = [];
    for (const item of receiving.items) {
      const text = receiveQty[item.id]?.trim() ?? '';
      if (!text) continue;
      const qtyMilli = parseQtyInput(text);
      if (!qtyMilli) { setError(`Jumlah diterima ${item.productName} tidak valid.`); return; }
      items.push({ deliveryItemId: item.id, qtyMilli });
    }
    if (items.length === 0) { setError('Isi jumlah diterima untuk minimal satu barang.'); return; }
    setBusy(true);
    try {
      await api(`/api/tenant/stores/${store.id}/deliveries/${receiving.id}/receive`, { method: 'POST', body: { items } });
      setMessage(`Penerimaan pengiriman ${receiving.deliveryNo} tercatat.`);
      setReceiving(null); setReceiveQty({});
      await load();
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading />;
  if (!canView) return <><PageTitle>Pengiriman — {store.name}</PageTitle><ErrorBox>{error ?? 'Anda tidak memiliki izin melihat pengiriman.'}</ErrorBox></>;
  return (
    <>
      <PageTitle>Pengiriman — {store.name}</PageTitle>
      <p><Link to={storeBase}>← Ruang Toko</Link></p>
      <ErrorBox>{error}</ErrorBox>
      {message && <div className="success">{message}</div>}
      <p className="muted">Pengiriman dibuat dari halaman Nota Penjualan. Pengiriman tidak mengubah stok lagi.</p>
      {receiving && (
        <fieldset>
          <legend>Terima Pengiriman {receiving.deliveryNo}</legend>
          <p>Penerima: {receiving.recipientName} · {receiving.address}</p>
          <form onSubmit={submitReceive}>
            {receiving.items.filter((item) => item.qtyMilli > item.qtyReceivedMilli).map((item) => (
              <div key={item.id}>
                <strong>{item.productName}</strong> ({item.unitName}) — sisa belum diterima {formatQty(item.qtyMilli - item.qtyReceivedMilli)} {' '}
                <Field label={`Jumlah diterima ${item.productName}`}>
                  <input type="number" min="0" step="0.001" value={receiveQty[item.id] ?? ''} onChange={(e) => setReceiveQty((current) => ({ ...current, [item.id]: e.target.value }))} required />
                </Field>
              </div>
            ))}
            <button type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Catat Penerimaan Barang'}</button>{' '}
            <button type="button" onClick={() => { setReceiving(null); setError(null); }} disabled={busy}>Batal</button>
          </form>
        </fieldset>
      )}
      <h2>Daftar Pengiriman</h2>
      {deliveries.length === 0 ? <p>Belum ada pengiriman.</p> : (
        <table>
          <thead><tr><th>Nomor</th><th>Nota</th><th>Penerima &amp; Alamat</th><th>Pengemudi</th><th>Status</th><th>Barang</th><th>Dibuat</th><th>Aksi</th></tr></thead>
          <tbody>
            {deliveries.map((delivery) => (
              <tr key={delivery.id}>
                <td>{delivery.deliveryNo}</td><td>{delivery.invoiceNo}</td>
                <td>{delivery.recipientName}<br /><span className="muted">{delivery.recipientPhone ?? '-'} · {delivery.address}</span></td>
                <td>{delivery.driverName}<br /><span className="muted">{delivery.vehicle ?? '-'}</span></td>
                <td>{deliveryStatus(delivery.status)}{delivery.cancelReason ? <><br /><span className="muted">{delivery.cancelReason}</span></> : null}</td>
                <td>{delivery.items.map((item) => <div key={item.id}>{item.productName}: kirim {formatQty(item.qtyMilli)} {item.unitName}, diterima {formatQty(item.qtyReceivedMilli)} {item.unitName}</div>)}</td>
                <td>{formatDateTime(delivery.createdAt)}<br /><span className="muted">oleh {delivery.createdByName}</span></td>
                <td>
                  {canManage && delivery.status === 'prepared' && <button type="button" disabled={busy} onClick={() => dispatch(delivery)}>Kirim</button>}{' '}
                  {canManage && ['in_transit', 'partial'].includes(delivery.status) && <button type="button" disabled={busy} onClick={() => openReceive(delivery)}>Terima</button>}{' '}
                  {canManage && !['received', 'cancelled'].includes(delivery.status) && <button type="button" className="danger" disabled={busy} onClick={() => cancel(delivery)}>Batalkan</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
