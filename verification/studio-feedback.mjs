import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, QA_OUT, STUDIO_EDITOR_ISOLATED } = process.env;
if (base !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password || STUDIO_EDITOR_ISOLATED !== 'yes') {
  throw Error('仅允许在独立验收环境创建测试作品和文章');
}
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
try {
  const desktop = { width: 1440, height: 900 };
  const ctx = await browser.newContext({ baseURL: base, viewport: desktop, locale: 'zh-CN' });
  const guest = await browser.newContext({ baseURL: base });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const errors = [], writes = [];
  const prefix = '/api/v1/admin';
  const path = r => new URL(r.url()).pathname;
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { errors.push('意外的原生对话框 ' + d.type()); return d.dismiss(); });
  page.on('request', r => {
    if (path(r).startsWith(prefix + '/') && r.method() !== 'GET') writes.push(r.method() + ' ' + path(r).slice(prefix.length));
  });
  const capture = async name => {
    if (QA_OUT) await page.screenshot({ path: join(QA_OUT, 'feedback-' + name + '.png'), animations: 'disabled' });
  };
  const read = async r => {
    const body = await r.json();
    assert.equal(r.status(), 200, body.info);
    assert.equal(body.code, '0000', body.info);
    return body.data;
  };
  const admin = async (url, data) => read(await ctx.request.fetch(prefix + url, {
    method: data ? 'POST' : 'GET', headers: { 'X-Blog-Request': '1' }, data
  }));
  const sent = (method, url) => page.waitForResponse(r => r.request().method() === method && path(r) === prefix + url);
  const button = name => page.getByRole('button', { name, exact: true });
  const dialog = page.locator('dialog.sf-dialog[open]');
  const toast = page.locator('.sf-toast:visible').last();
  const checkFit = async locator => {
    const box = await locator.boundingBox();
    const { width, height } = page.viewportSize();
    assert(box && box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1);
    assert(await locator.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  };
  assert.equal((await admin('/session', { username, password })).username, username);

  await page.goto('/admin/projects/new');
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  await page.locator('#sc-name').fill('冬日邮路');
  await page.locator('#sc-slug').fill('snow-post-' + randomUUID().slice(0, 8));
  await page.locator('#sc-bodyMarkdown').fill('沿着冬日的邮路，把散落在不同城市的照片串成一张地图。');
  await page.locator('#sc-techStack').fill('Java\nJavaScript');
  const created = sent('POST', '/projects');
  await button('保存草稿').click();
  const project = await read(await created);
  const projectPath = '/projects/' + project.id;
  assert.equal((await admin(projectPath)).name, '冬日邮路');
  await page.waitForURL('**/admin' + projectPath);
  await page.reload();
  const summary = '选一枚邮戳，沿着地图重温那一天的风景。';
  await page.locator('#sc-summary').fill(summary);
  const saved = sent('PUT', projectPath);
  await button('保存修改').dblclick();
  const updated = await read(await saved);
  await toast.waitFor();
  await capture('saved');
  await checkFit(toast);
  const message = await toast.innerText();
  assert.match(message, /保存|更新/);
  assert((await toast.locator('.sf-detail').innerText()).includes('版本 ' + updated.version));
  const bounds = await toast.boundingBox();
  assert(Math.abs(bounds.x + bounds.width / 2 - desktop.width / 2) < 2);
  assert(bounds.y > desktop.height / 4 && bounds.y < desktop.height / 2);
  await button('关闭提醒').click();
  await toast.waitFor({ state: 'hidden' });
  await button('保存修改').click();
  await page.locator('.sf-toast[data-tone="info"]').filter({hasText:'没有新的修改'}).waitFor();
  await toast.waitFor({ state: 'hidden', timeout: 6000 });
  assert.equal(updated.version, project.version + 1);
  assert.equal((await admin(projectPath)).summary, summary);
  assert.deepEqual(writes, ['POST /projects', 'PUT ' + projectPath]);
  console.log('作品', project.id, '双击保存仅 PUT 一次，HTTP 200，版本', updated.version, message);

  await button('移入回收站').click();
  await dialog.waitFor();
  await checkFit(dialog);
  await capture('trash');
  await dialog.locator('.sf-cancel').click();
  await dialog.waitFor({ state: 'hidden' });
  const kept = await admin(projectPath);
  assert.equal(kept.version, updated.version);
  assert(!kept.deletedAt);
  assert.equal(writes.length, 2);

  const draft = await admin('/articles', { title: '雪落在邮筒旁', articleType: 'DIARY', visibility: 'PUBLIC',
    summary: '大雪过后，沿着邮路走了一圈。', bodyMarkdown: '沿着新雪上的脚印，一路走到街角。红色的邮筒戴上了一顶白帽子。' });
  const articlePath = '/articles/' + draft.id;
  const article = await admin(articlePath + '/publish', { version: draft.version });
  await page.goto('/admin' + articlePath);
  const fileName = '雪后的春日部.webp';
  const image = await ctx.request.get('/assets/kasukabe-snow.webp');
  assert.equal(image.status(), 200);
  const uploaded = sent('POST', '/media');
  await page.locator('.sc-properties input[type=file]').setInputFiles({
    name: fileName, mimeType: 'image/webp', buffer: await image.body()
  });
  const media = await read(await uploaded);
  assert.equal(media.visibility, 'PRIVATE');
  const guestStatus = async () => (await guest.request.get('/media/' + media.id)).status();
  const guestArticle = async () => read(await guest.request.get('/api/v1/articles/' + article.slug));
  assert.equal(await guestStatus(), 404);
  await page.waitForFunction(id => document.querySelector('#sc-coverMediaId').value === String(id), media.id);
  await button('保存修改').click();
  await dialog.waitFor();
  assert((await dialog.innerText()).includes(fileName));
  await checkFit(dialog);
  await capture('media');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  const untouched = await admin(articlePath);
  assert.equal(untouched.version, article.version);
  assert(!untouched.coverMediaId);
  assert(!(await guestArticle()).coverMediaId);
  assert.equal(await guestStatus(), 404);
  assert.equal(await page.locator('#sc-coverMediaId').inputValue(), String(media.id));
  assert.deepEqual(writes, ['POST /projects', 'PUT ' + projectPath, 'POST /media']);
  console.log('文章', draft.id, '取消公开媒体', media.id, '未写入文章，访客 404，本地封面保留');

  await page.setViewportSize({ width: 390, height: 844 });
  await button('保存修改').click();
  await dialog.waitFor();
  await checkFit(dialog);
  await checkFit(dialog.locator('.sf-confirm'));
  await checkFit(dialog.locator('.sf-cancel'));
  await capture('media-mobile');
  const saving = sent('PUT', articlePath);
  await dialog.locator('.sf-confirm').dblclick();
  const response = await saving;
  const result = await read(response);
  await dialog.waitFor({ state: 'hidden' });
  await toast.waitFor();
  await capture('saved-mobile');
  await checkFit(toast);
  await page.locator('.sf-toast[data-tone="success"]').waitFor({ state:'hidden', timeout:6000 });
  assert.equal(result.version, article.version + 1);
  assert.deepEqual(response.request().postDataJSON().publicMedia, [media.id]);
  assert.equal((await admin(articlePath)).coverMediaId, media.id);
  assert.equal(await guestStatus(), 200);
  assert.equal((await guestArticle()).coverMediaId, media.id);
  assert.deepEqual(writes, ['POST /projects', 'PUT ' + projectPath, 'POST /media', 'PUT ' + articlePath]);
  assert.deepEqual(errors, []);
  console.log('文章', draft.id, '确认公开媒体', media.id, '仅 PUT 一次，HTTP 200，访客读取文章和图片均为 200');
} finally { await browser.close(); }
