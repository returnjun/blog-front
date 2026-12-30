import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// 仅对隔离写作台发起真实模型请求。创建测试文章，管理操作全部通过 AUTO 会话提交。
const { BLOG_PREVIEW_URL: baseURL, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  STUDIO_EDITOR_ISOLATED, STUDIO_AGENT_MODEL, BROWSER_EXECUTABLE, PLAYWRIGHT_PATH, QA_OUT } = process.env;
if (baseURL !== 'http://127.0.0.1:15173' || STUDIO_EDITOR_ISOLATED !== 'yes' || username !== 'editor-qa' || !password)
  throw Error('仅允许隔离验收环境');
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const ctx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 940 }, locale: 'zh-CN' });
const page = await ctx.newPage();
page.setDefaultTimeout(18000);
const api = '/api/v1/admin';
const input = page.getByRole('textbox', { name: '消息', exact: true });
const answers = page.locator('.ai-assistant .ai-content');
const evidence = [], errors = [], writes = [];
let conversation;
const run = randomUUID().slice(0, 5);
const name = '实习随笔' + run;
const renamed = '实习面试' + run;
const thread = () => '/ai/conversations/' + conversation;
page.on('pageerror', e => errors.push(e.message));
page.on('request', req => {
  const path = new URL(req.url()).pathname;
  if (path.startsWith(api + '/') && req.method() !== 'GET') writes.push(path);
});
async function data(r, expected = 200) {
  const json = await r.json();
  assert.equal(r.status(), expected, json.info);
  assert.equal(json.code, '0000', json.info);
  return json.data;
}
const get = async path => data(await ctx.request.get(api + path));
const post = async (path, body) => data(await ctx.request.post(api + path, { headers: { 'X-Blog-Request': '1' }, data: body }));
async function capture(name) {
  await page.evaluate(() => document.fonts.ready);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (QA_OUT) await page.screenshot({ path: join(QA_OUT, 'ai-series-' + name + '.png'), animations: 'disabled' });
}
async function turn(prompt) {
  const path = api + (conversation ? thread() : '/ai') + '/tasks';
  await input.fill(prompt);
  const [response] = await Promise.all([page.waitForResponse(r =>
    r.request().method() === 'POST' && new URL(r.url()).pathname === path), input.press('Enter')]);
  assert.equal(response.request().postDataJSON().action, 'AUTO');
  let task = await data(response, 202);
  conversation ??= task.conversationId;
  assert.equal(task.conversationId, conversation);
  const end = Date.now() + 7 * 60_000;
  while (['QUEUED', 'RUNNING'].includes(task.state) && Date.now() < end) {
    await sleep(1100);
    task = await get(thread() + '/tasks/' + task.requestId);
  }
  assert.equal(task.state, 'DONE', task.error || '后台任务未完成');
  const { messages } = await get(thread());
  const reply = messages.at(-1);
  assert.equal(reply.role, 'assistant');
  assert.equal(reply.id, task.assistantMessageId);
  assert.equal(messages.at(-2).content, prompt);
  console.log(task.model, conversation, prompt, reply.content.slice(0, 150));
  evidence.push({ conversation, model: task.model, status: response.status(), state: task.state, prompt, reply: reply.content });
  if (QA_OUT) await writeFile(join(QA_OUT, 'ai-series.json'), JSON.stringify(evidence, null, 2));
  await answers.nth(evidence.length - 1).waitFor();
  assert.deepEqual(writes.splice(0), [path]);
  return reply.content;
}
try {
  await post('/session', { username, password });
  const articles = [];
  for (const title of ['面试前一天的准备', '如何介绍自己的项目', '面试结束后做复盘']) {
    const draft = await post('/articles', { slug: 'practice-' + randomUUID(), title, bodyMarkdown: '记录一次面试练习。', articleType: 'TECH', visibility: 'PUBLIC' });
    articles.push(await post('/articles/' + draft.id + '/publish', { version: draft.version }));
  }
  const [a, b, c] = articles.map(article => article.id);
  await page.goto('/admin/series');
  await page.locator('a[href^="/admin/ai?seriesId="]').click();
  const prompts = page.locator('.ai-series-prompts button');
  await prompts.first().waitFor();
  assert.equal(await prompts.count(), 9);
  await capture('entry');
  await page.locator('.season-choice').filter({ hasText: '雪天' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await capture('mobile');
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.locator('[data-tool="create_series"]').click();
  assert.match(await input.inputValue(), /新建专栏/);
  await input.fill('不可覆盖的本地消息');
  await prompts.first().click();
  assert.equal(await input.inputValue(), '不可覆盖的本地消息');
  await input.fill('');
  if (STUDIO_AGENT_MODEL) {
    await page.getByRole('button', { name: /^选择模型/ }).click();
    await page.getByRole('searchbox', { name: '搜索模型' }).fill(STUDIO_AGENT_MODEL);
    await page.getByRole('option', { name: STUDIO_AGENT_MODEL, exact: true }).click();
  }
  const existing = await get('/series');
  const list = await turn('列出我的所有专栏。');
  if (existing.length) assert(list.includes(existing[0].name));
  await turn('新建专栏「' + name + '」。');
  const created = (await get('/series')).find(s => s.name === name);
  assert(created);
  const detail = () => get('/series/' + created.id);
  const ids = async () => (await detail()).articles.map(row => row.id);
  await turn('把文章 #' + a + '、#' + b + '、#' + c + ' 加入刚才这个专栏。');
  assert.deepEqual(await ids(), [c, b, a]);
  await turn('把这个专栏改名为「' + renamed + '」。');
  assert.equal((await detail()).name, renamed);
  await turn('把专栏「' + renamed + '」按 #' + b + '、#' + a + '、#' + c + ' 的顺序排列。');
  assert.deepEqual(await ids(), [b, a, c]);
  await turn('把这个专栏里的文章 #' + a + ' 移到第 1 位。');
  assert.deepEqual(await ids(), [a, b, c]);
  const published = await data(await ctx.request.get('/api/v1/articles?seriesId=' + created.id));
  assert.deepEqual(published.items.map(row => row.id), [a, b, c]);
  const managed = await detail();
  await capture('ordered');
  await turn('把文章 #' + c + ' 从这个专栏移出，保留原文。');
  assert.deepEqual(await ids(), [a, b]);
  assert.equal((await get('/articles/' + c)).seriesId, null);
  await turn('请在「' + renamed + '」专栏里直接保存一篇新的私密技术草稿，标题《笔试准备' + run + '》，正文写“复习常用的数据结构。”');
  const added = (await detail()).articles.find(row => row.title === '笔试准备' + run);
  assert.equal(added?.status, 'DRAFT');
  assert.equal(added.visibility, 'PRIVATE');
  await page.reload();
  await answers.last().waitFor();
  const read = await turn('查看这个专栏的文章和顺序。');
  assert(read.includes(added.title) && read.includes(articles[0].title));
  await capture('detail');
  const preview = await turn('删除专栏「' + renamed + '」，保留所有文章。');
  assert(preview.includes('确认删除'));
  assert.equal((await ids()).length, 3);
  await capture('confirm');
  await turn('确认删除');
  const removedSeriesStatus = (await ctx.request.get(api + '/series/' + created.id)).status();
  assert.equal(removedSeriesStatus, 404);
  for (const article of articles) {
    const retained = await get('/articles/' + article.id);
    assert.equal(retained.seriesId, null);
    for (const field of ['title', 'slug', 'bodyMarkdown', 'publishedAt', 'status', 'visibility'])
      assert.equal(retained[field], article[field]);
  }
  const draft = await get('/articles/' + added.id);
  assert.equal(draft.seriesId, null);
  assert.equal(draft.status, 'DRAFT');
  assert.equal(draft.visibility, 'PRIVATE');
  if (QA_OUT) await writeFile(join(QA_OUT, 'ai-series-api.json'), JSON.stringify({
    created, managed, published, removedSeriesStatus,
    retained: await Promise.all([...articles, added].map(async item => {
      const { id, title, seriesId, status, visibility } = await get('/articles/' + item.id);
      return { id, title, seriesId, status, visibility };
    }))
  }, null, 2));
  await capture('deleted');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ conversation, seriesId: created.id, articles: [a, b, c, added.id], turns: evidence.length, errors }));
} catch (e) {
  await capture('error');
  throw e;
} finally { await browser.close(); }
