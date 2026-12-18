import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// 默认只读。仅明确选择隔离站点时，另建一篇私密草稿验收自动保存。
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password } = process.env;
if (!base || !username || !password) throw new Error('请配置测试写作台地址和站主账号。');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
try {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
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
  const validTitle = '📮'.repeat(200);
  const validSummary = '📮'.repeat(500);
  for (const [field, text] of [['#sc-title', validTitle], ['#sc-summary', validSummary]]) {
    const area = page.locator(field);
    await area.focus();
    await page.keyboard.insertText(text);
    assert.equal(await area.inputValue(), text);
    assert.equal(await area.evaluate(el => el.checkValidity()), true);
    await page.keyboard.insertText('尾');
    assert.equal(await area.inputValue(), text + '尾');
    assert.equal(await area.evaluate(el => el.checkValidity()), false);
    await area.fill('');
    assert.equal(await area.evaluate(el => el.checkValidity()), true);
  }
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
  if (process.env.STUDIO_EDITOR_ISOLATED === 'yes') {
    assert.equal(new URL(base).origin, 'http://127.0.0.1:15173');
    assert.equal(username, 'editor-qa');
    const url = new URL('/api/v1/admin/articles', base);
    const initial = { title: '长度验收留存稿', summary: '待补充', articleType: 'TECH',
      bodyMarkdown: '原标题超限时，正文也应保持不变。', visibility: 'PRIVATE' };
    const created = await page.request.post(url.href, { headers: { 'X-Blog-Request': '1' }, data: initial });
    assert.equal(created.status(), 200);
    const article = (await created.json()).data;
    const path = url.pathname + '/' + article.id;
    const editor = await context.newPage();
    const submissions = [];
    editor.on('request', r => {
      if (new URL(r.url()).pathname.startsWith(path) && !['GET','HEAD'].includes(r.method())) submissions.push(r.url());
    });
    await editor.goto(new URL('/admin/articles/' + article.id, base).href);
    const title = editor.locator('#sc-title'), summary = editor.locator('#sc-summary');
    const save = editor.getByRole('button', { name: '保存修改', exact: true });
    await title.fill(validTitle + '尾');
    await summary.fill(validSummary + '尾');
    await save.click();
    assert.equal(await title.inputValue(), validTitle + '尾');
    await title.fill(validTitle);
    await save.click();
    // 已保存草稿的自动保存延迟是 1100 ms，超限时需要跨过该窗口确认没有写入。
    await new Promise(resolve => setTimeout(resolve, 1800));
    assert.equal(await summary.inputValue(), validSummary + '尾');
    assert.deepEqual(submissions, []);
    const saved = async () => (await (await editor.request.get(new URL(path, base).href)).json()).data;
    const old = await saved();
    assert.equal(old.version, article.version);
    for (const [key, value] of Object.entries(initial)) assert.equal(old[key], value);
    if (process.env.QA_OUT) await editor.screenshot({ path: process.env.QA_OUT + '/studio-article-length.png' });
    const persisted = editor.waitForResponse(r => new URL(r.url()).pathname === path + '/autosave' && r.request().method() === 'PUT');
    await summary.fill(validSummary);
    assert.equal((await persisted).status(), 200);
    const edited = await saved();
    assert.equal(edited.version, article.version + 1);
    assert.equal(edited.title, validTitle);
    assert.equal(edited.summary, validSummary);
    assert.equal(edited.bodyMarkdown, initial.bodyMarkdown);
    assert.equal(edited.visibility, 'PRIVATE');
    assert.equal(edited.status, 'DRAFT');
    assert.equal(submissions.length, 1);
    console.log('标题与摘要超限保留全文，阻止手动和自动写入；合法长度恢复自动保存 200。草稿', article.id, '版本', old.version, edited.version);
  }
} finally {
  await browser.close();
}
