import assert from 'node:assert/strict';
import { execFileSync,spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createHash,randomUUID,randomBytes } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { freePort,waitReady } from './test-server.mjs';
import { migrate } from './migrate.mjs';
import { fixtures } from './fixtures.mjs';
import { closeDatabase,database } from '../lib/db.ts';
import { browserPermissions } from './permission-browser.mjs';
import { browserReplyRetry } from './reply-retry-browser.mjs';
import { browserWorkspace } from './workspace-browser.mjs';
import { browserCollaboration } from './collaboration-browser.mjs';
import { browserSla } from './sla-browser.mjs';
import { browserKnowledge } from './knowledge-browser.mjs';
import { browserAttachments } from './attachment-browser.mjs';
import { browserOperations } from './operations-browser.mjs';
import project from '../project.json' with { type:'json' };
const image=process.env.NEANDER_TEMPLATE_IMAGE||'neander-app-starter:ci';
const name='resolve-check-'+randomUUID(),port=await freePort(),origin=`http://127.0.0.1:${port}`;
const network=name+'-net',db=name+'-db',password=randomBytes(24).toString('hex');
let browser;
try {
  execFileSync('docker',['network','create',network],{stdio:'pipe'});
  execFileSync('docker',['run','--detach','--name',db,'--network',network,'-e',`POSTGRES_PASSWORD=${password}`,'-e','POSTGRES_DB=resolve_synthetic','--publish','127.0.0.1::5432','postgres:17-alpine'],{stdio:'pipe'});
  let ready=false;
  for(let attempt=0;attempt<60;attempt++){
    if(spawnSync('docker',['exec',db,'pg_isready','-h','127.0.0.1','-U','postgres','-d','resolve_synthetic'],{stdio:'pipe'}).status===0){ready=true;break;}
    await setTimeout(500);
  }
  assert.ok(ready,'Isolated Postgres readiness');
  const dbPort=JSON.parse(execFileSync('docker',['inspect',db],{encoding:'utf8'}))[0].NetworkSettings.Ports['5432/tcp'][0].HostPort;
  process.env.DATABASE_URL=`postgres://postgres:${password}@127.0.0.1:${dbPort}/resolve_synthetic`;
  process.env.RESOLVE_ISOLATED_TEST='1';
  await migrate();
  await closeDatabase();
  execFileSync('docker',['run','--detach','--name',name,'--network',network,'-e',`DATABASE_URL=postgres://postgres:${password}@${db}:5432/resolve_synthetic`,'-e',`APP_ORIGIN=${origin}`,'--publish',`127.0.0.1:${port}:8080`,image],{stdio:'pipe'});
  await waitReady(origin);
  execFileSync('docker',['exec',name,'node','scripts/migrate.mjs'],{stdio:'pipe'});
  const response=await fetch(origin+'/api/health');assert.deepEqual(await response.json(),{status:'ok'});
  assert.equal((await fetch(origin+'/api/missing')).status,404);
  browser=await chromium.launch({headless:true});
  const setupPage=await browser.newPage({viewport:{width:375,height:812}});
  await setupPage.goto(origin);
  await setupPage.getByRole('link',{name:'Set up Resolve',exact:true}).press('Enter');
  await setupPage.getByRole('heading',{name:'Set up your support workspace',exact:true}).waitFor();
  const setupCard=setupPage.locator('[data-slot="card"]');
  assert.equal(await setupCard.locator('[data-slot="label"]').count(),1);
  assert.equal(await setupCard.locator('[data-slot="input"]').count(),1);
  await setupPage.getByRole('button',{name:'Send sign-in link',exact:true}).waitFor();
  await setupPage.goto(origin+'/setup?oobCode=visual-fixture');
  const setupInput=setupPage.getByLabel('Business name',{exact:true});
  await setupInput.focus();
  await setupPage.keyboard.press('Tab');
  assert.ok(await setupPage.getByLabel('Workspace ID',{exact:true}).evaluate(input=>
    input === document.activeElement && input.matches(':focus-visible') && getComputedStyle(input).boxShadow !== 'none'));
  assert.equal(await setupCard.locator('[data-slot="label"]').count(),5);
  assert.equal(await setupCard.locator('[data-slot="input"]').count(),5);
  await setupPage.evaluate(()=>document.fonts.ready);
  assert.ok(await setupCard.evaluate(card=>{const family=getComputedStyle(card).fontFamily;return family.includes('system-ui') && !family.includes('Inter');}));
  assert.ok(await setupPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const submit=setupPage.getByRole('button',{name:'Create workspace',exact:true});
  assert.equal(await submit.getAttribute('data-slot'),'button');
  assert.ok(await submit.evaluate(button=>{const probe=document.createElement('span');probe.style.backgroundColor='var(--primary)';document.body.append(probe);const expected=getComputedStyle(probe).backgroundColor;probe.remove();return getComputedStyle(button).backgroundColor===expected;}));
  assert.ok(await submit.evaluate(button=>{const context=document.createElement('canvas').getContext('2d');context.fillStyle=getComputedStyle(button).backgroundColor;context.fillRect(0,0,1,1);return [...context.getImageData(0,0,1,1).data].slice(0,3).every(channel=>channel<=40);}));
  assert.ok((await submit.boundingBox()).height>=44);
  mkdirSync('test-results',{recursive:true});
  await setupPage.screenshot({path:'test-results/setup-mobile.png',fullPage:true});
  await setupPage.close();
  const fixture=await fixtures();
  const page=await browser.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin,{waitUntil:'load'});
  assert.equal(await page.title(),project.name);await page.getByRole('heading',{name:'Welcome back.'}).waitFor();
  const assets=await page.locator('script[src]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('src')));
  assert.ok(assets.some(s=>s.startsWith('/_next/static/')));
  for(const asset of assets){const r=await fetch(new URL(asset,origin));assert.equal(r.status,200);}
  await page.screenshot({path:'test-results/signin-desktop.png',fullPage:true});
  await page.setViewportSize({width:320,height:740});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:'test-results/signin-mobile.png',fullPage:true});
  const post=async(operation,data,headers={})=>fetch(origin+'/api/actions/'+operation,{method:'POST',headers:{origin,...headers},body:new URLSearchParams(data)});
  assert.equal((await post('login',{}, {origin:'https://evil.example'})).status,403);
  assert.equal((await fetch(origin+'/api/actions/login',{method:'POST',body:new URLSearchParams()})).status,403);
  assert.equal((await fetch(origin+'/api/actions/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'})).status,415);
  assert.equal((await post('login',{password:'x'.repeat(256001)})).status,413);
  const exhaustedLogin = createHash('sha256').update('login:global').digest('hex');
  await database().query("INSERT INTO rate_limits(key,count,resets_at) VALUES($1,500,now()+interval '15 minutes')",[exhaustedLogin]);
  const rejectedLogins = await Promise.all(['admin@example.invalid','unknown-login@example.invalid'].map(email =>
    post('login',{workspace:'synthetic-cedar',email,password:'wrong-password'})));
  assert.deepEqual(rejectedLogins.map(response => response.status),[401,401]);
  assert.deepEqual(await rejectedLogins[0].json(),await rejectedLogins[1].json());
  assert.equal((await post('login',{workspace:'synthetic-cedar',email:'admin@example.invalid',password:'wrong-password'})).status,401);
  const adminLogin = fixture.users.admin;
  const exhaustedAccount = createHash('sha256').update(`login:${adminLogin.workspace}:${adminLogin.email}`).digest('hex');
  await database().query(`INSERT INTO rate_limits(key,count,resets_at) VALUES($1,10,now()+interval '15 minutes')
    ON CONFLICT(key) DO UPDATE SET count=EXCLUDED.count,resets_at=EXCLUDED.resets_at`,[exhaustedAccount]);
  const independent = fixture.users.customer;
  const [blockedAccount, blockedUnknown, allowedLogin] = await Promise.all([
    post('login',{workspace:adminLogin.workspace,email:adminLogin.email,password:'fixture denied'}),
    post('login',{workspace:adminLogin.workspace,email:'unknown-login@example.invalid',password:'fixture denied'}),
    post('login',{workspace:independent.workspace,email:independent.email,password:fixture.password}),
  ]);
  assert.equal(blockedAccount.status,401);
  assert.equal(blockedUnknown.status,401);
  assert.deepEqual(await blockedAccount.json(),await blockedUnknown.json());
  assert.ok(allowedLogin.headers.get('set-cookie')?.includes('resolve_session='), 'An independent eligible login succeeds');
  await database().query('DELETE FROM rate_limits WHERE key=$1',[exhaustedAccount]);
  assert.equal((await post('recover',{workspace:'synthetic-cedar',email:'admin@example.invalid'})).status,503);
  assert.equal((await post('create-ticket',{subject:'Unauthorized',body:'No access'})).status,401);
  const login=async(key)=>{
    await page.goto(origin+'/login');
    await page.getByLabel('Business workspace').fill(fixture.users[key].workspace);
    await page.getByLabel('Email address').fill(fixture.users[key].email);
    await page.getByLabel('Password',{exact:true}).fill(fixture.password);
    await page.getByRole('button',{name:'Sign in to Resolve'}).click();
    await page.waitForURL(origin+'/');
  };
  await login('customer');
  const sessionCookie=(await page.context().cookies()).find(cookie=>cookie.name==='resolve_session');
  assert.ok(sessionCookie.httpOnly);assert.equal(sessionCookie.sameSite,'Lax');
  const beforeCreation=await database().query('SELECT count(*)::int AS count FROM tickets');
  const createRequests=[];
  const recordCreate=request=>{
    if(request.method()==='POST'&&new URL(request.url()).pathname==='/api/actions/create-ticket')createRequests.push(request);
  };
  page.on('request',recordCreate);
  await page.getByRole('link',{name:'＋ New ticket'}).click();
  const subject=page.getByRole('textbox',{name:'Subject',exact:true});
  await subject.fill('Synthetic browser request');
  assert.equal(await subject.getAttribute('name'),'subject');
  assert.equal(await subject.inputValue(),'Synthetic browser request');
  await page.getByLabel('Tell us more').fill('A real browser request stored in isolated Postgres.');
  assert.equal(await subject.inputValue(),'Synthetic browser request');
  await page.getByRole('button',{name:'Create ticket'}).click();await page.waitForURL(/\/tickets\/[a-f0-9-]+$/);
  const ticketUrl=page.url();
  page.off('request',recordCreate);
  assert.equal(createRequests.length,1);
  assert.equal(new URLSearchParams(createRequests[0].postData()).get('subject'),'Synthetic browser request');
  const afterCreation=await database().query('SELECT count(*)::int AS count FROM tickets');
  assert.equal(afterCreation.rows[0].count,beforeCreation.rows[0].count+1);
  const created=await database().query('SELECT subject,requester_id FROM tickets WHERE id=$1',[new URL(ticketUrl).pathname.split('/').pop()]);
  assert.deepEqual(created.rows,[{subject:'Synthetic browser request',requester_id:fixture.users.customer.id}]);
  await page.getByRole('heading',{name:'Synthetic browser request',exact:true}).waitFor();
  console.log('PASS: immediate New Ticket subject preserved through submission; exactly one create POST and one persisted customer ticket.');
  if(process.argv.includes('--ticket-creation-only')) {
    assert.deepEqual(errors,[]);
  } else if(process.argv.includes('--attachments-only')) {
    await browserAttachments({ browser, fixture, origin });
    assert.deepEqual(errors,[]);
  } else if(process.argv.includes('--collaboration-only')) {
    await browserCollaboration({ browser, fixture, origin });
    assert.deepEqual(errors,[]);
  } else if(process.argv.includes('--operations-only')) {
    await browserOperations({ browser, fixture, origin });
    assert.deepEqual(errors,[]);
  } else if(process.argv.includes('--knowledge-only')) {
    await browserKnowledge({ browser, fixture, origin });
    assert.deepEqual(errors,[]);
  } else if(process.argv.includes('--sla-only')) {
    await browserSla({ browser, fixture, origin, runJob:()=>JSON.parse(execFileSync('docker',['exec',name,'node','scripts/run-automation.mjs','--confirm-automation'],{encoding:'utf8'})) });
    assert.deepEqual(errors,[]);
  } else {
    await page.getByLabel('Public reply').fill('<script>window.resolveXss=true</script> Customer follow-up.');
    await page.getByRole('button',{name:'Send public reply'}).click();
    await page.locator('article.message').getByText('<script>window.resolveXss=true</script> Customer follow-up.',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.resolveXss),undefined);
    await page.getByRole('button',{name:'Sign out'}).click();await page.waitForURL(origin+'/login');
    assert.equal((await post('create-ticket',{subject:'Revoked',body:'No access'},{cookie:`resolve_session=${sessionCookie.value}`})).status,401);
    await login('admin');await page.goto(ticketUrl);
    await page.locator('select[name="group_id"]').selectOption(fixture.groups.cedar);
    await page.locator('select[name="assignee_id"]').selectOption(fixture.users.agent.id);
    const [assignmentResponse]=await Promise.all([
      page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/api/actions/assign'),
      page.waitForNavigation({waitUntil:'domcontentloaded'}),
      page.getByRole('button',{name:'Save details'}).click()
    ]);
    assert.equal(assignmentResponse.status(),200);
    assert.equal(page.url(),ticketUrl);
    const assignedInput=new URLSearchParams(assignmentResponse.request().postData());
    assert.equal(assignedInput.get('group_id'),fixture.groups.cedar);
    assert.equal(assignedInput.get('assignee_id'),fixture.users.agent.id);
    assert.equal(await page.locator('select[name="group_id"]').inputValue(),fixture.groups.cedar);
    assert.equal(await page.locator('select[name="assignee_id"]').inputValue(),fixture.users.agent.id);
    const assignment=(await database().query('SELECT group_id,assignee_id FROM tickets WHERE id=$1',[new URL(ticketUrl).pathname.split('/').pop()])).rows[0];
    assert.deepEqual(assignment,{group_id:fixture.groups.cedar,assignee_id:fixture.users.agent.id});
    if(process.argv.includes('--ticket-assignment-only')) {
      assert.deepEqual(errors,[]);
      console.log('PASS: Save details returned success, completed navigation and persisted the selected group/assignee in the UI and database.');
    } else {
      await login('agent');await page.goto(ticketUrl);
      await page.getByText('Add a private note',{exact:true}).click();
      await page.getByLabel('Private note',{exact:true}).fill('SYNTHETIC-PRIVATE-STAFF-ONLY');
      await page.getByRole('button',{name:'Save private note'}).click();await page.locator('article.message').getByText('SYNTHETIC-PRIVATE-STAFF-ONLY',{exact:true}).waitFor();
      await page.getByLabel('Public reply').fill('Synthetic durable account draft');
      await page.getByRole('button',{name:'Save public draft',exact:true}).click();await page.getByText('Draft saved to your account.',{exact:true}).waitFor();
      await page.reload();assert.equal(await page.getByLabel('Public reply').inputValue(),'Synthetic durable account draft');
      await page.getByLabel('Public reply').fill('A helpful agent reply.');await page.getByRole('button',{name:'Send public reply'}).click();await page.locator('article.message').getByText('A helpful agent reply.',{exact:true}).waitFor();
      await page.getByLabel('Resolution details',{exact:true}).first().fill('Synthetic production resolution.');
      await page.getByRole('button',{name:'Resolve ticket',exact:false}).click();await page.getByRole('button',{name:'Reopen ticket',exact:false}).waitFor();
      await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:'test-results/ticket-desktop.png',fullPage:true});
      await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:'test-results/ticket-mobile.png',fullPage:true});
      await page.goto(origin+'/');await page.getByRole('link',{name:/Resolved/}).click();
      await page.locator('select[name="group"]').selectOption(fixture.groups.cedar);
      await page.getByRole('button',{name:'Apply group'}).click();await page.waitForURL(/group=/);
      await page.setViewportSize({width:320,height:740});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.setViewportSize({width:390,height:844});
      await page.screenshot({path:'test-results/inbox-mobile.png',fullPage:true});
      await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:'test-results/inbox-desktop.png',fullPage:true});
      await login('admin');await page.goto(origin+'/manage');await page.getByRole('heading',{name:'People, all connected.'}).waitFor();
      await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:'test-results/people-mobile.png',fullPage:true});
      await login('customer');const directoryDenied=await page.goto(origin+'/manage');assert.equal(directoryDenied.status(),404);await page.goto(ticketUrl);
      assert.equal(await page.getByText('SYNTHETIC-PRIVATE-STAFF-ONLY',{exact:true}).count(),0);
      assert.ok(!(await page.content()).includes('SYNTHETIC-PRIVATE-STAFF-ONLY'));
      await page.getByRole('button',{name:'Reopen ticket',exact:false}).click();await page.getByRole('button',{name:'Resolve ticket',exact:false}).waitFor();
      const recoverySecret=randomBytes(32).toString('hex');
      await database().query("INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes')",[createHash('sha256').update(recoverySecret).digest('hex'),fixture.businesses.cedar,fixture.users.customer.id]);
      await page.goto(origin+'/reset#token='+recoverySecret);
      await page.getByLabel('New password',{exact:true}).fill(fixture.password);
      assert.equal(new URL(page.url()).hash,'');
      await page.getByRole('button',{name:'Set new password'}).click();await page.waitForURL(origin+'/login?reset=done');
      await page.getByText('Password updated. Sign in with your new password.',{exact:true}).waitFor();
      await login('customer');await page.goto(ticketUrl);
      execFileSync('docker',['restart',name],{stdio:'pipe'});await waitReady(origin);await page.reload();await page.getByText('A helpful agent reply.',{exact:true}).waitFor();
      await login('otherOrg');const denied=await page.goto(ticketUrl);assert.equal(denied.status(),404);
      await login('otherAgent');const foreign=await page.goto(ticketUrl);assert.equal(foreign.status(),404);
      await browserPermissions({ browser, fixture, origin, ticketUrl });
      await login('agent');
      await browserReplyRetry({ page, fixture, origin });
      await browserWorkspace({ browser, fixture, origin });
      await browserCollaboration({ browser, fixture, origin });
      await browserSla({ browser, fixture, origin, runJob:()=>JSON.parse(execFileSync('docker',['exec',name,'node','scripts/run-automation.mjs','--confirm-automation'],{encoding:'utf8'})) });
      await browserKnowledge({ browser, fixture, origin });
      await browserOperations({ browser, fixture, origin });
      await browserAttachments({ browser, fixture, origin });
      await login('admin');
      await page.goto(origin+'/manage');
      const invites=page.locator('form').filter({has:page.getByLabel('Initial password (optional)',{exact:true})});
      const inviteEmail='invitation-browser@example.invalid';
      await invites.getByLabel('Full name',{exact:true}).fill('Invited browser customer');
      await invites.getByLabel('Email',{exact:true}).fill(inviteEmail);
      await invites.getByRole('button',{name:/Add person/}).press('Enter');
      const inviteRecord=page.locator('details.person').filter({hasText:inviteEmail});
      await inviteRecord.waitFor();
      const legacyInvitation=randomBytes(32).toString('hex');
      await database().query(`INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at)
        SELECT $1,tenant_id,id,now()+interval '30 minutes' FROM users WHERE tenant_id=$2 AND email=$3`,
      [createHash('sha256').update(legacyInvitation).digest('hex'),fixture.businesses.cedar,inviteEmail]);
      await inviteRecord.locator('summary').press('Enter');
      const issue=inviteRecord.getByRole('button',{name:'Create setup link',exact:true});
      assert.equal(await issue.getAttribute('data-slot'),'button');
      await issue.press('Enter');
      const setupLink=inviteRecord.getByLabel('Private setup link',{exact:true});
      await setupLink.waitFor();
      assert.equal(await setupLink.getAttribute('data-slot'),'input');
      assert.equal(await setupLink.getAttribute('type'),'password');
      assert.ok(await setupLink.evaluate(input=>input.readOnly));
      assert.equal((await post('reset',{token:legacyInvitation,password:fixture.password})).status,400);
      const invitePage=await browser.newPage({viewport:{width:375,height:812}});
      await invitePage.goto(await setupLink.inputValue());
      await invitePage.getByRole('heading',{name:'Accept your Resolve invitation',exact:true}).waitFor();
      const newPassword=invitePage.getByLabel('New password',{exact:true});
      assert.equal(await newPassword.getAttribute('data-slot'),'input');
      assert.ok(await invitePage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await invitePage.screenshot({path:'test-results/invitation-mobile.png',fullPage:true});
      await newPassword.fill(fixture.password);
      await newPassword.press('Tab');
      const setPassword=invitePage.getByRole('button',{name:'Set new password',exact:true});
      assert.equal(await setPassword.getAttribute('data-slot'),'button');
      assert.ok(await setPassword.evaluate(button=>button===document.activeElement && button.matches(':focus-visible')));
      await invitePage.keyboard.press('Enter');
      await invitePage.waitForURL(origin+'/login?reset=done');
      await invitePage.close();
      console.log('PASS: built-image shared setup and invitation controls, system font, 375px layout, keyboard focus, masked invite link and invite redemption.');
      assert.deepEqual(errors,[]);
      console.log('PASS: built-container health/404/static assets, real Postgres sign-in/intake/replies/notes/resolve/reopen, server isolation, origin checks, session revocation, restart persistence and responsive Chromium smoke. Email delivery simulated separately; no live provider, managed preview or actual phone certified.');
    }
  }
} finally {
  await browser?.close();await closeDatabase();
  const web=spawnSync('docker',['rm','--force','--volumes',name],{stdio:'pipe'});
  const postgres=spawnSync('docker',['rm','--force','--volumes',db],{stdio:'pipe'});
  const net=spawnSync('docker',['network','rm',network],{stdio:'pipe'});
  if(web.status!==0||postgres.status!==0||net.status!==0)throw new Error('Test container/network cleanup failed: '+name);
}
