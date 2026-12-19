import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, QA_OUT, STUDIO_EDITOR_ISOLATED } = process.env;
if (base !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password || STUDIO_EDITOR_ISOLATED !== 'yes')
  throw Error('仅允许使用独立验收站点');
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
try {
  const ctx = await browser.newContext({ baseURL: base, locale: 'zh-CN', viewport: { width: 1480, height: 942 } });
  const guest = await browser.newContext({ baseURL: base });
  const api = '/api/v1/admin';
  const gateway = '/ai/gateway';
  const headers = { 'X-Blog-Request': '1' };
  async function call(path, data, method = data ? 'POST' : 'GET', expected = 200) {
    const res = await ctx.request.fetch(api + path, { data, method, headers });
    const body = await res.json();
    assert.equal(res.status(), expected, body.info);
    if (expected < 300) assert.equal(body.code, '0000', body.info);
    return body.data;
  }
  assert.equal((await guest.request.get(api + gateway)).status(), 401);
  assert.equal((await call('/session', { username, password })).username, username);
  const initial = await call(gateway);
  assert(initial.hasApiKey && !Object.hasOwn(initial, 'apiKey'));
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', fail => errors.push(fail.message));
  const dialog = page.locator('dialog.ai-gateway');
  const field = name => dialog.locator('[name="' + name + '"]');
  const click = name => dialog.getByRole('button', { name, exact: true }).click();
  const trigger = page.locator('.ai-model-trigger');
  const open = async () => {
    await page.getByRole('button', { name: '模型设置' }).click();
    await dialog.locator('fieldset:enabled').waitFor();
    assert.equal(await field('apiKey').inputValue(), '');
  };
  const snap = async name => {
    if (QA_OUT) await page.screenshot({ path: join(QA_OUT, 'gateway-' + name + '.png'), animations: 'disabled' });
  };
  const submit = async (name, route, method) => {
    const [res] = await Promise.all([
      page.waitForResponse(r => r.request().method() === method && new URL(r.url()).pathname === api + gateway + route,
        { timeout: 40000 }), click(name)
    ]);
    const body = await res.json();
    assert.equal(res.status(), 200, body.info);
    return body.data;
  };
  await page.goto('/admin/ai');
  await open();
  assert.equal(await field('endpoint').inputValue(), initial.endpoint);
  assert.equal(await field('protocol').inputValue(), initial.protocol);
  const models = (await submit('获取模型', '/models', 'POST')).models;
  assert(models.length > 0 && models.length === new Set(models).size);
  const model = process.env.STUDIO_AGENT_MODEL || ['deepseek-flash', 'deepseek-v4-pro', 'gpt-4o-mini'].find(id => models.includes(id));
  assert(model && models.includes(model), '需要设置 STUDIO_AGENT_MODEL 为一个实际的对话模型');
  console.log('GET gateway 200, anonymous 401, POST models 200, count', models.length, 'selected', model);
  await field('query').fill(model.split('-')[0]);
  await dialog.getByLabel('可用模型', { exact: true }).selectOption(model);
  assert.equal(await field('defaultModel').inputValue(), model);
  await field('followLast').uncheck();
  const probe = await submit('测试连接', '/test', 'POST');
  assert.equal(probe.model, model);
  console.log('POST test 200', model, probe.latencyMs, 'ms');
  await dialog.locator('.ai-gateway-status[data-state=success]').waitFor();
  assert.deepEqual(await call(gateway), initial, '测试连接不应改动设置');
  await snap('desktop');
  const saved = await submit('保存设置', '', 'PUT');
  assert.equal(saved.version, initial.version + 1);
  assert.equal(saved.followLast, false);
  assert(saved.hasApiKey && !Object.hasOwn(saved, 'apiKey'));
  await dialog.waitFor({ state: 'hidden' });
  await page.reload();
  await page.locator('.ai-model-trigger[data-selection=fixed]').waitFor();
  assert.equal((await trigger.innerText()).trim(), model);
  const list = await call('/ai/models');
  assert.equal(list.effectiveModel, model);
  assert.equal(list.gatewayVersion, saved.version);
  assert.deepEqual(new Set(list.models), new Set(models));
  console.log('PUT gateway 200, reload fixed, effective', list.effectiveModel, 'version', saved.version);
  await snap('saved');
  await page.setViewportSize({ width: 390, height: 844 });
  await open();
  assert.equal(await field('defaultModel').inputValue(), model);
  await snap('mobile');
  assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await field('protocol').selectOption('OLLAMA');
  assert((await field('endpoint').inputValue()).endsWith('/api/chat'));
  await click('测试连接');
  await dialog.locator('.ai-gateway-status[data-state=error]').waitFor();
  await click('取消');
  assert.deepEqual(await call(gateway), saved);
  assert.deepEqual(errors, []);
  console.log('Mobile layout, blank key, cancel, new destination key validation passed');
  const requestId = randomUUID();
  let task = await call('/ai/tasks', { action: 'AUTO', requestId, content: '你好，请只回答 OK。' }, 'POST', 202);
  for (let i = 0; i < 90 && ['RUNNING', 'QUEUED'].includes(task.state); i++) {
    await sleep(1000);
    task = await call('/ai/tasks/' + requestId);
  }
  assert.equal(task.state, 'DONE', task.error);
  const thread = await call('/ai/conversations/' + task.conversationId);
  assert.equal(thread.messages.at(-1).model, model);
  assert(thread.messages.at(-1).content.trim());
  console.log('AUTO 202 -> DONE, assistant model', model);
  const updated = await call(gateway, { endpoint: saved.endpoint, protocol: saved.protocol,
    version: saved.version, defaultModel: model, followLast: true }, 'PUT');
  assert.equal(updated.followLast, true);
  const follow = await call('/ai/models');
  assert.equal(follow.lastUsedModel, model);
  assert.equal(follow.effectiveModel, model);
  assert.equal(follow.followLast, true);
  console.log('Follow last verified, version', updated.version);
  await call(gateway, { ...initial, followLast: false }, 'PUT', 409);
  await call(gateway, { endpoint: 'http://127.0.0.1:8899/../v1', protocol: 'OPENAI', defaultModel: model,
    clearApiKey: true, version: updated.version }, 'PUT', 400);
  assert.deepEqual(await call(gateway), updated);
  console.log('Stale change 409, invalid address 400, settings intact');
} finally {
  await browser.close();
}
