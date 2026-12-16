// Exercise the actual image, PostgreSQL and HTTPS; no live provider is contacted.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp,readFile,writeFile,mkdir,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium,request } from '@playwright/test';
import { Client } from 'pg';
import { business,workspace,people,tickets,seedId } from './template-fixtures.mjs';
import { attachmentFixtures } from '../tests/attachment-fixtures.mjs';
const exec=promisify(execFile);
async function json(response,status=200){assert.equal(response.status(),status,await response.text());return status>=400?undefined:response.json();}
async function main(){
 const image = process.env.NEANDER_TEMPLATE_IMAGE;
 const database = process.env.NEANDER_TEMPLATE_TEST_DATABASE_URL;
 assert.ok(image && database, 'Use a built image and explicitly disposable database');
 assert.ok(['127.0.0.1', 'localhost'].includes(new URL(database).hostname), 'Use a disposable loopback DB.');
 const passwords = Object.fromEntries(people.map(p => [p.passwordEnv, randomBytes(24).toString('hex')]));
 await exec('pnpm',['exec','playwright','install','--with-deps','chromium'],{timeout:300000,maxBuffer:4*1024*1024});
 const directory=await mkdtemp(join(tmpdir(),'resolve-template-')),name='resolve-template-'+randomUUID().slice(0,12),contexts=[];
 const db=new Client({connectionString:database});await db.connect();
 const hostPort=Number(new URL(process.env.NEANDER_TEMPLATE_TEST_ORIGIN||'http://127.0.0.1:8080').port||8080);
 let port=hostPort,browser,proxy,started=false;
 async function ready(){if(process.platform!=='linux')port=Number((await exec('docker',['port',name,'8080/tcp'])).stdout.trim().split(':').at(-1));for(let n=0;n<120;n++){try{if((await fetch(`http://127.0.0.1:${port}/api/health`)).ok)return;}catch{}await delay(500);}throw new Error('Resolve image did not become ready.');}
 async function seed() {
   await exec('pnpm', ['db:seed:template'], {
     env: { ...process.env, DATABASE_URL: database, ...passwords },
     timeout: 120000,
   });
 }
 try{
  await seed();
  const key=join(directory,'key.pem'),cert=join(directory,'cert.pem');await exec('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1,DNS:localhost'],{timeout:30000});
  // Transparent TLS terminator preserves the shipped secure session cookie.
  proxy=https.createServer({key:await readFile(key),cert:await readFile(cert)},(incoming,outgoing)=>{const forwarded=http.request({hostname:'127.0.0.1',port,path:incoming.url,method:incoming.method,headers:incoming.headers},response=>{outgoing.writeHead(response.statusCode||502,response.headers);response.pipe(outgoing);});forwarded.on('error',()=>{if(!outgoing.headersSent)outgoing.writeHead(502);outgoing.end('Upstream unavailable');});incoming.pipe(forwarded);});
  await new Promise((resolve,reject)=>{proxy.once('error',reject);proxy.listen(0,'127.0.0.1',resolve);});const origin=`https://127.0.0.1:${proxy.address().port}`;
  const runtimeDatabase=new URL(database);if(process.platform==='darwin')runtimeDatabase.hostname='host.docker.internal';
  const bundle=join(directory,'environment');await writeFile(bundle,`DATABASE_URL=${runtimeDatabase.href}\nAPP_ORIGIN=${origin}\n`,{mode:0o644});
  const networking=process.platform==='linux'?['--network','host','--env',`PORT=${hostPort}`]:['--publish','127.0.0.1::8080'];
  await exec('docker',['run','--detach','--name',name,'--mount',`type=bind,src=${bundle},dst=/run/secrets/neander_environment,readonly`,...networking,image],{timeout:60000});started=true;await ready();
  assert.equal((await exec('docker',['exec',name,'id','-u'])).stdout.trim(),'1000');
  async function client(withOrigin=true){const context=await request.newContext({baseURL:origin,ignoreHTTPSErrors:true,extraHTTPHeaders:withOrigin?{origin}:{}});contexts.push(context);return context;}
  const hashes=(await db.query('SELECT id,password_hash FROM users ORDER BY id')).rows;assert.equal(hashes.length,6);await seed();assert.deepEqual((await db.query('SELECT id,password_hash FROM users ORDER BY id')).rows,hashes);
  const anonymous=await client(),withoutOrigin=await client(false);
  const login={workspace,email:people[0].email,password:passwords[people[0].passwordEnv]};
  await json(await anonymous.post('/api/actions/login',{headers:{origin:'https://sibling.apps.neander.ai',authorization:'Bearer arbitrary'},form:login}),403);
  await json(await withoutOrigin.post('/api/actions/login',{form:login}),403);
  assert.equal((await anonymous.get('/api/files/'+seedId('attachment:0'))).status(),401);
  const customerPersona = people.find(p => p.key === 'alex');
  for (const p of people.filter(p => p.role !== 'customer')) {
    const denied = await anonymous.post('/api/actions/login', {
      form: { workspace, email: p.email, password: passwords[customerPersona.passwordEnv] },
    });
    assert.equal(denied.status(), 401, `Customer credentials must be rejected for the ${p.role} account`);
  }
  const clients = new Map();
  for (const p of people) {
    const c = await client();
    await json(await c.post('/api/actions/login', {
      form: { workspace, email: p.email, password: passwords[p.passwordEnv] },
    }));
    const html = await (await c.get('/')).text();
    assert.ok(html.includes(p.name));
    clients.set(p.key, c);
  }
  const admin=clients.get('admin'),customer=clients.get('alex'),other=clients.get('bailey');
  assert.equal((await customer.get('/manage')).status(),404);assert.equal((await other.get('/tickets/'+tickets[0].id)).status(),404);assert.equal((await admin.get('/tickets/'+randomUUID())).status(),404);
  const customerPage=await (await customer.get('/tickets/'+tickets[0].id)).text();assert.ok(!customerPage.includes('Internal note: review the workspace checklist'));
  for(const [index,file]of attachmentFixtures.entries()){const response=await customer.get('/api/files/'+seedId('attachment:'+index));assert.equal(response.status(),200);assert.deepEqual(await response.body(),file.content);assert.ok(response.headers()['content-disposition'].startsWith('attachment;'));assert.equal((await other.get('/api/files/'+seedId('attachment:'+index))).status(),404);}
  browser=await chromium.launch();const context=await browser.newContext({viewport:{width:1500,height:1000},ignoreHTTPSErrors:true,storageState:await admin.storageState()});const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin);await page.getByRole('heading',{name:'Your inbox. A little clearer.',exact:true}).waitFor();
  await page.getByRole('button', {name: /Account menu for Avery Chen$/}).click();
  const account = page.getByRole('menu');
  await account.getByText('Avery Chen', {exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await account.waitFor({state:'hidden'});
  assert.equal(await page.title(),'Resolve');
  const capture=process.env.RESOLVE_CAPTURE_DIRECTORY;if(capture){await mkdir(join(capture,'screenshots'),{recursive:true});await page.screenshot({path:join(capture,'thumbnail.png'),animations:'disabled',fullPage:true});}
  for(const [route,heading,content,file]of [['/tickets/'+tickets[0].id,tickets[0].subject,tickets[0].body,'conversation'],['/manage/knowledge','Knowledge base','Start with a clear support request','knowledge'],['/reports','Reports','Visible tickets','reports']]){await page.goto(origin+route);await page.getByRole('heading',{name:heading,exact:true}).waitFor();await page.getByText(content,{exact:false}).first().waitFor();if(capture)await page.screenshot({path:join(capture,'screenshots',file+'.png'),animations:'disabled',fullPage:true});}
  await page.goto(origin+'/tickets/'+tickets[0].id);await page.getByLabel('Public reply').fill('Verified persistent template reply');await page.getByRole('button',{name:'Send public reply'}).click();await page.locator('article.message').getByText('Verified persistent template reply',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);await context.close();await browser.close();browser=undefined;
  await seed();await exec('docker',['restart',name],{timeout:60000});await ready();assert.ok((await (await customer.get('/tickets/'+tickets[0].id)).text()).includes('Verified persistent template reply'));assert.deepEqual((await db.query('SELECT id,password_hash FROM users ORDER BY id')).rows,hashes);
  const metadata=(await db.query('SELECT count(*)::int AS count FROM operation_events WHERE tenant_id=$1 AND kind=\'template.initialized\'',[business])).rows[0];assert.equal(metadata.count,1);
  console.info('PASS: actual Resolve image/PostgreSQL16/TLS; individual demo sign-ins and customer credentials rejected for all staff; exact-Origin, private-note and foreign-record refusals; original TXT/PDF/JPEG/PNG bytes; password hashes and real reply preserved across reseed/restart; four real gallery captures when requested.');
 }finally{await browser?.close();for(const c of contexts)await c.dispose();if(started)await exec('docker',['rm','--force',name],{timeout:30000});if(proxy)await new Promise(resolve=>proxy.close(resolve));await db.end();await rm(directory,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
