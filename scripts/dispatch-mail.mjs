import { dispatchMail } from '../lib/mail-outbox.ts';
import { database, closeDatabase } from '../lib/db.ts';

try {
  if (process.argv[2] !== '--confirm-dispatch') throw new Error('Explicit dispatch confirmation required.');
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM || !process.env.RESEND_RECEIVING_DOMAIN || !process.env.APP_ORIGIN) throw new Error('Provider and receiving configuration required.');
  const items = await database().query(`SELECT id FROM mail_outbox WHERE state IN ('queued','failed') AND attempts<5
    AND (lease_until IS NULL OR lease_until<=now()) AND (first_attempt_at IS NULL OR first_attempt_at>now()-interval '23 hours') ORDER BY created_at LIMIT 20`);
  const counts = {};
  for (const item of items.rows) { const state = await dispatchMail(item.id); counts[state] = (counts[state] || 0) + 1; }
  console.log(JSON.stringify({ processed: items.rowCount, states: counts }));
  if (counts.failed) process.exitCode = 1;
} catch { console.error('Dispatch did not complete. Check server configuration and migrations; no provider details logged.'); process.exitCode = 1; }
finally { await closeDatabase(); }
