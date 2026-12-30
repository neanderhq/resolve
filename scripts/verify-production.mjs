import { choose, saved, unfold } from './page-actions.mjs';
import assert from 'node:assert/strict';
import { execFileSync,spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID,randomBytes } from 'node:crypto';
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
import { browserTitles } from './title-browser.mjs';
import { browserAttachments } from './attachment-browser.mjs';
import { browserOperations } from './operations-browser.mjs';
import { openSetup, openSetupClaim } from './gallery-journeys.mjs';
import project from '../project.json' with { type:'json' };

async function verifyNativeCredentialForms(browser, origin) {
  const password = `synthetic-${randomUUID()}`;
  const journeys = [
    { path: '/login', button: 'Sign in', fields: { workspace: 'synthetic-cedar', email: 'native-form@example.invalid', password } },
    { path: '/reset', button: 'Set new password', fields: { password } },
    { path: '/accept', button: 'Join', fields: { password } },
  ];
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    for (const { path, button, fields } of journeys) {
      const page = await context.newPage();
      await page.goto(origin + path);
      const form = page.locator('form').filter({ has: page.locator('input[name="password"]') });
      assert.equal(await form.getByRole('button', { name: button, exact: true }).isDisabled(), true, `${path} takes no click before it can answer`);
      assert.equal(await form.getAttribute('method'), 'post', `${path} declares a native POST before entering credentials`);
      for (const [name, value] of Object.entries(fields)) {
        await form.locator(`input[name="${name}"]`).fill(value);
      }

      // Commit the native navigation in Chromium without invoking a server action.
      await page.route('**/*', route => route.request().isNavigationRequest()
        ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Submitted</title>' })
        : route.fallback());
      const [request] = await Promise.all([
        page.waitForRequest(request => request.isNavigationRequest() && request.frame() === page.mainFrame()),
        page.waitForEvent('framenavigated', frame => frame === page.mainFrame()),
        // The button waits for the scripts, so the browser's own way of sending is used here.
        form.evaluate(element => element.submit()),
      ]);
      await page.waitForLoadState();
      assert.equal(request.method(), 'POST', `${path} submits a native POST`);
      assert.ok(request.url() === origin + path, `${path} keeps credentials out of the request URL`);
      const body = new URLSearchParams(request.postData());
      for (const [name, value] of Object.entries(fields)) {
        assert.ok(body.get(name) === value, `${path} sends ${name} only in the body`);
      }

      const session = await context.newCDPSession(page);
      const { entries, currentIndex } = await session.send('Page.getNavigationHistory');
      assert.ok(currentIndex > 0, `${path} commits the submission to navigation history`);
      assert.ok(entries.every(entry => entry.url === origin + path || entry.url === 'about:blank'), `${path} keeps credentials out of navigation history`);
      await page.close();
    }
  } finally {
    await context.close();
  }
  console.log('PASS: Chromium with scripts disabled keeps sign-in, reset and invitation credentials in POST bodies and out of request URLs and navigation history.');
}

const image=process.env.NEANDER_TEMPLATE_IMAGE||'neander-app-starter:ci';
const name='resolve-check-'+randomUUID(),port=await freePort(),origin=`http://127.0.0.1:${port}`;
const network=name+'-net',db=name+'-db',password=randomBytes(24).toString('hex');
const publisherDirectory=mkdtempSync(join(tmpdir(),'resolve-publisher-'));
const publisherAdapter=join(publisherDirectory,'publisher.cjs');
const publisherOrigin='https://runtime.example.invalid';
let browser;
try {
  writeFileSync(publisherAdapter,'exports.requestFirstPublisher = async () => new Response(null, { status: 409 });\n',{mode:0o644});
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
  execFileSync('docker',['run','--detach','--name',name,'--network',network,
    '-e',`DATABASE_URL=postgres://postgres:${password}@${db}:5432/resolve_synthetic`,'-e',`APP_ORIGIN=${origin}`,
    '-e','NEANDER_AUTH_CREDENTIAL_MODE=app-pass','-e',`NEANDER_PUBLISHED_RUNTIME_URL=${publisherOrigin}`,
    '-e',`NEANDER_AUTH_FIRST_PUBLISHER_URL=${publisherOrigin}/cloud/auth/first-publisher`,
    '--mount',`type=bind,source=${publisherAdapter},target=/run/secrets/publisher.cjs,readonly`,
    '--publish',`127.0.0.1:${port}:8080`,image],{stdio:'pipe'});
  await waitReady(origin);
  const restartWeb=async()=>{
    execFileSync('docker',['restart',name],{stdio:'pipe'});
    await waitReady(origin);
  };
  execFileSync('docker',['exec',name,'node','scripts/migrate.mjs'],{stdio:'pipe'});
  const response=await fetch(origin+'/api/health');assert.deepEqual(await response.json(),{status:'ok'});
  assert.equal((await fetch(origin+'/api/missing')).status,404);
  const publisher=await fetch(origin+'/api/actions/setup-link',{
    method:'POST',headers:{origin},body:new URLSearchParams({email:'owner@example.invalid'}),
  });
  assert.equal(publisher.status,409,'The built app loaded the mounted publisher adapter');
  assert.deepEqual(await publisher.json(),{error:'The original publisher needs to verify their account in Neander.'});
  browser=await chromium.launch({headless:true});
  await verifyNativeCredentialForms(browser, origin);
  const setupPage=await browser.newPage({viewport:{width:375,height:812}});
  await openSetup(setupPage, origin);
  const setupCard=setupPage.locator('[data-auth-card]');
  assert.equal(await setupCard.locator('label').count(),1);
  assert.equal(await setupCard.locator('input:not([type=hidden])').count(),1);
  await openSetupClaim(setupPage, origin);
  const setupInput=setupPage.getByLabel('Business name',{exact:true});
  await setupInput.focus();
  const border=label=>setupPage.getByLabel(label,{exact:true}).evaluate(input=>getComputedStyle(input).borderColor);
  await setupPage.keyboard.press('Tab');
  assert.ok(await setupPage.getByLabel('Workspace ID',{exact:true}).evaluate(input=>
    input === document.activeElement && input.matches(':focus-visible')));
  assert.notEqual(await border('Workspace ID'),await border('Your name'),'The field in use has its own edge');
  assert.equal(await setupCard.locator('label').count(),5);
  assert.equal(await setupCard.locator('input:not([type=hidden])').count(),5);
  await setupPage.evaluate(()=>document.fonts.ready);
  assert.ok(await setupCard.evaluate(card=>{const family=getComputedStyle(card).fontFamily;return family.includes('system-ui');}));
  assert.ok(await setupPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const submit=setupPage.getByRole('button',{name:'Create workspace',exact:true});
  assert.equal(await submit.getAttribute('data-slot'),'button');
  assert.ok(await submit.evaluate(button=>{const probe=document.createElement('span');probe.style.backgroundColor='var(--primary)';document.body.append(probe);const expected=getComputedStyle(probe).backgroundColor;probe.remove();return getComputedStyle(button).backgroundColor===expected;}));
  assert.equal(await submit.evaluate(button=>getComputedStyle(button).backgroundColor), 'rgb(37, 99, 235)');
  assert.ok((await submit.boundingBox()).height>=44);
  mkdirSync('test-results',{recursive:true});
  await setupPage.screenshot({path:'test-results/setup-mobile.png',fullPage:true});
  await setupPage.close();
  const fixture=await fixtures();
  const page=await browser.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin,{waitUntil:'load'});
  assert.equal(await page.title(),'Sign in · '+project.name);await page.getByRole('heading',{name:'Welcome back'}).waitFor();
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
  assert.equal((await post('login',{workspace:'synthetic-cedar',email:'admin@example.invalid',password:'wrong-password'})).status,401);
  assert.equal((await post('recover',{workspace:'synthetic-cedar',email:'admin@example.invalid'})).status,503);
  assert.equal((await post('create-ticket',{subject:'Unauthorized',body:'No access'})).status,401);
  const login=async(key)=>{
    await page.goto(origin+'/login');
    await page.getByLabel('Business workspace').fill(fixture.users[key].workspace);
    await page.getByLabel('Email address').fill(fixture.users[key].email);
    await page.getByLabel('Password',{exact:true}).fill(fixture.password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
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
  await page.getByRole('button',{name:'New ticket'}).click();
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
  } else if(process.argv.includes('--titles-only')) {
    await browserTitles({ browser, fixture, origin });
    assert.deepEqual(errors,[]);
  } else if(process.argv.includes('--knowledge-only')) {
    await browserKnowledge({ browser, fixture, origin });
    assert.deepEqual(errors,[]);
  } else if(process.argv.includes('--sla-only')) {
    await browserSla({ browser, fixture, origin, restartWeb, runJob:()=>JSON.parse(execFileSync('docker',['exec',name,'node','scripts/run-automation.mjs','--confirm-automation'],{encoding:'utf8'})) });
    assert.deepEqual(errors,[]);
  } else {
    await page.getByLabel(/^Public reply/).fill('<script>window.resolveXss=true</script> Customer follow-up.');
    await page.getByRole('button',{name:'Send public reply'}).click();
    await page.locator('article.message').getByText('<script>window.resolveXss=true</script> Customer follow-up.',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.resolveXss),undefined);
    await page.setViewportSize({width:1280,height:800});
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();await page.waitForURL(origin+'/login');
    assert.equal((await post('create-ticket',{subject:'Revoked',body:'No access'},{cookie:`resolve_session=${sessionCookie.value}`})).status,401);
    await login('admin');await page.goto(ticketUrl);
    await page.getByRole('button',{name:'Edit details',exact:true}).click();
    await choose(page.getByRole('dialog').getByRole('combobox',{name:'Group',exact:true}), fixture.groups.cedar);
    await choose(page.getByRole('dialog').getByRole('combobox',{name:'Assigned to',exact:true}), fixture.users.agent.id);
    const assignmentResponse=await saved(page,page.getByRole('button',{name:'Save details'}));
    assert.equal(assignmentResponse.status(),200);
    assert.equal(page.url(),ticketUrl);
    const assignedInput=new URLSearchParams(assignmentResponse.request().postData());
    assert.equal(assignedInput.get('group_id'),fixture.groups.cedar);
    assert.equal(assignedInput.get('assignee_id'),fixture.users.agent.id);
    await page.getByRole('button',{name:'Edit details',exact:true}).click();
    assert.equal(await page.locator('select[name="group_id"]').inputValue(),fixture.groups.cedar);
    assert.equal(await page.locator('select[name="assignee_id"]').inputValue(),fixture.users.agent.id);
    const assignment=(await database().query('SELECT group_id,assignee_id FROM tickets WHERE id=$1',[new URL(ticketUrl).pathname.split('/').pop()])).rows[0];
    assert.deepEqual(assignment,{group_id:fixture.groups.cedar,assignee_id:fixture.users.agent.id});
    if(process.argv.includes('--ticket-assignment-only')) {
      assert.deepEqual(errors,[]);
      console.log('PASS: Save details returned success, completed navigation and persisted the selected group/assignee in the UI and database.');
    } else {
      await login('agent');await page.goto(ticketUrl);
      await unfold(page.getByText('Add a private note',{exact:true}));
      await page.getByLabel('Private note',{exact:true}).fill('SYNTHETIC-PRIVATE-STAFF-ONLY');
      await page.getByRole('button',{name:'Save private note'}).click();await page.locator('article.message').getByText('SYNTHETIC-PRIVATE-STAFF-ONLY',{exact:true}).waitFor();
      await page.getByLabel(/^Public reply/).fill('Synthetic durable account draft');
      await page.getByRole('button',{name:'Save draft of the public reply',exact:true}).click();await page.getByText('Draft saved to your account.',{exact:true}).waitFor();
      await page.reload();assert.equal(await page.getByLabel(/^Public reply/).inputValue(),'Synthetic durable account draft');
      await page.getByLabel(/^Public reply/).fill('A helpful agent reply.');await page.getByRole('button',{name:'Send public reply'}).click();await page.locator('article.message').getByText('A helpful agent reply.',{exact:true}).waitFor();
      await page.getByRole('button',{name:'Resolve ticket',exact:true}).click();
      await page.getByRole('dialog').getByLabel('Resolution details',{exact:true}).fill('Synthetic production resolution.');
      await page.getByRole('dialog').getByRole('button',{name:'Resolve ticket',exact:true}).click();await page.getByRole('button',{name:'Reopen ticket',exact:false}).waitFor();
      await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:'test-results/ticket-desktop.png',fullPage:true});
      await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:'test-results/ticket-mobile.png',fullPage:true});
      await page.goto(origin+'/');await page.locator('[data-queue="resolved"]').click();await page.waitForURL(/queue=resolved/);
      await page.getByRole('button',{name:'Filters',exact:true}).click();
      await choose(page.getByRole('combobox',{name:'Group queue',exact:true}), fixture.groups.cedar);await page.waitForURL(/group=/);
      await page.keyboard.press('Escape');
      await page.setViewportSize({width:320,height:740});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.setViewportSize({width:390,height:844});
      await page.screenshot({path:'test-results/inbox-mobile.png',fullPage:true});
      await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:'test-results/inbox-desktop.png',fullPage:true});
      await login('admin');await page.goto(origin+'/manage');await page.waitForURL(origin+'/settings/people');await page.getByRole('heading',{name:'People',exact:true}).waitFor();
      await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:'test-results/people-mobile.png',fullPage:true});
      await login('customer');const directoryDenied=await page.goto(origin+'/manage');assert.equal(directoryDenied.status(),404);await page.goto(ticketUrl);
      assert.equal(await page.getByText('SYNTHETIC-PRIVATE-STAFF-ONLY',{exact:true}).count(),0);
      assert.ok(!(await page.content()).includes('SYNTHETIC-PRIVATE-STAFF-ONLY'));
      await page.getByRole('button',{name:'Reopen ticket',exact:false}).click();await page.getByRole('button',{name:'Resolve ticket',exact:false}).waitFor();
      const recoverySecret=randomBytes(32).toString('hex');
      const {createHash}=await import('node:crypto');
      await database().query("INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes')",[createHash('sha256').update(recoverySecret).digest('hex'),fixture.businesses.cedar,fixture.users.customer.id]);
      await page.goto(origin+'/reset#token='+recoverySecret);
      await page.getByLabel('New password',{exact:true}).fill(fixture.password);
      assert.equal(new URL(page.url()).hash,'');
      await page.getByRole('button',{name:'Set new password'}).click();await page.waitForURL(origin+'/login?reset=done');
      await page.getByText('Password updated. Sign in with your new password.',{exact:true}).waitFor();
      await login('customer');await page.goto(ticketUrl);
      await restartWeb();await page.reload();await page.getByText('A helpful agent reply.',{exact:true}).waitFor();
      await login('otherOrg');const denied=await page.goto(ticketUrl);assert.equal(denied.status(),404);
      await login('otherAgent');const foreign=await page.goto(ticketUrl);assert.equal(foreign.status(),404);
      await browserPermissions({ browser, fixture, origin, ticketUrl });
      await login('agent');
      await browserReplyRetry({ page, fixture, origin });
      await browserWorkspace({ browser, fixture, origin });
      await browserCollaboration({ browser, fixture, origin });
      await browserSla({ browser, fixture, origin, restartWeb, runJob:()=>JSON.parse(execFileSync('docker',['exec',name,'node','scripts/run-automation.mjs','--confirm-automation'],{encoding:'utf8'})) });
      await browserKnowledge({ browser, fixture, origin });
      await browserTitles({ browser, fixture, origin });
      await browserOperations({ browser, fixture, origin });
      await browserAttachments({ browser, fixture, origin });
      await login('admin');
      await page.goto(origin+'/settings/people');
      await page.getByRole('button',{name:'Add person',exact:true}).click();
      const invites=page.locator('form').filter({has:page.getByLabel('Full name',{exact:true})});
      const inviteEmail='invitation-browser@example.invalid';
      await invites.getByLabel('Full name',{exact:true}).fill('Invited browser customer');
      await invites.getByLabel('Email',{exact:true}).fill(inviteEmail);
      await invites.getByRole('button',{name:/Add person/}).press('Enter');
      const inviteRecord=page.locator('tr[data-person]').filter({hasText:inviteEmail});
      await inviteRecord.waitFor();
      const legacyInvitation=randomBytes(32).toString('hex');
      await database().query(`INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at)
        SELECT $1,tenant_id,id,now()+interval '30 minutes' FROM users WHERE tenant_id=$2 AND email=$3`,
      [createHash('sha256').update(legacyInvitation).digest('hex'),fixture.businesses.cedar,inviteEmail]);
      await inviteRecord.getByRole('button',{name:'Invited browser customer',exact:true}).press('Enter');
      const person=page.getByRole('dialog',{name:'Invited browser customer',exact:true});
      const issue=person.getByRole('button',{name:'Create setup link',exact:true});
      assert.equal(await issue.getAttribute('data-slot'),'button');
      await issue.press('Enter');
      const setupLink=person.getByLabel('Private setup link',{exact:true});
      await setupLink.waitFor();
      assert.equal(await setupLink.getAttribute('type'),'password');
      assert.ok(await setupLink.evaluate(input=>input.readOnly));
      assert.equal((await post('reset',{token:legacyInvitation,password:fixture.password})).status,400);
      const invitePage=await browser.newPage({viewport:{width:375,height:812}});
      await invitePage.goto(await setupLink.inputValue());
      await invitePage.getByRole('heading',{name:/^Join /}).waitFor();
      const newPassword=invitePage.getByLabel('Password',{exact:true});
      assert.ok(await invitePage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await invitePage.screenshot({path:'test-results/invitation-mobile.png',fullPage:true});
      await newPassword.fill(fixture.password);
      await newPassword.press('Tab');
      await invitePage.keyboard.press('Tab');
      const setPassword=invitePage.getByRole('button',{name:'Join',exact:true});
      assert.equal(await setPassword.getAttribute('data-slot'),'button');
      assert.ok(await setPassword.evaluate(button=>button===document.activeElement && button.matches(':focus-visible')));
      await invitePage.keyboard.press('Enter');
      await invitePage.waitForURL(origin+'/');
      await invitePage.close();
      console.log('PASS: built-image shared setup and invitation controls, 375px layout, keyboard focus, masked invite link and invite redemption.');
      assert.deepEqual(errors,[]);
      console.log('PASS: built-container health/404/static assets, real Postgres sign-in/intake/replies/notes/resolve/reopen, server isolation, origin checks, session revocation, restart persistence and responsive Chromium smoke. Email delivery simulated separately; no live provider, managed preview or actual phone certified.');
    }
  }
} finally {
  await browser?.close();await closeDatabase();
  const web=spawnSync('docker',['rm','--force','--volumes',name],{stdio:'pipe'});
  const postgres=spawnSync('docker',['rm','--force','--volumes',db],{stdio:'pipe'});
  const net=spawnSync('docker',['network','rm',network],{stdio:'pipe'});
  rmSync(publisherDirectory,{recursive:true,force:true});
  if(web.status!==0||postgres.status!==0||net.status!==0)throw new Error('Test container/network cleanup failed: '+name);
}
