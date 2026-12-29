import { database } from '../../../../lib/db.ts';

export const runtime = 'nodejs';
/** Public: the sign-in page, the help centre and emails show it. The address changes with every new picture. */
export async function GET(_: Request, context: { params: Promise<{ version: string }> }) {
  const { version } = await context.params;
  const found = /^[a-f0-9]{32}$/.test(version) ? (await database().query<{ image: Buffer }>('SELECT image FROM business_logos WHERE version=$1', [version])).rows[0] : undefined;
  if (!found) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return new Response(new Uint8Array(found.image), { headers: { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=31536000, immutable', 'Cross-Origin-Resource-Policy': 'cross-origin' } });
}
