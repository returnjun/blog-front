import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// 只在浏览器内输入，不保存。直接验证浏览器实际插入的文字和提交前的有效性。
const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password } = process.env;
if (!base || !username || !password) throw new Error('请配置测试站点和站主账号。');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
try {
  const context = await browser.newContext({ baseURL: base, locale: 'zh-CN' });
  const page = await context.newPage();
  await page.goto('/admin/projects/new');
  await page.getByLabel('站主账号').fill(username);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录写作台' }).click();
  page.on('dialog', dialog => dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss());
  const writes = [];
  page.on('request', request => {
    if (!['GET', 'HEAD'].includes(request.method())) writes.push(request.method());
  });
  async function check(selector, max) {
    const field = page.locator(selector);
    const text = '📮'.repeat(max);
    await field.focus();
    await page.keyboard.insertText(text);
    const value = await field.inputValue();
    console.log(selector, '期望', max, '实际', Array.from(value).length);
    assert.equal(value, text);
    assert.ok(await field.evaluate(el => el.checkValidity()));
    await page.keyboard.insertText('多');
    assert.equal(await field.inputValue(), text + '多');
    assert.equal(await field.evaluate(el => el.checkValidity()), false);
    await field.fill('测试');
    assert.ok(await field.evaluate(el => el.checkValidity()));
  }
  await check('#sc-name', 200);
  await check('#sc-summary', 500);
  await page.goto('/admin/tools/new');
  await check('#sc-name', 100);
  await page.goto('/admin/albums');
  await page.getByRole('button', { name: '新建相册', exact: true }).click();
  await check('.sa-studio input[name=title]', 80);
  await check('.sa-studio textarea[name=description]', 500);
  await page.goto('/admin/articles/new');
  await check('#sc-title', 200);
  await check('#sc-summary', 500);
  const date = page.locator('#sc-contentDate');
  for (const [value, valid] of [['0999-12-31', false], ['1000-01-01', true], ['9999-12-31', true], ['10000-01-01', false], ['', true]]) {
    await date.fill(value);
    assert.equal(await date.evaluate(el => el.checkValidity()), valid, value);
  }
  assert.deepEqual(writes, []);
  console.log('全部输入校验通过，未发送保存请求。');
} finally { await browser.close(); }
