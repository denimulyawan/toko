import type { Env } from '../types';
import { nowIso, run } from './db';
import { uuid } from './crypto';

export type OutgoingEmail = {
  to: string;
  subject: string;
  text: string;
};

/**
 * Menyimpan email ke outbox lalu mencoba mengirim melalui Resend bila dikonfigurasi.
 * Tanpa penyedia email (tahap lokal), email tetap tersimpan sebagai pending dan tautan
 * dicetak ke log pengembangan.
 */
export async function sendAppEmail(env: Env, message: OutgoingEmail): Promise<void> {
  const id = uuid();
  const createdAt = nowIso();
  await run(
    env.PLATFORM_DB,
    `INSERT INTO email_outbox (id, to_email, subject, text_body, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)`,
    id,
    message.to,
    message.subject,
    message.text,
    createdAt,
  );

  if (env.EMAIL_PROVIDER === 'resend' && env.RESEND_API_KEY && env.EMAIL_FROM) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: env.EMAIL_FROM, to: [message.to], subject: message.subject, text: message.text }),
      });
      if (!response.ok) throw new Error(`Resend HTTP ${response.status}`);
      await run(env.PLATFORM_DB, "UPDATE email_outbox SET status = 'sent', sent_at = ? WHERE id = ?", nowIso(), id);
    } catch (error) {
      const messageText = error instanceof Error ? error.message : String(error);
      await run(env.PLATFORM_DB, "UPDATE email_outbox SET status = 'failed', error = ? WHERE id = ?", messageText, id);
      console.error('Gagal mengirim email', message.to, messageText);
    }
    return;
  }

  console.log(`[email-outbox] ke=${message.to} subjek="${message.subject}"\n${message.text}`);
}
