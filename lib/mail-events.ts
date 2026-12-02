import type { PoolClient } from 'pg';

export async function reconcileDelivery(client: PoolClient, provider: string) {
  await client.query(`UPDATE mail_outbox o SET state=CASE
    WHEN EXISTS(SELECT 1 FROM mail_events e WHERE e.provider_id=o.provider_id AND e.type='email.complained') THEN 'complained'
    WHEN EXISTS(SELECT 1 FROM mail_events e WHERE e.provider_id=o.provider_id AND e.type='email.bounced') THEN 'bounced'
    WHEN EXISTS(SELECT 1 FROM mail_events e WHERE e.provider_id=o.provider_id AND e.type='email.delivered') THEN 'delivered'
    ELSE o.state END,
    error=CASE WHEN EXISTS(SELECT 1 FROM mail_events e WHERE e.provider_id=o.provider_id AND e.type IN ('email.bounced','email.complained'))
      THEN 'Provider reported a bounce or complaint. Operator review required; no automatic resend.'
      WHEN EXISTS(SELECT 1 FROM mail_events e WHERE e.provider_id=o.provider_id AND e.type='email.delivered') THEN NULL
      WHEN EXISTS(SELECT 1 FROM mail_events e WHERE e.provider_id=o.provider_id AND e.type='email.delivery_delayed')
      THEN 'Provider reported delayed delivery. Await delivery events; no automatic resend.' ELSE o.error END
    WHERE NOT o.managed AND o.provider_id=$1 AND o.state IN ('accepted','delivered','bounced','complained')`, [provider]);
}
