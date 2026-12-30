import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// 会实际创建专栏和公开文章。只在项目的隔离验收站中运行。
const { BLOG_PREVIEW_URL: baseURL, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  STUDIO_EDITOR_ISOLATED, PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, QA_OUT } = process.env;
if (baseURL !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password || STUDIO_EDITOR_ISOLATED !== 'yes') {
  throw Error('请使用隔离写作台和测试账号。');
}

const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const desktop = { width: 1440, height: 1000 };
const mobile = { width: 390, height: 844 };
const options = { baseURL, locale: 'zh-CN', viewport: desktop };
const writer = await browser.newPage(options);
const reader = await browser.newPage(options);
const errors = [];
for (const page of [writer, reader]) {
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
}
const capture = async (page, name) => {
  if (QA_OUT) await page.screenshot({ path: join(QA_OUT, name + '.png'), animations: 'disabled' });
};
async function read(response) {
  assert.equal(response.status(), 200, response.url());
  const { code, data } = await response.json();
  assert.equal(code, '0000');
  return data;
}
const button = name => writer.getByRole('button', { name, exact: true });
const series = writer.locator('#sc-seriesId');
const run = randomUUID().slice(0, 8);
const seriesName = '实习面试';
async function write(slug, title, type, body) {
  await writer.goto('/admin/articles/new');
  assert.equal(await series.inputValue(), '');
  await writer.locator('#sc-title').fill(title);
  await writer.locator('#sc-slug').fill(slug + '-' + run);
  await writer.locator('#sc-articleType').selectOption(type);
  await writer.locator('#sc-visibility').selectOption('PUBLIC');
  await button('Markdown 源码').click();
  await writer.locator('#sc-bodyMarkdown').fill(body);
  await button('写作').click();
}
async function submit(label, suffix, method = 'POST') {
  const [response] = await Promise.all([
    writer.waitForResponse(r => new URL(r.url()).pathname.endsWith(suffix) && r.request().method() === method),
    button(label).click()
  ]);
  return read(response);
}
async function fits(page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), page.url());
}
try {
  await read(await writer.request.post('/api/v1/admin/session', {
    headers: { 'X-Blog-Request': '1' }, data: { username, password }
  }));
  const mine = await read(await writer.request.get('/api/v1/admin/series'));
  assert(!mine.some(item => item.name === seriesName), '请使用没有同名专栏的隔离测试库');
  await write('resume', '实习简历里，项目经历怎么写？', 'TECH',
    '我在简历上删掉了几行技术栈，留出了说明项目决策的空间。\n\n## 选一个具体的问题\n\n先写清项目遇到了什么问题，再解释你为什么选了这个方案，最后给出验证结果。');
  await writer.locator('#sc-summary').fill('从一段项目经历出发，讲清自己做了什么、为什么这样做，以及如何验证结果。');
  await button('新建专栏').click();
  const confirm = button('创建并选中');
  assert(await confirm.isDisabled());
  const name = writer.locator('.sf-dialog input');
  await name.fill('长'.repeat(61));
  assert(await confirm.isDisabled());
  await name.fill(seriesName);
  await capture(writer, 'series-create');
  const created = await submit('创建并选中', '/admin/series');
  const id = String(created.id);
  await writer.locator('#sc-seriesId option:checked').filter({ hasText: seriesName }).waitFor({ state: 'attached' });
  assert.equal(await series.inputValue(), id);
  const type = writer.locator('#sc-articleType');
  await type.selectOption('PAGE');
  assert(await series.isHidden());
  await type.selectOption('TECH');
  assert.equal(await series.inputValue(), id);
  await capture(writer, 'series-editor');
  const draft = await submit('保存草稿', '/admin/articles');
  assert.equal(draft.seriesId, created.id);
  await writer.waitForURL('**/admin/articles/' + draft.id);
  assert(!(await read(await reader.request.get('/api/v1/series'))).some(row => row.id === created.id));
  await writer.reload();
  assert.equal(await series.inputValue(), id);
  // 等待写作台实际的 1.1 秒自动保存和服务器响应，续写后再发布。
  for (const value of ['', id]) {
    const [response] = await Promise.all([
      writer.waitForResponse(r => new URL(r.url()).pathname.endsWith('/' + draft.id + '/autosave')),
      series.selectOption(value)
    ]);
    assert.equal((await read(response)).seriesId, value ? created.id : null);
  }
  const first = await submit('发布', '/publish');
  assert.equal(first.seriesName, seriesName);

  await write('interview', '第一次面试后，我记下了三个问题', 'DIARY',
    '走出面试间，我把刚才没讲清楚的三个问题记在了地铁票背面。');
  await series.selectOption(id);
  await writer.setViewportSize(mobile);
  await series.scrollIntoViewIfNeeded();
  await fits(writer);
  await capture(writer, 'series-editor-mobile');
  const second = await submit('发布', '/publish');
  assert.equal(second.seriesId, created.id);
  await writer.setViewportSize(desktop);
  await write('weekend', '周末在河边散步', 'LIFE', '傍晚去河边，碰见了两只白鹭。');
  const ordinary = await submit('发布', '/publish');
  assert.equal(ordinary.seriesId, null);

  await reader.goto('/');
  await reader.locator('.letter-series').filter({ hasText: seriesName }).first().waitFor();
  await reader.goto('/articles');
  const choice = reader.locator('.cat-series-choices a').filter({ hasText: seriesName });
  await choice.waitFor();
  assert.match(await choice.innerText(), /2 篇/);
  await reader.getByText(ordinary.title, { exact: true }).waitFor();
  await choice.click();
  await reader.waitForURL('**/articles?seriesId=' + id);
  await reader.getByText('共 2 篇文章', { exact: true }).waitFor();
  assert.equal(await reader.locator('.cat-card').count(), 2);
  assert.equal(await reader.getByText(ordinary.title).count(), 0);
  await capture(reader, 'series-list');
  await reader.locator('.cat-choices').getByRole('link', { name: '日记', exact: true }).click();
  await reader.getByText('共 1 篇文章', { exact: true }).waitFor();
  assert.equal(await reader.locator('.cat-title-link').innerText(), second.title);
  await reader.locator('.cat-card .cat-series').click();
  await reader.getByText('共 2 篇文章', { exact: true }).waitFor();
  await reader.locator('.cat-title-link').filter({ hasText: first.title }).click();
  await reader.locator('.reading-series').getByText(second.title).waitFor();
  const membership = reader.locator('.reading-letter .cat-meta .cat-series');
  assert.equal(await membership.getAttribute('href'), '/articles?seriesId=' + id);
  await capture(reader, 'series-detail');
  await reader.setViewportSize(mobile);
  await membership.click();
  await reader.reload();
  await reader.getByText('共 2 篇文章', { exact: true }).waitFor();
  await fits(reader);
  await capture(reader, 'series-mobile');
  await reader.getByRole('link', { name: '清除筛选' }).click();
  await reader.locator('.cat-title-link').filter({ hasText: ordinary.title }).click();
  await reader.locator('.reading-letter').waitFor();
  assert.equal(await reader.locator('.reading-letter .cat-series, .reading-series').count(), 0);
  await writer.goto('/admin/articles/' + ordinary.id);
  await series.selectOption(id);
  assert.equal((await submit('保存修改', '/articles/' + ordinary.id, 'PUT')).seriesId, created.id);
  await series.selectOption('');
  assert.equal((await submit('保存修改', '/articles/' + ordinary.id, 'PUT')).seriesId, null);
  await writer.reload();
  assert.equal(await series.inputValue(), '');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ series: created, articles: [first, second, ordinary].map(
    ({ id, title, articleType, seriesId }) => ({ id, title, articleType, seriesId })) }));
} catch (error) {
  await capture(writer, 'series-writer-error');
  await capture(reader, 'series-reader-error');
  console.error(errors);
  throw error;
} finally {
  await browser.close();
}
