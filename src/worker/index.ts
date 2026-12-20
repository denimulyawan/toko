import { Hono } from 'hono';
import type { AppEnv } from './types';
import { authRoutes } from './routes/auth';
import { platformRoutes } from './routes/platform';
import { tenantRoutes } from './routes/tenant';
import { errorResponse, ok } from './lib/http';
import { one } from './lib/db';

const app = new Hono<AppEnv>();

app.get('/api/health', async (c) => {
  let database = 'ok';
  try {
    await one(c.env.PLATFORM_DB, 'SELECT 1 AS ok');
  } catch {
    database = 'error';
  }
  return ok(c, { status: database === 'ok' ? 'ok' : 'degraded', database, time: new Date().toISOString() });
});

app.route('/api/auth', authRoutes);
app.route('/api/platform', platformRoutes);
app.route('/api/tenant', tenantRoutes);

app.all('/api/*', (c) => {
  return c.json({ error: { code: 'NOT_FOUND', message: 'Endpoint API tidak ditemukan.' } }, 404);
});

app.notFound((c) => {
  if (new URL(c.req.url).pathname.startsWith('/api/')) {
    return c.json({ error: { code: 'NOT_FOUND', message: 'Endpoint API tidak ditemukan.' } }, 404);
  }
  if (c.env.ASSETS) return c.env.ASSETS.fetch(c.req.raw);
  return c.text('Halaman belum tersedia. Jalankan build antarmuka terlebih dahulu.', 404);
});

app.onError((error, c) => errorResponse(error, c));

export default app;
