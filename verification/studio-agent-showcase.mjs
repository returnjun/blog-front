import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const { BLOG_PREVIEW_URL: baseURL, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  STUDIO_EDITOR_ISOLATED, BROWSER_EXECUTABLE, PLAYWRIGHT_PATH, QA_OUT } = process.env;
if (baseURL !== 'http://127.0.0.1:15173' || STUDIO_EDITOR_ISOLATED !== 'yes' || username !== 'editor-qa' || !password)
  throw Error('仅在独立测试站运行');
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const ctx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 950 }, locale: 'zh-CN' });
const page = await ctx.newPage();
const input = page.getByRole('textbox', { name: '消息', exact: true });
const api = '/api/v1/admin';
const get = async path => unwrap(await ctx.request.get(api + path));
const issued = [];
const slug = 'journal-' + randomUUID().slice(0, 8);
let conversation, count = 0;
async function unwrap(response, status = 200) {
  const json = await response.json();
  assert.equal(response.status(), status, json.info);
  assert.equal(json.code, '0000', json.info);
  return json.data;
}
async function turn(text, expected) {
  const path = conversation ? '/ai/conversations/' + conversation : '/ai';
  await input.fill(text);
  const [response] = await Promise.all([page.waitForResponse(r =>
    r.request().method() === 'POST' && new URL(r.url()).pathname === api + path + '/tasks'), input.press('Enter')]);
  assert.equal(response.request().postDataJSON().action, 'AUTO');
  let task = await unwrap(response, 202);
  conversation ??= task.conversationId;
  const thread = '/ai/conversations/' + conversation;
  const end = Date.now() + 120000;
  while (['QUEUED', 'RUNNING'].includes(task.state) && Date.now() < end) {
    await sleep(500);
    task = await get(thread + '/tasks/' + task.requestId);
  }
  assert.equal(task.state, 'DONE', task.error);
  const reply = (await get(thread)).messages.at(-1);
  assert.equal(reply.id, task.assistantMessageId);
  console.log(task.model, text, reply.content.slice(0, 90).replaceAll('\n', ' '));
  assert.match(reply.content, expected);
  await page.locator('.ai-assistant .ai-content').nth(count++).waitFor();
  assert.deepEqual(issued.splice(0), [api + path + '/tasks']);
  return reply.content;
}
async function capture(name) {
  if (QA_OUT) await page.screenshot({ path: join(QA_OUT, 'showcase-chat-' + name + '.png'), animations: 'disabled' });
}
try {
  await unwrap(await ctx.request.post(api + '/session', { headers: { 'X-Blog-Request': '1' }, data: { username, password } }));
  await page.goto('/admin/ai');
  page.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith(api + '/') && req.method() !== 'GET') issued.push(path);
  });
  for (const [section, label] of [['projects', '作品'], ['tools', '工具']]) {
    const name = label + '手记';
    await turn('新建' + label + '草稿，名称「' + name + '」，网址标识「' + slug + '」。', /尚未保存/);
    const reply = await turn('确认修改', /已保存/);
    const id = reply.match(/#(\d+)/)[1];
    const subject = label + ' #' + id;
    const read = () => get('/' + section + '/' + id);
    const draft = await read();
    assert.equal(draft.status, 'DRAFT');
    assert.equal(draft.slug, slug);
    await turn('把' + subject + ' 的名称改为「不保存」。', /确认修改/);
    await turn('取消', /已取消/);
    assert.deepEqual(await read(), draft);
    await turn('把' + subject + ' 的发布时间改为「2024-12-28 12:34:56」。', /2024-12-28 12:34:56/);
    assert.deepEqual(await read(), draft);
    await capture(section + '-preview');
    await turn('确认修改', /已保存/);
    assert.equal((await read()).draftPublishedAt, '2024-12-28T04:34:56Z');
    const field = section === 'tools' ? '工具入口' : '技术栈';
    const value = section === 'tools' ? '/articles' : 'Java、MySQL';
    await turn('把' + subject + ' 的' + field + '改为「' + value + '」。', /确认修改/);
    await turn('确认修改', /已保存/);
    await turn('发布' + subject + '。', /确认修改/);
    await turn('确认修改', /已发布/);
    const published = await read();
    assert.equal(published.publishedAt, '2024-12-28T04:34:56Z');
    if (section === 'tools') assert.equal(published.entryUrl, '/articles');
    else assert.deepEqual(published.techStack, ['Java', 'MySQL']);
    await turn('把' + subject + ' 的发布时间改为「2023-09-01 08:00:00」。', /确认修改/);
    await turn('确认修改', /2023-09-01 08:00:00/);
    const saved = await read();
    assert.equal(saved.publishedAt, '2023-09-01T00:00:00Z');
    assert.equal(saved.name, name);
    assert.equal(saved.version, published.version + 1);
    await capture(section + '-saved');
    await turn('把' + subject + ' 移入回收站。', /确认修改/);
    await turn('确认修改', /回收站/);
    assert((await read()).deletedAt);
  }
} finally {
  await browser.close();
}
