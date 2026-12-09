import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// Uses an authenticated studio and real rendering. The draft stays in browser memory.
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password } = process.env;
if (!base || !username || !password) throw new Error('请配置测试写作台地址和站主账号。');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
try {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } });
  await page.goto(new URL('/admin/articles/new', base).href);
  await page.getByLabel('站主账号').fill(username);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录写作台' }).click();
  const entry = page.getByRole('button', { name: '预览整篇', exact: true });
  await entry.waitFor();
  assert.ok(await page.getByRole('button', { name: '正文预览', exact: true }).isVisible());
  const path = page.url(), writes = [], activity = [];
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) writes.push(pathname);
    if (/^\/api\/v1\/(analytics|articles|reader)(\/|$)/.test(pathname)) activity.push(pathname);
  });
  await page.locator('#sc-title').fill('写作台中的一封草稿');
  await page.locator('#sc-summary').fill('一段尚未保存的摘要。');
  await page.getByRole('button', { name: 'Markdown 源码', exact: true }).click();
  const markdown = '## 信中的标题\n\n一段**加粗正文**。';
  await page.locator('#sc-bodyMarkdown').fill(markdown);
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await entry.click();
    const dialog = page.locator('dialog.sc-article-preview[open]');
    await dialog.waitFor();
    await dialog.getByRole('heading', { name: '写作台中的一封草稿', level: 1 }).waitFor();
    await dialog.getByText('一段尚未保存的摘要。', { exact: true }).waitFor();
    await dialog.getByRole('heading', { name: '信中的标题', level: 2 }).waitFor();
    assert.equal(await dialog.locator('strong').filter({ hasText: '加粗正文' }).count(), 1);
    assert.equal(await dialog.locator('.cat-readership').count(), 0);
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), '预览不应横向溢出');
    assert.equal(page.url(), path);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#sc-bodyMarkdown').inputValue(), markdown);
    assert.equal(await page.locator('#sc-title').inputValue(), '写作台中的一封草稿');
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(activity, []);
  console.log('未保存草稿在桌面和手机预览一致，未发起写请求、访客详情请求或阅读统计。');
} finally {
  await browser.close();
}
