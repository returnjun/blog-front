import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, QA_OUT, STUDIO_EDITOR_ISOLATED } = process.env;
if (base !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password || STUDIO_EDITOR_ISOLATED !== 'yes')
  throw Error('只允许在本地独立验收库使用临时账号修改密码');

const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const session = '/api/v1/admin/session';
const change = '/api/v1/admin/password';
const headers = { 'X-Blog-Request': '1' };
const next = randomUUID();
const errors = [];
const login = (ctx, value) => ctx.request.post(session, { headers, data: { username, password: value } });
let changed = false;
try {
  const ctx = await browser.newContext({ baseURL: base, locale: 'zh-CN', viewport: { width: 1280, height: 850 } });
  const other = await browser.newContext({ baseURL: base });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => errors.push(e.message));
  const trigger = page.locator('#change-password');
  const dialog = page.locator('#password-dialog');
  const visible = async name => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '溢出 ' + name);
    if (QA_OUT) await page.screenshot({ path: join(QA_OUT, name + '.png'), animations: 'disabled' });
  };
  const guest = await other.request.put(change, { headers, data: {} });
  assert.equal(guest.status(), 401);
  assert.equal((await login(other, password)).status(), 200);
  await page.goto('/admin/');
  await page.locator('#signin').waitFor();
  assert(!await trigger.isVisible());
  await page.getByLabel('站主账号').fill(username);
  await page.locator('#signin-password').fill(password);
  await page.getByRole('button', { name: '登录写作台' }).click();
  await trigger.waitFor();
  await page.getByRole('radio', { name: '雪天', exact: true }).check();

  await page.goto('/admin/ai');
  await page.getByRole('button', { name: '模型设置' }).click();
  const protocol = page.locator('.ai-gateway fieldset:enabled select[name=protocol]');
  await protocol.waitFor();
  await protocol.selectOption('OPENAI');
  await protocol.click();
  await page.locator('select[name=protocol]:open').waitFor();
  await visible('protocol-snow');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await protocol.inputValue(), 'ANTHROPIC');
  assert.match(await page.locator('.ai-gateway [name=endpoint]').inputValue(), /messages$/);
  await protocol.selectOption('OLLAMA');
  assert.match(await page.locator('.ai-gateway [name=endpoint]').inputValue(), /api\/chat$/);
  await page.setViewportSize({ width: 375, height: 786 });
  await protocol.click();
  await page.locator('select[name=protocol]:open').waitFor();
  await visible('protocol-mobile');
  await page.keyboard.press('Escape');
  assert(await protocol.isVisible());

  await page.setViewportSize({ width: 1280, height: 850 });
  await page.goto('/admin/articles');
  await page.getByRole('radio', { name: '晴天', exact: true }).check();
  await page.locator('#sc-filter-type').selectOption('TECH');
  await page.locator('#sc-filter-visibility').click();
  await page.locator('#sc-filter-visibility:open').waitFor();
  await visible('filters-sun');
  await page.keyboard.press('Escape');
  await page.locator('#sc-filter-visibility').selectOption('PUBLIC');
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await page.waitForURL(/type=TECH.*visibility=PUBLIC/);
  await page.locator('#sc-filter-type').waitFor();
  assert.equal(await page.locator('#sc-filter-visibility').inputValue(), 'PUBLIC');

  await page.goto('/admin/articles/new');
  await page.locator('#sc-title').fill('未保存的改动');
  await trigger.click();
  await page.locator('.sf-toast').filter({ hasText: '请先保存' }).waitFor();
  assert(!await dialog.isVisible());
  assert.equal(await page.locator('#sc-title').inputValue(), '未保存的改动');
  await page.close();

  const desk = await ctx.newPage();
  desk.setDefaultTimeout(10000);
  desk.on('pageerror', e => errors.push(e.message));
  await desk.goto('/admin/');
  await desk.getByRole('radio', { name: '雪天', exact: true }).check();
  const edit = desk.locator('#change-password');
  const prompt = desk.locator('#password-dialog');
  const field = key => prompt.locator('[name=' + key + ']');
  const confirm = prompt.locator('[type=submit]');
  const message = prompt.locator('[role=alert]');
  const shot = async name => {
    assert(await desk.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert(await prompt.evaluate(d => d.scrollWidth <= d.clientWidth + 1));
    if (QA_OUT) await desk.screenshot({ path: join(QA_OUT, name + '.png'), animations: 'disabled' });
  };
  await edit.click();
  await shot('password-snow');
  await field('currentPassword').fill('cancelled');
  await prompt.getByRole('button', { name: '显示当前密码' }).click();
  assert.equal(await field('currentPassword').getAttribute('type'), 'text');
  await desk.keyboard.press('Escape');
  await prompt.waitFor({ state: 'hidden' });
  for (const width of [320, 390, 768, 950]) {
    await desk.setViewportSize({ width, height: 800 });
    await edit.click();
    await shot('password-' + width);
    assert.equal(await field('currentPassword').inputValue(), '');
    assert.equal(await field('currentPassword').getAttribute('type'), 'password');
    await prompt.getByRole('button', { name: '取消' }).click();
  }
  await desk.setViewportSize({ width: 1280, height: 850 });
  await edit.click();
  const writes = [];
  desk.on('request', r => { if (new URL(r.url()).pathname === change) writes.push(r.method()); });
  await field('currentPassword').fill('incorrect');
  await field('newPassword').fill('short');
  await confirm.click();
  assert.match(await message.textContent(), /12/);
  await field('newPassword').fill('汉'.repeat(25));
  await confirm.click();
  assert.match(await message.textContent(), /72/);
  await field('newPassword').fill(next);
  await field('confirmation').fill('different');
  await confirm.click();
  assert.match(await message.textContent(), /不一致/);
  assert.deepEqual(writes, []);
  await field('confirmation').fill(next);
  async function submitPassword() {
    const [response] = await Promise.all([
      desk.waitForResponse(r => new URL(r.url()).pathname === change && r.request().method() === 'PUT'),
      confirm.click()
    ]);
    assert.deepEqual(Object.keys(response.request().postDataJSON()).sort(), ['currentPassword', 'newPassword']);
    return response;
  }
  const denied = await submitPassword();
  assert.equal(denied.status(), 400);
  await message.filter({ hasText: '当前密码不正确' }).waitFor();
  assert.equal((await other.request.get(session)).status(), 200);
  await field('currentPassword').fill(password);
  const saved = await submitPassword();
  changed = saved.ok();
  assert.equal(saved.status(), 200);
  assert.equal((await saved.json()).code, '0000');
  await desk.locator('#signin').waitFor();
  assert.match(await desk.locator('#auth-feedback').textContent(), /密码已修改/);
  assert.equal(await desk.locator('#sign-in-form [name=username]').inputValue(), username);
  assert(!await edit.isVisible());
  await desk.waitForFunction(() => [...document.querySelectorAll('#password-form input[type=password]')].every(el => !el.value));
  if (QA_OUT) await desk.screenshot({ path: join(QA_OUT, 'password-success.png'), animations: 'disabled' });
  assert.equal((await ctx.request.get(session)).status(), 401);
  assert.equal((await other.request.get(session)).status(), 401);
  assert.equal((await login(other, password)).status(), 401);
  await desk.locator('#signin-password').fill(next);
  await desk.getByRole('button', { name: '登录写作台' }).click();
  await edit.waitFor();
  assert.equal((await ctx.request.get(session)).status(), 200);
  assert.deepEqual(writes, ['PUT', 'PUT']);
  assert.deepEqual(errors, []);
  console.log('密码修改 匿名 401，旧密码错误 400，成功 200/0000，两端会话 401，旧密码登录 401，新密码登录 200。');
  console.log('已验证未保存编辑保护、取消清空、输入校验、密码显隐、模型切换、筛选、两套主题与 320–1280px 布局。');
} finally {
  try {
    if (changed) {
      const restore = await browser.newContext({ baseURL: base });
      assert.equal((await login(restore, next)).status(), 200);
      const response = await restore.request.put(change, { headers, data: { currentPassword: next, newPassword: password } });
      assert.equal(response.status(), 200);
      console.log('已恢复独立测试账号，未修改本机站主密码。');
    }
  } finally { await browser.close(); }
}
