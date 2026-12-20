export async function all<T>(db: D1Database, query: string, ...params: unknown[]): Promise<T[]> {
  const result = await db.prepare(query).bind(...params).all<T>();
  return result.results ?? [];
}

export async function one<T>(db: D1Database, query: string, ...params: unknown[]): Promise<T | null> {
  return (await db.prepare(query).bind(...params).first<T>()) ?? null;
}

export async function run(db: D1Database, query: string, ...params: unknown[]): Promise<D1Result> {
  return db.prepare(query).bind(...params).run();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function addMsIso(ms: number, from: Date = new Date()): string {
  return new Date(from.getTime() + ms).toISOString();
}

export function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

export function isUniqueConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed/i.test(message);
}

export function isStockConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /CHECK constraint failed: qty_milli >= 0/i.test(message) || /CHECK constraint failed: branch_stocks/i.test(message);
}
