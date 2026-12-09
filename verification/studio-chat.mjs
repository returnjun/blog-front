import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// Read-only browser regression using a real running studio and a fresh profile.
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const { BLOG_PREVIEW_URL, STUDIO_QA_USERNAME, STUDIO_QA_PASSWORD } = process.env;
if (!BLOG_PREVIEW_URL || !STUDIO_QA_USERNAME || !STUDIO_QA_PASSWORD) {
  throw new Error('请配置测试写作台地址及测试站主账号。');
}
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  const errors = [], mutations = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => {
    if (r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/api/v1/admin/ai/')) mutations.push(r.method());
  });
  await page.goto(new URL('/admin/', BLOG_PREVIEW_URL).href);
  await page.getByLabel('站主账号').fill(STUDIO_QA_USERNAME);
  await page.getByLabel('密码', { exact: true }).fill(STUDIO_QA_PASSWORD);
  await page.getByRole('button', { name: '登录写作台' }).click();
  const nav = page.getByRole('navigation', { name: '写作台导航' });
  await nav.waitFor();
  assert.deepEqual((await nav.getByRole('link').allTextContents()).slice(0, 2), ['工作台', '对话']);
  const studioHeader = page.locator('.site-header');
  const sharedLayout = () => page.evaluate(() => {
    const box = selector => {
      const r = document.querySelector(selector).getBoundingClientRect();
      return [Math.round(r.left), Math.round(r.width)];
    };
    return [box('.site-header'), box('#studio-nav'), box('#studio-screen'), getComputedStyle(document.body).backgroundImage];
  });
  const deskLayout = await sharedLayout();
  await nav.getByRole('link', { name: '对话', exact: true }).click();
  const message = page.getByRole('textbox', { name: '消息' });
  await message.waitFor();
  assert.deepEqual(await sharedLayout(), deskLayout, '对话应复用与工作台相同的页头、导航和内容边界');
  assert.ok(await studioHeader.isVisible());
  assert.ok(await nav.getByRole('link', { name: '工作台', exact: true }).isVisible());
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  assert.equal(await page.locator('html').getAttribute('data-season'), 'snow');
  assert.equal(await page.locator('.ai-layout').getAttribute('data-empty'), 'true');
  const catalogResponse = await page.request.get(new URL('/api/v1/admin/ai/models', BLOG_PREVIEW_URL).href);
  assert.equal(catalogResponse.status(), 200);
  const { effectiveModel, models } = (await catalogResponse.json()).data;
  assert.ok(effectiveModel);
  const selected = models.find(id => id !== effectiveModel) || effectiveModel;
  const picker = page.getByRole('button', { name: /^选择模型/ });
  await page.getByRole('button', { name: '选择模型，当前：跟随上次使用 · ' + effectiveModel, exact: true }).waitFor();
  await picker.click();
  await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/admin/ai/models' && r.ok()),
    page.getByRole('button', { name: '刷新列表' }).click()
  ]);
  if (process.env.STUDIO_MODEL_SCREENSHOT) {
    await page.getByRole('searchbox', { name: '搜索模型' }).focus();
    await page.screenshot({ path: process.env.STUDIO_MODEL_SCREENSHOT });
  }
  await page.getByRole('searchbox', { name: '搜索模型' }).fill(selected);
  await page.getByRole('option', { name: selected, exact: true }).click();
  await message.fill('第一段');
  await message.press('Shift+Enter');
  assert.equal(await message.inputValue(), '第一段\n');
  await page.reload();
  await message.waitFor();
  assert.equal(await picker.getAttribute('aria-label'), '选择模型，当前：' + selected);
  assert.equal(await message.inputValue(), '第一段\n');
  await picker.click();
  await page.getByRole('option', { name: '跟随上次使用 · ' + effectiveModel, exact: true }).click();
  assert.equal(await picker.getAttribute('data-selection'), 'follow');
  assert.equal(await picker.locator('.ai-model-label').innerText(), effectiveModel);
  const modes = page.getByRole('group', { name: '当前模式' });
  await modes.getByRole('button', { name: '发布' }).click();
  assert.equal(await page.getByLabel('文章类型').isVisible(), true);
  assert.equal(await page.getByText('生成的文章将公开发布到博客。').isVisible(), true);
  await modes.getByRole('button', { name: '对话' }).click();
  assert.equal(await page.getByLabel('文章类型').isVisible(), false);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const recent = page.getByRole('button', { name: '最近对话', exact: true });
    await recent.click();
    assert.equal(await recent.getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(await recent.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await nav.getByRole('link', { name: '工作台', exact: true }).click();
  await page.getByRole('heading', { name: '邮局工作台' }).waitFor();
  assert.deepEqual(mutations, [], '仅预览或切换模式不应写入会话或发布文章');
  assert.deepEqual(errors, []);
  console.log('写作台导航、对话草稿、模式切换、手机抽屉和空会话检查通过。');
} finally {
  await browser.close();
}
