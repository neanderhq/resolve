import type { PoolClient } from 'pg';
import { admin, type Actor } from './auth.ts';
import { database } from './db.ts';
import { validateFile } from './files.ts';
import { auditEvent } from './reports.ts';
import { AppError, digest, text } from './security.ts';

export const logoBytes = 131072, logoSide = 512;
export const logoAddress = (version: string | null | undefined) => version ? `/api/logo/${version}` : null;

/** The picture the page drew: a small PNG, checked again here before it is kept. */
export async function readLogo(value: unknown) {
  const wrong = () => new AppError('This picture cannot be used. Choose a PNG or JPEG file.', 415);
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw wrong();
  const image = Buffer.from(value, 'base64');
  if (image.length > logoBytes) throw new AppError('This picture is too large. Choose a smaller one.', 413);
  if (image.length < 24 || image.readUInt32BE(16) > logoSide || image.readUInt32BE(20) > logoSide) throw wrong();
  await validateFile({ filename: 'logo.png', type: 'image/png', content: image });
  return image;
}
export async function mutateCompany(client: PoolClient, user: Actor, operation: string, input: Record<string, unknown>, logo: Buffer | null) {
  admin(user);
  const tenant = user.tenant_id;
  if (operation === 'company-name') {
    const name = text(input.name, 'Company name');
    await client.query('UPDATE businesses SET name=$2 WHERE id=$1', [tenant, name]);
    if (name !== user.business_name) await auditEvent(client, user, operation, null, { before: user.business_name, after: name });
  } else if (operation === 'company-logo' && logo) {
    await client.query(`INSERT INTO business_logos(tenant_id,image,version) VALUES($1,$2,$3)
      ON CONFLICT(tenant_id) DO UPDATE SET image=EXCLUDED.image,version=EXCLUDED.version,updated_at=now()`, [tenant, logo, digest(tenant + logo.toString('base64')).slice(0, 32)]);
    await auditEvent(client, user, operation, null);
  } else if (operation === 'company-logo-remove') {
    if ((await client.query('DELETE FROM business_logos WHERE tenant_id=$1', [tenant])).rowCount) await auditEvent(client, user, operation, null);
  } else throw new AppError('Unknown action.', 404);
  return '/settings/company';
}
/** Whose place the signed-out pages show: only when there is one company here, and it has a logo. */
export async function soleCompany() {
  if (!process.env.DATABASE_URL) return null;
  const { rows } = await database().query<{ name: string; version: string | null }>('SELECT b.name,l.version FROM businesses b LEFT JOIN business_logos l ON l.tenant_id=b.id LIMIT 2');
  return rows.length === 1 && rows[0].version ? { name: rows[0].name, logo: logoAddress(rows[0].version)! } : null;
}

export type Brand = { name: string; logo: string | null };
/** The company as its emails show it. */
export async function companyBrand(client: Pick<PoolClient, 'query'>, tenant: string): Promise<Brand> {
  const { name, version } = (await client.query<{ name: string; version: string | null }>('SELECT b.name,l.version FROM businesses b LEFT JOIN business_logos l ON l.tenant_id=b.id WHERE b.id=$1', [tenant])).rows[0];
  return { name, logo: version && process.env.APP_ORIGIN ? process.env.APP_ORIGIN + logoAddress(version) : null };
}
