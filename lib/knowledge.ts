import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { staff, type Actor } from './auth.ts';
import { transaction } from './db.ts';
import { authorized } from './resolve.ts';
import { AppError, text, uuid, workspace } from './security.ts';
import { articleFields, articleVersion } from './knowledge-rules.ts';
import { auditEvent } from './reports.ts';

export type Article = { id: string; title: string; body: string; category_id: string; owner_id: string; visibility: string; status: string; version: number; updated_at: Date };
type Revision = Article & { actor_id: string; restored_from: number | null; created_at: Date };
const publisher = (user: Actor) => { if (!['admin', 'manager'].includes(user.role)) throw new AppError('A manager or administrator must publish, archive or restore articles.', 403); };
async function references(client: PoolClient, tenant: string, input: Record<string, unknown>) {
  const category = uuid(input.category_id), owner = uuid(input.owner_id);
  if (!(await client.query('SELECT id FROM help_categories WHERE tenant_id=$1 AND id=$2', [tenant, category])).rowCount) throw new AppError('Choose a category in this business.');
  if (!(await client.query("SELECT id FROM users WHERE tenant_id=$1 AND id=$2 AND active AND role IN ('admin','manager','agent')", [tenant, owner])).rowCount) throw new AppError('Choose an active staff owner in this business.');
  return { category, owner };
}
async function revision(client: PoolClient, user: Actor, id: string, restoredFrom: number | null = null) {
  await client.query(`INSERT INTO help_revisions(tenant_id,article_id,version,category_id,owner_id,title,body,visibility,status,actor_id,restored_from)
    SELECT tenant_id,id,version,category_id,owner_id,title,body,visibility,status,$3,$4 FROM help_articles WHERE tenant_id=$1 AND id=$2`, [user.tenant_id, id, user.id, restoredFrom]);
}
export async function mutateKnowledge(client: PoolClient, user: Actor, operation: string, input: Record<string, unknown>) {
  staff(user);
  if (input.actor_id !== user.id) throw new AppError('The signed-in account changed. Reload before saving.', 409);
  if (operation === 'knowledge-category') {
    await client.query('INSERT INTO help_categories(id,tenant_id,name) VALUES($1,$2,$3)', [randomUUID(), user.tenant_id, text(input.name, 'Category', 100)]);
    await auditEvent(client, user, 'knowledge-category', null);
    return '/manage/knowledge';
  }
  if (!['knowledge-save', 'knowledge-restore'].includes(operation)) throw new AppError('Unknown knowledge action.', 404);
  const id = input.id ? uuid(input.id) : randomUUID();
  const current = (await client.query<Article>('SELECT * FROM help_articles WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [user.tenant_id, id])).rows[0];
  if (input.id && !current) throw new AppError('Article not found.', 404);
  if (current) articleVersion(input.version, current.version);
  if (operation === 'knowledge-restore') {
    publisher(user);
    if (!current || !/^\d+$/.test(String(input.revision))) throw new AppError('Revision not found.', 404);
    const saved = (await client.query<Revision>('SELECT * FROM help_revisions WHERE tenant_id=$1 AND article_id=$2 AND version=$3', [user.tenant_id, id, Number(input.revision)])).rows[0];
    if (!saved) throw new AppError('Revision not found.', 404);
    const { category, owner } = await references(client, user.tenant_id, saved);
    await client.query(`UPDATE help_articles SET title=$3,body=$4,visibility=$5,category_id=$6,owner_id=$7,status='draft',version=version+1,updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2`, [user.tenant_id, id, saved.title, saved.body, saved.visibility, category, owner]);
    await revision(client, user, id, saved.version);
  } else {
    const fields = articleFields(input), { category, owner } = await references(client, user.tenant_id, input);
    if (['published', 'archived'].includes(fields.status) || (current && ['published', 'archived'].includes(current.status))) publisher(user);
    if (current) await client.query(`UPDATE help_articles SET title=$3,body=$4,visibility=$5,status=$6,category_id=$7,owner_id=$8,version=version+1,updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2`, [user.tenant_id, id, fields.title, fields.body, fields.visibility, fields.status, category, owner]);
    else await client.query('INSERT INTO help_articles(id,tenant_id,title,body,visibility,status,category_id,owner_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [id, user.tenant_id, fields.title, fields.body, fields.visibility, fields.status, category, owner]);
    await revision(client, user, id);
  }
  await auditEvent(client, user, operation, id, { revision: input.revision ?? null });
  return `/manage/knowledge/${id}`;
}
export async function knowledgeEditorData(session: string | undefined, id?: string) {
  return transaction(async client => {
    const user = await authorized(client, session); staff(user);
    const article = id ? (await client.query<Article>('SELECT * FROM help_articles WHERE tenant_id=$1 AND id=$2', [user.tenant_id, uuid(id)])).rows[0] : undefined;
    if (id && !article) throw new AppError('Article not found.', 404);
    const categories = (await client.query<{ id: string; name: string }>('SELECT id,name FROM help_categories WHERE tenant_id=$1 ORDER BY name', [user.tenant_id])).rows;
    const owners = (await client.query<{ id: string; name: string }>("SELECT id,name FROM users WHERE tenant_id=$1 AND active AND role IN ('admin','manager','agent') ORDER BY name,id", [user.tenant_id])).rows;
    const articles = id ? [] : (await client.query<Article>('SELECT id,title,category_id,owner_id,status,visibility,version,updated_at FROM help_articles WHERE tenant_id=$1 ORDER BY updated_at DESC,id LIMIT 100', [user.tenant_id])).rows;
    const revisions = id ? (await client.query<Revision>('SELECT * FROM help_revisions WHERE tenant_id=$1 AND article_id=$2 ORDER BY version DESC', [user.tenant_id, id])).rows : [];
    return { user, article, categories, owners, articles, revisions };
  });
}
/** Whose help centre this is. Public, like the help centre itself. */
export const helpOwner = (slug: string) => transaction(async client => (await client.query<{ name: string }>('SELECT name FROM businesses WHERE slug=$1', [workspace(slug)])).rows[0]?.name);
/** Where /help leads without asking: the only company's help centre, once it has shown something to everybody. Until then its name stays unsaid. */
export const openHelp = () => transaction(async client => {
  const all = (await client.query<{ slug: string; open: boolean }>("SELECT b.slug,EXISTS(SELECT 1 FROM help_articles a WHERE a.tenant_id=b.id AND a.status='published' AND a.visibility='public') open FROM businesses b LIMIT 2")).rows;
  return { several: all.length > 1, slug: all.length === 1 && all[0].open ? all[0].slug : null };
});
export async function helpData(session: string | undefined, slug: string, options: { id?: string; query?: string; category?: string; page?: string } = {}) {
  return transaction(async client => {
    const business = (await client.query<{ id: string; name: string; slug: string; logo: string | null }>('SELECT b.id,b.name,b.slug,l.version logo FROM businesses b LEFT JOIN business_logos l ON l.tenant_id=b.id WHERE b.slug=$1', [workspace(slug)])).rows[0];
    if (!business) throw new AppError('Help centre not found.', 404);
    let user: Actor | undefined;
    if (session) {
      try { user = await authorized(client, session); } catch (error) { if (!(error instanceof AppError && error.status === 401)) throw error; }
    }
    const audience = !user || user.tenant_id !== business.id ? 'public' : user.role === 'customer' ? 'customer' : 'staff';
    const permitted = `tenant_id=$1 AND status='published' AND (visibility='public' OR ($2 IN ('customer','staff') AND visibility='customer') OR ($2='staff' AND visibility='staff'))`;
    const query = text(options.query ?? '', 'Search', 200, 0), category = options.category ? uuid(options.category) : null;
    const page = Math.min(100000, Math.max(1, Number(options.page) || 1));
    if (!Number.isInteger(page)) throw new AppError('Invalid page.');
    const columns = 'id,title,body,visibility,category_id';
    const article = options.id ? (await client.query<Pick<Article, 'id' | 'title' | 'body' | 'visibility' | 'category_id'>>(`SELECT ${columns} FROM help_articles WHERE ${permitted} AND id=$3`, [business.id, audience, uuid(options.id)])).rows[0] : undefined;
    if (options.id && !article) throw new AppError('Article not found.', 404);
    const categories = (await client.query<{ id: string; name: string }>(`SELECT id,name FROM help_categories WHERE tenant_id=$1 AND id IN (SELECT category_id FROM help_articles WHERE ${permitted}) ORDER BY name,id`, [business.id, audience])).rows;
    const filter = `${permitted} AND ($3::uuid IS NULL OR category_id=$3) AND ($4='' OR strpos(lower(title||' '||body),lower($4))>0)`;
    const total = (await client.query(`SELECT count(*)::int count FROM help_articles WHERE ${filter}`, [business.id, audience, category, query])).rows[0].count as number;
    const articles = options.id ? [] : (await client.query<Pick<Article, 'id' | 'title' | 'body' | 'visibility' | 'category_id'>>(`SELECT ${columns} FROM help_articles WHERE ${filter} ORDER BY updated_at DESC,id LIMIT 25 OFFSET $5`, [business.id, audience, category, query, (page - 1) * 25])).rows;
    return { business, user: user?.tenant_id === business.id ? user : undefined, article, articles, categories, query, category, page, total };
  });
}
