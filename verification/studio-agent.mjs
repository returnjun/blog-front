import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// 使用真正的模型、隔离数据库和浏览器。此脚本会在测试站发布一篇带唯一标记的文章。
const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  STUDIO_EDITOR_ISOLATED, STUDIO_AGENT_MODEL, STUDIO_AGENT_RESUME, QA_OUT } = process.env;
if (base !== 'http://127.0.0.1:15173' || STUDIO_EDITOR_ISOLATED !== 'yes' ||
    username !== 'editor-qa' || !password) throw new Error('仅允许独立验收环境');
if (STUDIO_AGENT_RESUME) assert.match(STUDIO_AGENT_RESUME, /^[1-9]\d*$/);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
const ctx = await browser.newContext({ baseURL: base, locale: 'zh-CN', viewport: { width: 1440, height: 900 } });
const guest = await browser.newContext({ baseURL: base });
const page = await ctx.newPage();
page.setDefaultTimeout(20000);
const errors = [], writes = [];
page.on('pageerror', e => errors.push(e.message));
page.on('request', req => {
  const path = new URL(req.url()).pathname;
  if (path.startsWith('/api/v1/admin/') && req.method() !== 'GET') writes.push(path);
});
const api = '/api/v1/admin';
const input = page.getByRole('textbox', { name: '消息', exact: true });
const send = page.getByRole('button', { name: '发送消息', exact: true });
const answers = page.locator('.ai-assistant .ai-content');
let conversation = Number(STUDIO_AGENT_RESUME) || null;
const thread = () => '/ai/conversations/' + conversation;
async function data(r, expected = 200) {
  const json = await r.json();
  assert.equal(r.status(), expected, r.url() + ' ' + json.info);
  assert.equal(json.code, '0000', json.info);
  return json.data;
}
const get = async path => data(await ctx.request.get(api + path));
async function snapshot(stage) {
  await input.waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.locator('.ai-modes,.ai-starters,.ae-dialog[open]').count(), 0);
  assert.equal(await page.getByLabel('文章类型', { exact: true }).count(), 0);
  const old = /^(对话|发布|发布文章|存为草稿|查找旧文|想个选题|整理提纲|改文章|联网查资料|联网|核对改稿|确认保存)$/;
  assert.deepEqual(await page.getByRole('button', { name: old }).allTextContents(), []);
  assert(await send.isVisible());
  if (QA_OUT) await page.screenshot({ path: join(QA_OUT, 'agent-' + stage + '.png'), animations: 'disabled' });
}
async function completed(task) {
  const end = Date.now() + 9 * 60_000;
  while (['QUEUED', 'RUNNING'].includes(task.state) && Date.now() < end) {
    await sleep(1800);
    task = await get(thread() + '/tasks/' + task.requestId);
  }
  assert.equal(task.state, 'DONE', task.error || '后台任务未完成');
  return task;
}
async function turn(prompt, index) {
  const path = api + (conversation ? thread() : '/ai') + '/tasks';
  await input.fill(prompt);
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === path,
      { timeout: 45000 }),
    index % 2 ? send.click() : input.press('Enter')
  ]);
  const task = await data(response, 202);
  if (!conversation) conversation = task.conversationId;
  console.log('第', index + 1, '轮，HTTP 202，会话', conversation, '模型', task.model);
  assert.equal(task.conversationId, conversation);
  const payload = response.request().postDataJSON();
  assert.equal(payload.action, 'AUTO');
  assert.equal(payload.articleType, undefined);
  assert.equal(payload.content, prompt);
  if (STUDIO_AGENT_MODEL) assert.equal(task.model, STUDIO_AGENT_MODEL);
  const done = await completed(task);
  const detail = await get(thread());
  assert.equal(detail.messages.length, (index + 1) * 2);
  const [question, reply] = detail.messages.slice(-2);
  assert.equal(question.content, prompt);
  assert.equal(question.id, done.userMessageId);
  assert.equal(reply.id, done.assistantMessageId);
  assert.equal(reply.requestId, task.requestId);
  assert.equal(reply.role, 'assistant');
  assert(reply.content.trim());
  assert(!detail.reviews.some(r => r.state === 'PENDING'), '不应转成必须另行确认的改稿');
  console.log('完成', reply.content.slice(0, 140));
  await answers.nth(index).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('conversation'), String(conversation));
  assert.equal(await input.inputValue(), '');
  assert.deepEqual(writes.splice(0), [path], '浏览器仅应提交聊天消息');
}

try {
  const login = await ctx.request.post(api + '/session', {
    headers: { 'X-Blog-Request': '1' }, data: { username, password }
  });
  assert.equal((await data(login)).username, username);
  // 只允许恢复本脚本创建的会话。已被后台接收的轮次绝不重发。
  let previous = [];
  if (conversation) {
    await completed((await get(thread())).latestTask);
    previous = (await get(thread())).messages;
    assert(previous.length && previous.length % 2 === 0 && previous.length <= 8);
  }
  const code = conversation ? previous[0].content.match(/慢信([a-f0-9]{10})》/)?.[1]
    : randomUUID().replaceAll('-', '').slice(0, 10);
  assert(code, '仅能恢复本脚本创建的对话');
  const first = '十二月慢信' + code, renamed = '冬日来信' + code;
  const body = '早晨经过邮局，红邮筒上落了一片雪。';
  const prompts = [
    '请直接新建并保存一篇私密草稿，标题为《' + first + '》，正文原样写入这句话：' + body,
    '把刚才那篇草稿直接公开发布',
    '把刚才发布的文章标题改成《' + renamed + '》，其他不动',
    '不要修改也不要发布，只给我起名建议'
  ];
  const start = previous.length / 2;
  assert.deepEqual(previous.filter(m => m.role === 'user').map(m => m.content), prompts.slice(0, start));
  const search = () => get('/articles?q=' + code);
  let article;
  async function verify(index) {
    const result = await search();
    assert.equal(result.total, 1, '同一标记只应对应一篇文章');
    const current = await get('/articles/' + result.items[0].id);
    assert.equal(current.title, index < 2 ? first : renamed);
    assert.equal(current.bodyMarkdown.trim(), body);
    assert.equal(current.status, index ? 'PUBLISHED' : 'DRAFT');
    assert.equal(current.visibility, index ? 'PUBLIC' : 'PRIVATE');
    if (article) {
      assert.equal(current.id, article.id);
      assert.equal(current.slug, article.slug);
      if (index === 1) assert(current.version > article.version);
      if (index === 2) assert.deepEqual(current, { ...article, title: renamed, version: article.version + 1, updatedAt: current.updatedAt });
      if (index === 3) assert.deepEqual(current, article, '仅提供建议不能修改文章');
    }
    const response = await guest.request.get('/api/v1/articles/' + current.slug);
    if (index === 0) assert.equal(response.status(), 404);
    else {
      const visible = await data(response);
      for (const key of ['id', 'slug', 'title', 'bodyMarkdown']) assert.equal(visible[key], current[key]);
    }
    article = current;
    console.log('文章', article.id, article.slug, '版本', article.version, article.status, article.visibility, '访客', response.status());
  }
  if (start) await verify(start - 1);
  else assert.equal((await search()).total, 0);
  await page.goto('/admin/ai' + (conversation ? '?conversation=' + conversation : ''));
  await input.waitFor();
  if (!start) await snapshot('empty');
  if (STUDIO_AGENT_MODEL && start < prompts.length) {
    await page.getByRole('button', { name: /^选择模型/ }).click();
    await page.getByRole('searchbox', { name: '搜索模型' }).fill(STUDIO_AGENT_MODEL);
    await page.getByRole('option', { name: STUDIO_AGENT_MODEL, exact: true }).click();
  }
  for (let i = start; i < prompts.length; i++) {
    await turn(prompts[i], i);
    await verify(i);
    await snapshot(['draft', 'published', 'renamed', 'advice'][i]);
    if (i === 0) {
      await page.reload();
      await answers.first().waitFor();
      assert.equal(await answers.count(), 1);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await answers.nth(3).waitFor();
  assert.equal(await answers.count(), 4);
  assert.deepEqual(await page.locator('.ai-user .ai-content').allTextContents(), prompts);
  await snapshot('mobile');
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log('跨轮保存、发布、改名和只读建议通过，会话', conversation, '文章', article.id);
} catch (error) {
  if (QA_OUT) await page.screenshot({ path: join(QA_OUT, 'agent-failed.png'), animations: 'disabled' }).catch(() => {});
  throw error;
} finally { await browser.close(); }
