import { runAutomation } from '../lib/automation.ts';
import { closeDatabase } from '../lib/db.ts';

try {
  if (process.argv[2] !== '--confirm-automation') throw new Error('Explicit automation confirmation required.');
  console.log(JSON.stringify(await runAutomation()));
} catch {
  console.error('Automation did not complete. Explicit --confirm-automation, database access and current migrations are required. No credentials are logged.');
  process.exitCode = 1;
} finally { await closeDatabase(); }
