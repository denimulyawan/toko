import { jakartaDateString } from '../../shared/domain';
import { AppError } from './http';
import { one } from './db';

/** Menolak transaksi bila periode bulan dari tanggal bisnis sudah ditutup. */
export async function assertPeriodOpen(db: D1Database, date: string = jakartaDateString()): Promise<void> {
  const period = date.slice(0, 7);
  const closed = await one<{ period: string }>(db, 'SELECT period FROM period_closes WHERE period = ?', period);
  if (closed) {
    throw new AppError(409, 'PERIOD_CLOSED', `Periode ${period} sudah ditutup. Buka kembali periode lewat menu Kunci Periode bila transaksi ini memang diperlukan.`);
  }
}
