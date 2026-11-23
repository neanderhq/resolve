import { randomUUID } from 'node:crypto';
import { transaction } from '../lib/db.ts';
import { hashPassword, token } from '../lib/security.ts';

export function requireIsolatedDatabase() {
  const url = new URL(process.env.DATABASE_URL || 'file:///');
  if (process.env.RESOLVE_ISOLATED_TEST !== '1' || !['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/resolve_synthetic') throw new Error('Fixtures require RESOLVE_ISOLATED_TEST=1 and a localhost database named resolve_synthetic. Never target production.');
}
export async function fixtures() {
  requireIsolatedDatabase();
  const secret = token(), hash = await hashPassword(secret);
  return transaction(async client => {
    if ((await client.query('SELECT id FROM businesses LIMIT 1')).rowCount) throw new Error('Fixtures require an empty, isolated database. No existing accounts are changed.');
    const businesses = { cedar: randomUUID(), harbor: randomUUID() };
    const orgs = { atlas: randomUUID(), beacon: randomUUID(), harbor: randomUUID() };
    await client.query(`INSERT INTO businesses(id,slug,name) VALUES($1,'synthetic-cedar','Cedar Support (synthetic)'),($2,'synthetic-harbor','Harbor Services (synthetic)')`, [businesses.cedar, businesses.harbor]);
    await client.query(`INSERT INTO organizations(id,tenant_id,name) VALUES($1,$4,'Atlas Studio (synthetic)'),($2,$4,'Beacon Labs (synthetic)'),($3,$5,'Harbor Customer (synthetic)')`, [orgs.atlas, orgs.beacon, orgs.harbor, businesses.cedar, businesses.harbor]);
    const people = {
      admin: ['Avery Admin', 'admin', 'cedar', null], agent: ['Sam Agent', 'agent', 'cedar', null],
      manager: ['Morgan Manager', 'manager', 'cedar', null], outsideAgent: ['Outside Agent', 'agent', 'cedar', null],
      outsideManager: ['Outside Manager', 'manager', 'cedar', null], otherManager: ['Harbor Manager', 'manager', 'harbor', null],
      customer: ['Alex Atlas', 'customer', 'cedar', 'atlas'], colleague: ['Jordan Atlas', 'customer', 'cedar', 'atlas'],
      otherOrg: ['Bailey Beacon', 'customer', 'cedar', 'beacon'], individual: ['Indy Individual', 'customer', 'cedar', null],
      individualTwo: ['Taylor Individual', 'customer', 'cedar', null], otherAdmin: ['Harper Admin', 'admin', 'harbor', null],
      otherAgent: ['Harbor Agent', 'agent', 'harbor', null], otherCustomer: ['Harbor Customer', 'customer', 'harbor', 'harbor'],
    };
    const users = {};
    for (const [key, [name, role, business, org]] of Object.entries(people)) {
      const id = randomUUID(), email = `${key.toLowerCase()}@example.invalid`, tenant = businesses[business];
      await client.query('INSERT INTO users(id,tenant_id,name,email,role,organization_id,password_hash) VALUES($1,$2,$3,$4,$5,$6,$7)', [id, tenant, name, email, role, org ? orgs[org] : null, hash]);
      users[key] = { id, email, name, role, tenant, workspace: `synthetic-${business}` };
    }
    const groups = { cedar: randomUUID(), harbor: randomUUID(), restricted: randomUUID() };
    await client.query(`INSERT INTO groups(id,tenant_id,name) VALUES($1,$3,'Customer care'),($2,$4,'Harbor care')`, [groups.cedar, groups.harbor, businesses.cedar, businesses.harbor]);
    await client.query('INSERT INTO group_members(tenant_id,group_id,user_id) VALUES($1,$2,$3)', [businesses.cedar, groups.cedar, users.agent.id]);
    await client.query("INSERT INTO groups(id,tenant_id,name) VALUES($1,$2,'Restricted care')", [groups.restricted, businesses.cedar]);
    for (const [key, group] of [['manager', 'cedar'], ['outsideAgent', 'restricted'], ['outsideManager', 'restricted'], ['otherAgent', 'harbor'], ['otherManager', 'harbor']]) {
      await client.query('INSERT INTO group_members(tenant_id,group_id,user_id) VALUES($1,$2,$3)', [users[key].tenant, groups[group], users[key].id]);
    }
    return { businesses, orgs, users, groups, password: secret };
  });
}
