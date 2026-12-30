import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// 本用例真实创建、发布文章，再从写作台删除本次建立的专栏。仅允许在隔离站点运行。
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
const studio = await browser.newContext(options);
const writer = await studio.newPage();
const reader = await browser.newPage(options);
const errors = [];
for (const page of [writer, reader]) {
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => errors.push(e.message));
}
const button = name => writer.getByRole('button', { name, exact: true });
const input = writer.locator('.sf-dialog input');
const rows = writer.locator('.ss-row');
const ids = () => rows.evaluateAll(nodes => nodes.map(node => Number(node.dataset.id)));
const weather = text => writer.locator('.season-choice').filter({ hasText: text }).click();
const choice = writer.locator('#ss-series');
const api = '/api/v1';
const headers = { 'X-Blog-Request': '1' };
const run = randomUUID().slice(0, 8);
const evidence = {};
async function capture(page, name) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), page.url());
  if (QA_OUT) await page.screenshot({ path: join(QA_OUT, name + '.png'), animations: 'disabled' });
}
async function ok(response, key) {
  assert.equal(response.status(), 200, response.url());
  const body = await response.json();
  assert.equal(body.code, '0000', body.info);
  if (key) evidence[key] = { url: response.url(), status: response.status(), ...body };
  return body.data;
}
async function submit(name, method, suffix, key) {
  const [res] = await Promise.all([
    writer.waitForResponse(r => r.request().method() === method && new URL(r.url()).pathname === api + suffix),
    button(name).click()
  ]);
  return ok(res, key);
}
const post = async (path, data) => ok(await writer.request.post(api + '/admin' + path, { data, headers }));
const get = async (path, key) => ok(await reader.request.get(api + path), key);
async function publish(seriesId, title, bodyMarkdown) {
  const article = await post('/articles', {
    title, articleType: 'TECH', visibility: 'PUBLIC', slug: 'apply-' + randomUUID(), seriesId, bodyMarkdown
  });
  return post('/articles/' + article.id + '/publish', { version: article.version });
}
try {
  await post('/session', { username, password });
  await writer.goto('/admin/series');
  await button('新建专栏').click();
  await input.fill('求职记录 ' + run);
  const { id } = await submit('创建并选中', 'POST', '/admin/series', 'create');
  const path = '/admin/series/' + id;
  const url = '/admin/series?id=' + id;
  await writer.waitForURL('**' + url);
  await writer.locator('.ss-hint.ss-empty').waitFor();
  const posts = [];
  for (const [title, body] of [
    ['从岗位描述读出面试重点', '先从岗位要求中挑出能用项目经历解释的部分，逐条准备。'],
    ['给简历上的每个数字找依据', '记录测试环境、对照条件和多次运行的结果。'],
    ['模拟面试时，如何讲清一个项目？', '按背景、选择和验证的顺序，讲清楚一次技术决策。'],
    ['面试结束后，趁记忆还清晰写下复盘', '我把没能答好的问题留在笔记里，下次先从这里练起。']
  ]) posts.push(await publish(id, title, body));
  const before = (await get('/articles')).items.map(row => row.id);
  await writer.reload();
  await rows.last().waitFor();
  const [a, b, c, d] = posts.map(post => post.id);
  assert.deepEqual(await ids(), [d, c, b, a]);
  // 另一个标签页正在写作，专栏名称和归属应同步，未保存的字段应原样保留。
  const editor = await studio.newPage();
  editor.setDefaultTimeout(10000);
  editor.on('pageerror', e => errors.push(e.message));
  await editor.goto('/admin/articles/' + a);
  await editor.locator('#sc-title').fill('未保存的本地标题');
  assert.equal(await editor.locator('#sc-seriesId').inputValue(), String(id));
  await writer.bringToFront();
  await button('修改名称').click();
  const name = '实习面试手记';
  await input.fill(name);
  const renamed = await submit('保存名称', 'PUT', path, 'rename');
  assert.equal(renamed.name, name);
  await editor.locator('#sc-seriesId option:checked').filter({ hasText: name }).waitFor({ state: 'attached' });
  assert.equal(await editor.locator('#sc-title').inputValue(), '未保存的本地标题');
  await choice.locator('option:checked').filter({ hasText: name }).waitFor({ state: 'attached' });
  await rows.first().locator('.ss-down').click();
  assert.deepEqual(await ids(), [c, d, b, a]);
  assert(await button('删除专栏').isDisabled());
  await button('还原顺序').click();
  assert.deepEqual(await ids(), [d, c, b, a]);
  await rows.last().getByText('移至', { exact: true }).click();
  await input.fill('5');
  assert(await button('移动').isDisabled());
  await input.fill('1');
  await button('移动').click();
  await rows.last().locator('.ss-up').click();
  await rows.nth(2).locator('.ss-up').click();
  await rows.last().locator('.ss-up').click();
  const expected = [a, b, c, d];
  assert.deepEqual(await ids(), expected);
  await capture(writer, 'management-dirty');
  const saved = await submit('保存顺序', 'PUT', path + '/order', 'reorder');
  assert.deepEqual(saved.articles.map(item => item.id), expected);
  await writer.reload();
  await rows.last().waitFor();
  assert.deepEqual(await ids(), expected);
  assert(await button('保存顺序').isDisabled());
  await capture(writer, 'management-sun');
  await weather('雪天');
  await capture(writer, 'management-snow');
  await writer.setViewportSize(mobile);
  await capture(writer, 'management-mobile');
  await writer.setViewportSize(desktop);
  const list = await get('/articles?seriesId=' + id, 'published');
  assert.deepEqual(list.items.map(item => item.id), expected);
  assert(list.items.every(item => item.seriesName === name));
  assert.deepEqual((await get('/articles')).items.map(item => item.id), before);
  await reader.goto('/articles?seriesId=' + id);
  await reader.getByText('共 4 篇文章', { exact: true }).waitFor();
  assert.deepEqual(await reader.locator('.cat-title-link').allInnerTexts(), posts.map(item => item.title));
  await capture(reader, 'management-public');
  await writer.goto('/admin/articles/' + a);
  const selector = writer.locator('#sc-seriesId');
  await selector.waitFor();
  assert.equal(await selector.inputValue(), String(id));
  const manage = writer.getByRole('link', { name: '在新标签页管理专栏' });
  assert.equal(await manage.getAttribute('href'), url);
  for (const [label, theme] of [['雪天', 'snow'], ['晴天', 'sun']]) {
    await weather(label);
    await writer.locator('html[data-season="' + theme + '"]').waitFor();
    assert(await button('新建专栏').evaluate(el => el.classList.contains('st-btn') && parseFloat(getComputedStyle(el).borderRadius) > 0));
    const [caption, create, link] = await Promise.all([writer.locator('.sc-series-head .st-status'), button('新建专栏'), manage].map(el => el.boundingBox()));
    assert(caption.x + caption.width < create.x && create.x + create.width < link.x);
    await capture(writer, 'editor-' + theme);
    if (theme === 'snow') {
      await writer.setViewportSize(mobile);
      await selector.scrollIntoViewIfNeeded();
      await capture(writer, 'editor-snow-mobile');
      await writer.setViewportSize(desktop);
    }
  }
  await writer.goto(url);
  await rows.first().waitFor();
  await button('删除专栏').click();
  assert.match(await writer.locator('.sf-message').innerText(), /4 篇文章都会保留/);
  await capture(writer, 'management-confirm');
  await button('取消').click();
  assert.equal((await get('/articles?seriesId=' + id)).total, 4);
  await button('删除专栏').click();
  assert.equal(await submit('确认删除', 'DELETE', path, 'remove'), null);
  await writer.getByText('4 篇文章已保留', { exact: true }).waitFor();
  assert.equal((await writer.request.get(api + path)).status(), 404);
  await editor.locator('.sc-series-hint').filter({ hasText: '已删除' }).waitFor();
  assert.equal(await editor.locator('#sc-seriesId').inputValue(), '');
  assert.equal(await editor.locator('#sc-title').inputValue(), '未保存的本地标题');
  await capture(editor, 'editor-after-delete');
  assert(!(await get('/series')).some(item => item.id === id));
  for (const item of posts) {
    const retained = await get('/articles/' + item.slug, 'retained-' + item.id);
    for (const key of ['title', 'slug', 'publishedAt', 'articleType', 'bodyMarkdown']) assert.equal(retained[key], item[key], key);
    assert.equal(retained.seriesId, null);
    assert.equal(retained.seriesName, null);
  }
  await reader.goto('/articles');
  await reader.locator('.cat-title-link[href="/articles/' + posts[0].slug + '"]').click();
  await reader.locator('.reading-letter').waitFor();
  assert.equal(await reader.locator('.reading-letter .cat-series, .reading-series').count(), 0);
  await capture(reader, 'management-retained');
  await writer.goto('/admin/articles/' + a);
  assert.equal(await selector.inputValue(), '');
  assert.deepEqual(errors, []);
  if (QA_OUT) await writeFile(join(QA_OUT, 'management-api.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ id, name, order: expected, retained: posts.length, errors }));
} catch (error) {
  await capture(writer, 'management-error');
  await capture(reader, 'reader-error');
  console.error(errors);
  throw error;
} finally {
  await browser.close();
}
