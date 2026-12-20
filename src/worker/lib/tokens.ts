import type { Env } from '../types';
import { ACTIVATION_TTL_MS, RESET_TTL_MS } from './auth';
import { addMsIso, nowIso, run } from './db';
import { randomToken, sha256Hex } from './crypto';

export type AuthTokenPurpose = 'activation' | 'password_reset';

export type IssuedToken = {
  token: string;
  expiresAt: string;
};

export async function issueAuthToken(
  env: Env,
  input: { accountType: 'platform' | 'tenant'; tenantId?: string | null; userId: string; purpose: AuthTokenPurpose },
): Promise<IssuedToken> {
  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  const createdAt = nowIso();
  const expiresAt = addMsIso(input.purpose === 'activation' ? ACTIVATION_TTL_MS : RESET_TTL_MS);
  // Hanya satu token aktif per akun+tujuan: token lama dibatalkan.
  await run(
    env.PLATFORM_DB,
    "DELETE FROM auth_tokens WHERE account_type = ? AND user_id = ? AND purpose = ? AND used_at IS NULL",
    input.accountType,
    input.userId,
    input.purpose,
  );
  await run(
    env.PLATFORM_DB,
    `INSERT INTO auth_tokens (token_hash, account_type, tenant_id, user_id, purpose, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    tokenHash,
    input.accountType,
    input.accountType === 'tenant' ? input.tenantId ?? null : null,
    input.userId,
    input.purpose,
    expiresAt,
    createdAt,
  );
  return { token, expiresAt };
}

export type ConsumedToken = {
  account_type: 'platform' | 'tenant';
  tenant_id: string | null;
  user_id: string;
  purpose: AuthTokenPurpose;
};

/** Menandai token satu kali pakai. Mengembalikan null bila tidak ada, kedaluwarsa, atau sudah dipakai. */
export async function consumeAuthToken(env: Env, rawToken: string, purpose: AuthTokenPurpose): Promise<ConsumedToken | null> {
  const tokenHash = await sha256Hex(rawToken);
  const now = nowIso();
  const row = await env.PLATFORM_DB
    .prepare(
      `UPDATE auth_tokens SET used_at = ?
       WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?
       RETURNING account_type, tenant_id, user_id, purpose`,
    )
    .bind(now, tokenHash, purpose, now)
    .first<ConsumedToken>();
  return row ?? null;
}

export function buildActivationUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/$/, '')}/aktivasi?token=${encodeURIComponent(token)}`;
}

export function buildResetUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(token)}`;
}
