import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { authorizedAutomation, enableManagedAutomation } from '../lib/managed-automation.ts';

test('provisions or updates the same workspace schedule using a scoped signed callback', async () => {
  const calls = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    calls.push({ path: request.url, method: request.method, signed: request.headers.authorization?.startsWith('AWS4-HMAC-SHA256 '), payload: JSON.parse(body) });
    response.setHeader('Content-Type', 'application/json');
    if (calls.length === 2) {
      response.writeHead(409, { 'x-amzn-errortype': 'ConflictException' }).end('{"message":"Already exists"}');
    } else response.end('{"ScheduleArn":"arn:aws:scheduler:us-east-1:123456789012:schedule/test/resolve-automation"}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const stub = {
    APP_ORIGIN: 'http://127.0.0.1:19002', RESOLVE_AUTOMATION_KEY: randomBytes(32).toString('hex'),
    AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: 'resolve-fixture-access', AWS_SECRET_ACCESS_KEY: 'resolve-disposable-test-only',
    AWS_SCHEDULER_GROUP: 'fixture', AWS_SCHEDULER_EXECUTION_ROLE_ARN: 'arn:aws:iam::123456789012:role/fixture',
    RESOLVE_AUTOMATION_FUNCTION_ARN: 'arn:aws:lambda:us-east-1:123456789012:function:fixture',
    RESOLVE_SCHEDULER_TEST_ENDPOINT: 'http://127.0.0.1:'+server.address().port,
  };
  const previous = Object.fromEntries(Object.keys(stub).map(key => [key, process.env[key]]));
  Object.assign(process.env, stub);
  try {
    const tenant = randomUUID();
    await enableManagedAutomation(tenant);
    await enableManagedAutomation(tenant);
    assert.deepEqual(calls.map(call => call.method), ['POST','POST','PUT']);
    assert.ok(calls.every(call => call.signed && call.path === calls[0].path));
    const payloads = calls.map(({ payload: { ClientToken, ...payload } }) => {
      assert.match(ClientToken, /^[a-f0-9-]{36}$/);
      return payload;
    });
    assert.deepEqual(payloads, [payloads[0], payloads[0], payloads[0]]);
    const { Target } = calls[0].payload;
    assert.equal(Target.Arn, stub.RESOLVE_AUTOMATION_FUNCTION_ARN);
    const event = JSON.parse(Target.Input);
    assert.equal(event.tenant, tenant);
    assert.ok(authorizedAutomation('Bearer '+event.token, tenant));
    assert.equal(authorizedAutomation('Bearer '+event.token, randomUUID()), false);
  } finally {
    for (const [key,value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await new Promise(resolve => server.close(resolve));
  }
});
