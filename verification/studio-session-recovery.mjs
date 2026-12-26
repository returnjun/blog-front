import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// 仅在独立本地验收库创建私密草稿。通过同一浏览器上下文退出登录，真实触发会话失效。
const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  STUDIO_EDITOR_ISOLATED: isolated, QA_OUT: output } = process.env;
if (isolated !== 'yes' || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base) || !username || !password)
  throw new Error('请使用独立本地验收站点及测试账号，并设置 STUDIO_EDITOR_ISOLATED=yes。');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
try {
  const context = await browser.newContext({ baseURL: base, locale: 'zh-CN', viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const title = page.locator('#sc-title');
  const body = page.locator('.im-text');
  const save = page.locator('[data-action=save]');
  const signIn = page.locator('#signin');
  const name = page.getByLabel('站主账号');
  async function login() {
    await name.fill(username);
    await page.getByLabel('密码', { exact: true }).fill(password);
    await page.getByRole('button', { name: '登录写作台' }).click();
    await page.locator('#workspace').waitFor();
  }
  async function expire() {
    const response = await context.request.delete('/api/v1/admin/session', { headers: { 'X-Blog-Request': '1' } });
    assert.equal(response.status(), 200);
  }
  async function send(control, method, path, expected) {
    const [response] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/admin/' + path && r.request().method() === method),
      control.click()
    ]);
    assert.equal(response.status(), expected, method + ' ' + path);
    console.log(method, path, expected);
    return (await response.json()).data;
  }
  async function resume() {
    await signIn.waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 0, '过期后登录表单不能被弹窗遮挡');
    assert.ok(await name.evaluate(el => el === document.activeElement), '账号框可聚焦');
    await login();
  }

  await page.goto('/admin/articles/new');
  await login();
  const original = '会话恢复验收 ' + Date.now();
  const text = '登录后仍可继续编辑这篇私密草稿。';
  await title.fill(original);
  await body.fill(text);
  await expire();
  await send(page.getByRole('button', { name: '插入媒体', exact: true }), 'GET', 'media', 401);
  await resume();
  assert.equal(await title.inputValue(), original);
  assert.equal(await body.inputValue(), text);
  const draft = await send(save, 'POST', 'articles', 200);
  const path = 'articles/' + draft.id;
  assert.equal(draft.visibility, 'PRIVATE');
  await page.waitForURL(url => url.pathname === '/admin/' + path);
  const address = page.url();

  await expire();
  const edited = original + '（已修改）';
  await title.fill(edited);
  await send(page.locator('#studio-nav a[data-section=desk]'), 'PUT', path + '/autosave', 401);
  await resume();
  assert.equal(page.url(), address);
  assert.equal(await title.inputValue(), edited);
  assert.equal(await body.inputValue(), text);
  const saved = await send(save, 'PUT', path, 200);
  const read = await context.request.get('/api/v1/admin/' + path);
  assert.equal(read.status(), 200);
  const { data } = await read.json();
  assert.equal(data.title, edited);
  assert.equal(data.bodyMarkdown, text);
  assert.equal(data.version, saved.version);
  assert.ok(saved.version > draft.version);
  console.log('GET', path, 200, data.status, data.visibility, 'version', data.version);
  await page.reload();
  assert.equal(await title.inputValue(), edited);
  assert.equal(await body.inputValue(), text);
  if (output) await page.screenshot({ path: join(output, 'studio-session-recovery.png') });

  await page.goto('/admin/albums');
  await page.getByRole('button', { name: '新建相册', exact: true }).click();
  const album = page.locator('.sa-studio input[name=title]');
  await album.fill('未保存的相册');
  await expire();
  await send(page.getByRole('button', { name: '从媒体库选择', exact: true }), 'GET', 'media', 401);
  await resume();
  assert.equal(await album.inputValue(), '未保存的相册');
  assert.deepEqual(errors, []);
  console.log('文章媒体选择、离开时自动保存和相册选图均可在重新登录后恢复。');
} finally { await browser.close(); }
