import { admin } from '../../lib/auth.ts';
import { transaction } from '../../lib/db.ts';
import { authorized } from '../../lib/resolve.ts';
import { ActionForm } from '../forms';
import { DateLabel, Shell, handlePageError, sessionToken } from '../ui';

export default async function IntakePage() {
  const session = await sessionToken();
  const { user, items } = await transaction(async client => {
    const user = await authorized(client, session);
    admin(user);
    const items = (await client.query<{ id: string; sender: string; subject: string; body: string; reason: string; state: string; created_at: Date }>('SELECT id,sender,subject,body,reason,state,created_at FROM mail_intake WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 50', [user.tenant_id])).rows;
    return { user, items };
  }).catch(handlePageError);
  return <Shell user={user}><p className="eyebrow">ISOLATED INTAKE</p><h1>Email triage</h1><p>These messages grant no account or ticket access. Verify identity independently before creating any account or ticket. No automatic reply is sent. Latest 50 items; unsupported files remain at the provider for manual review.</p>{!items.length && <p>No intake messages.</p>}{items.map(item => <article key={item.id} className="panel"><h2>{item.subject}</h2><p>{item.sender} · {item.state}</p><DateLabel date={item.created_at} /><p>{item.reason}</p><p style={{ whiteSpace: 'pre-wrap' }}>{item.body}</p><ActionForm operation="review-mail"><input type="hidden" name="id" value={item.id} /><label>Review outcome<select name="state"><option value="reviewed">Reviewed — no access granted</option><option value="dismissed">Dismissed</option></select></label><button className="secondary">Record review</button></ActionForm></article>)}</Shell>;
}
