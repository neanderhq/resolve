import { bootstrap } from '../lib/auth.ts';
import { closeDatabase } from '../lib/db.ts';
import { AppError } from '../lib/security.ts';

try {
  if (process.stdin.isTTY) throw new AppError('Supply the first administrator password on standard input, not as an argument. See README.');
  process.stdin.setEncoding('utf8');
  let password = '';
  for await (const part of process.stdin) { password += part; if (password.length > 130) throw new AppError('Password is too long.'); }
  await bootstrap({ workspace: process.env.BOOTSTRAP_WORKSPACE, business: process.env.BOOTSTRAP_BUSINESS, name: process.env.BOOTSTRAP_NAME, email: process.env.BOOTSTRAP_EMAIL, password: password.replace(/\r?\n$/, '') });
  console.log('Resolve business and first administrator created. Sign in with your configured workspace and email.');
} catch (error) { console.error(error instanceof AppError ? error.message : 'Bootstrap failed. Check database setup; existing accounts have not been overwritten.'); process.exitCode = 1; }
finally { await closeDatabase(); }
