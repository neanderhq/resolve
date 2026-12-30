// One transactional, fictional initialization. Reruns preserve every user edit.
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { transaction,closeDatabase } from '../lib/db.ts';
import { hashPassword } from '../lib/security.ts';
import { attachmentFixtures } from '../tests/attachment-fixtures.mjs';
import { business,workspace,people,tickets,seedId } from './template-fixtures.mjs';
export async function seedTemplate(env = process.env){return transaction(async db=>{
 await db.query("SELECT pg_advisory_xact_lock(hashtext('resolve-template-v1'))");
 if((await db.query("SELECT id FROM operation_events WHERE kind='template.initialized' LIMIT 1")).rowCount)return 'already_initialized';
 if((await db.query('SELECT id FROM businesses LIMIT 1')).rowCount)throw new Error('Template initialization requires an empty application database.');
 const passwords = people.map(p => env[p.passwordEnv]);
 if (passwords.some(password => typeof password !== 'string' || password.length < 16 || password.length > 128) ||
     new Set(passwords).size !== people.length) {
   throw new Error('Supply a distinct generated password of 16–128 characters for each demo account.');
 }
 const group=seedId('group');
 await db.query('INSERT INTO businesses(id,slug,name) VALUES($1,$2,$3)',[business,workspace,'Juniper Support']);
 for(const [index,name] of ['Northstar Studio','Beacon Workshop'].entries())await db.query('INSERT INTO organizations(id,tenant_id,name) VALUES($1,$2,$3)',[seedId('org:'+index),business,name]);
 for (const [index, p] of people.entries()) {
   const hash = await hashPassword(passwords[index]);
   await db.query('INSERT INTO users(id,tenant_id,organization_id,email,name,role,password_hash) VALUES($1,$2,$3,$4,$5,$6,$7)',[p.id,business,p.role==='customer'?seedId('org:'+(p.key==='bailey'?1:0)):null,p.email,p.name,p.role,hash]);
 }
 await db.query("INSERT INTO groups(id,tenant_id,name) VALUES($1,$2,'Customer care')",[group,business]);
 for(const p of people.filter(p=>p.role==='agent'||p.role==='manager'))await db.query('INSERT INTO group_members(tenant_id,group_id,user_id) VALUES($1,$2,$3)',[business,group,p.id]);
 const { now } = (await db.query('SELECT now()')).rows[0];
 for(const [index,t] of tickets.entries()){const solved=t.status==='resolved',opened=new Date(now.getTime()-(solved?26*3600000:(index*17+20)*60000)),ended=solved?new Date(opened.getTime()+155*60000):null;await db.query('INSERT INTO tickets(id,tenant_id,requester_id,organization_id,group_id,assignee_id,subject,status,priority,resolution_details,resolved_at,category,product,tags,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)',[t.id,business,people[t.person].id,seedId('org:'+(t.person===5?1:0)),group,people[2].id,t.subject,t.status,t.priority,solved?'Reviewed with the customer.':'',ended,'Workspace','Studio', ['sample'],opened,ended??opened]);await db.query('INSERT INTO messages(id,tenant_id,ticket_id,author_id,body,created_at) VALUES($1,$2,$3,$4,$5,$6)',[t.message,business,t.id,people[t.person].id,t.body,opened]);}
 await db.query("INSERT INTO messages(id,tenant_id,ticket_id,author_id,body,private) VALUES($1,$2,$3,$4,'Internal note: review the workspace checklist with the customer.',true)",[seedId('private-note'),business,tickets[0].id,people[2].id]);
 for(const [index,file]of attachmentFixtures.entries())await db.query('INSERT INTO attachments(id,tenant_id,ticket_id,message_id,author_id,filename,content_type,content,checksum) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[seedId('attachment:'+index),business,tickets[0].id,tickets[0].message,people[3].id,file.filename,file.type,file.content,createHash('sha256').update(file.content).digest('hex')]);
 const category=seedId('help-category');await db.query("INSERT INTO help_categories(id,tenant_id,name) VALUES($1,$2,'Getting started')",[category,business]);
 for(const [index,[title,body,visibility]]of [['Start with a clear support request','Describe the goal, what happened and the next step you need. Attach a small screenshot or PDF when helpful.','public'],['Prepare your workspace for a new project','Check project contacts, share the onboarding checklist and confirm the next milestone with your team.','customer'],['A thoughtful handover for every conversation','Leave a private note with the customer goal, decisions and next owner. Never include passwords or provider credentials.','staff']].entries())await db.query("INSERT INTO help_articles(id,tenant_id,category_id,owner_id,title,body,visibility,status) VALUES($1,$2,$3,$4,$5,$6,$7,'published')",[seedId('article:'+index),business,category,people[1].id,title,body,visibility]);
 await db.query("INSERT INTO operation_events(tenant_id,actor_id,kind,detail) VALUES($1,$2,'template.initialized','{\"fictional\":true,\"template\":\"resolve\"}')",[business,people[0].id]);return 'initialized';
});}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{if (process.argv.includes('--initial-publish')) await transaction(db => db.query('SELECT id FROM businesses LIMIT 0'));
 else console.info('Resolve template: '+await seedTemplate());}catch{console.error('Resolve template initialization failed. Check migrations and the per-account demo password settings in .env.example. No changes committed.');process.exitCode=1;}finally{await closeDatabase();}}
