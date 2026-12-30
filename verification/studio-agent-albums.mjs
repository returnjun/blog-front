import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// 只用于一次性隔离库。两张配图均来自项目，所有相册操作只能从写作台的对话发起。
const { BLOG_PREVIEW_URL: baseURL, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  STUDIO_EDITOR_ISOLATED, STUDIO_AGENT_MODEL, BROWSER_EXECUTABLE, PLAYWRIGHT_PATH, QA_OUT } = process.env;
if (baseURL !== 'http://127.0.0.1:15173' || STUDIO_EDITOR_ISOLATED !== 'yes' || username !== 'editor-qa' || !password)
  throw Error('仅允许隔离验收环境');
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });

const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const options = { baseURL, viewport: { width: 1440, height: 940 }, locale: 'zh-CN' };
const owner = await browser.newContext(options);
const guest = await browser.newContext(options);
const page = await owner.newPage();
const reader = await guest.newPage();
const admin = '/api/v1/admin';
const headers = { 'X-Blog-Request': '1' };
const input = page.getByRole('textbox', { name: '消息', exact: true });
const replies = page.locator('.ai-assistant .ai-content');
const run = randomUUID().slice(0, 5);
const title = '季节信箱' + run;
const renamed = '四季邮局' + run;
const description = '同一条街道的晴天与雪天';
const caption = '白雪落在红邮筒上';
const turns = [], writes = [], errors = [];
const results = {};
let conversation;
const thread = () => '/ai/conversations/' + conversation;
const get = async path => data(await owner.request.get(admin + path));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
for (const tab of [page, reader]) {
  tab.setDefaultTimeout(18000);
  tab.on('pageerror', error => errors.push(error.message));
}
page.on('request', req => {
  const path = new URL(req.url()).pathname;
  if (path.startsWith(admin + '/') && req.method() !== 'GET') writes.push(path);
});

async function data(response, expected = 200) {
  const body = await response.json();
  assert.equal(response.status(), expected, body.info);
  assert.equal(body.code, '0000', body.info);
  return body.data;
}
async function record() {
  if (!QA_OUT) return;
  await writeFile(join(QA_OUT, 'ai-albums.json'), JSON.stringify(turns, null, 2));
  await writeFile(join(QA_OUT, 'ai-albums-api.json'), JSON.stringify(results, null, 2));
}
async function capture(label, tab = page) {
  await tab.evaluate(() => document.fonts.ready);
  assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (QA_OUT) await tab.screenshot({ path: join(QA_OUT, 'ai-albums-' + label + '.png'), animations: 'disabled' });
}
async function turn(prompt, images = []) {
  const path = admin + (conversation ? thread() : '/ai') + '/tasks';
  await input.fill(prompt);
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === path),
    input.press('Enter')
  ]);
  const request = response.request().postDataJSON();
  assert.equal(request.action, 'AUTO');
  assert.deepEqual(request.mediaIds, images);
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
  console.log(task.model, conversation, prompt, reply.content.slice(0, 180));
  turns.push({ conversation, model: task.model, status: response.status(), state: task.state, prompt, images, reply: reply.content });
  await record();
  await replies.nth(turns.length - 1).waitFor();
  assert.deepEqual(writes.splice(0), [path]);
  return reply.content;
}

try {
  const session = await data(await owner.request.post(admin + '/session', { headers, data: { username, password } }));
  assert.equal(session.username, username);
  assert.equal((await guest.request.get(admin + '/albums')).status(), 401);
  await page.goto('/admin/albums');
  await page.locator('.sa-studio a[href="/admin/ai?albumId=new"]').click();
  const prompts = page.locator('.ai-album-prompts');
  await prompts.getByRole('button').first().waitFor();
  assert.equal(await prompts.getByRole('button').count(), 15);
  await prompts.locator('[data-tool="create_album"]').click();
  assert.match(await input.inputValue(), /相册/);
  await input.fill('保留正在输入的消息');
  await prompts.locator('[data-tool="list_albums"]').click();
  assert.equal(await input.inputValue(), '保留正在输入的消息');
  await input.fill('');
  assert.equal(await page.getByText(/消息框中已有文字/).count(), 0);
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  await capture('entry');
  await page.setViewportSize({ width: 390, height: 844 });
  await capture('mobile');
  await page.setViewportSize(options.viewport);
  if (STUDIO_AGENT_MODEL) {
    await page.getByRole('button', { name: /^选择模型/ }).click();
    await page.getByRole('searchbox', { name: '搜索模型' }).fill(STUDIO_AGENT_MODEL);
    await page.getByRole('option', { name: STUDIO_AGENT_MODEL, exact: true }).click();
  }

  // 一张通过对话附件上传，另一张预先放进媒体库，核对两条路径的实际文件。
  const image = async name => ({ name: name + '-' + run + '.webp', mimeType: 'image/webp',
    buffer: await readFile(new URL('../public/assets/' + name + '.webp', import.meta.url)) });
  const sunny = await image('kasukabe');
  const snow = await image('kasukabe-snow');
  const [upload] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === admin + '/media'),
    page.locator('.ai-composer input[type=file]').setInputFiles(sunny)
  ]);
  const first = await data(upload);
  assert.deepEqual(writes.splice(0), [admin + '/media']);
  const second = await data(await owner.request.post(admin + '/media', { headers, multipart: { file: snow } }));
  const [a, b] = [first.id, second.id];
  assert.notEqual(a, b);
  for (const media of [first, second]) assert.equal(media.visibility, 'PRIVATE');
  const originals = new Map([[a, digest(sunny.buffer)], [b, digest(snow.buffer)]]);
  await turn('新建私密相册「' + title + '」，加入本轮所有附图。', [a]);
  const created = (await get('/albums')).find(album => album.title === title);
  assert(created, '未找到新建的相册');
  const path = '/albums/' + created.id;
  const front = '/api/v1' + path;
  const detail = () => get(path);
  const ids = item => item.photos.map(photo => photo.mediaId);
  const guestStatus = async () => (await guest.request.get(front)).status();
  results.created = await detail();
  assert.equal(created.visibility, 'PRIVATE');
  assert.deepEqual(ids(results.created), [a]);
  assert((await turn('列出我的所有相册。')).includes(title));
  await turn('把媒体库的照片 #' + b + ' 加入相册「' + title + '」。');
  assert.deepEqual(ids(await detail()), [a, b]);
  await turn('把这个相册改名为「' + renamed + '」，简介改为「' + description + '」。');
  results.renamed = await detail();
  assert.equal(results.renamed.title, renamed);
  assert.equal(results.renamed.description, description);
  await turn('把这个相册里照片 #' + b + ' 的说明改为「' + caption + '」。');
  assert.equal((await detail()).photos[1].caption, caption);
  await turn('把这个相册的照片 #' + b + ' 设为封面。');
  assert.equal((await detail()).coverMediaId, b);
  await turn('把这个相册里的照片按 #' + b + '、#' + a + ' 重新排序。');
  results.ordered = await detail();
  assert.deepEqual(ids(results.ordered), [b, a]);
  await turn('把这个相册里的照片 #' + a + ' 移到第一位。');
  results.moved = await detail();
  assert.deepEqual(ids(results.moved), [a, b]);
  assert.equal(results.moved.coverMediaId, b);
  assert.equal(results.moved.photos[1].caption, caption);
  // 手动编辑页以及从该页进入的对话应指向同一个已保存的相册。
  await page.goto('/admin/albums?id=' + created.id);
  const editor = page.locator('.sa-studio');
  assert.equal(await editor.locator('input[name="title"]').inputValue(), renamed);
  assert.equal(await editor.locator('.sa-photo input').nth(1).inputValue(), caption);
  await editor.locator('.sa-photo img').nth(1).evaluate(image => image.decode());
  await capture('editor');
  await editor.locator('a[href="/admin/ai?albumId=' + created.id + '"]').click();
  await prompts.locator('[data-tool="read_album"]').click();
  assert((await input.inputValue()).includes('#' + created.id));
  await capture('scoped');
  await input.fill('');
  await page.goto('/admin/ai?conversation=' + conversation);
  await replies.last().waitFor();
  const read = await turn('查看这个相册的照片和顺序。');
  assert(read.includes(renamed) && read.includes(caption));
  await capture('detail');

  const preview = await turn('将这个相册设为公开。');
  assert(preview.includes('确认公开'));
  results.beforePublish = await detail();
  assert.deepEqual(results.beforePublish, results.moved);
  results.privateStatus = await guestStatus();
  assert.equal(results.privateStatus, 404);
  for (const id of [a, b]) assert.equal((await guest.request.get(front + '/photos/' + id)).status(), 404);
  await capture('confirm');
  await turn('确认公开');
  results.published = await data(await guest.request.get(front));
  assert.deepEqual(results.published.photos, results.moved.photos);
  assert.equal(results.published.visibility, 'PUBLIC');
  assert.equal(results.published.coverMediaId, b);
  await reader.goto(path);
  const tiles = reader.locator('.album-photo');
  await tiles.nth(1).waitFor();
  assert.equal(await tiles.count(), 2);
  for (const [index, id] of [a, b].entries()) {
    const url = front + '/photos/' + id;
    const item = tiles.nth(index).locator('img');
    await item.scrollIntoViewIfNeeded();
    await item.evaluate(image => image.decode());
    assert.equal(await item.getAttribute('src'), url);
    const response = await guest.request.get(url);
    assert.equal(response.status(), 200);
    assert.equal(digest(await response.body()), originals.get(id));
    assert([401, 403, 404].includes((await guest.request.get('/media/' + id)).status()));
  }
  await capture('public', reader);
  await turn('把照片 #' + b + ' 从这个相册移出，保留媒体库原图。');
  results.removed = await data(await guest.request.get(front));
  assert.deepEqual(ids(results.removed), [a]);
  assert.equal(results.removed.coverMediaId, a);
  results.removedPhotoStatus = (await guest.request.get(front + '/photos/' + b)).status();
  assert.equal(results.removedPhotoStatus, 404);
  const confirm = await turn('删除这个相册，保留媒体库原图。');
  assert(confirm.includes('确认删除'));
  assert.deepEqual(await detail(), results.removed);
  await capture('delete');
  await turn('确认删除');
  results.deleted = { adminStatus: (await owner.request.get(admin + path)).status(), guestStatus: await guestStatus() };
  assert.deepEqual(results.deleted, { adminStatus: 404, guestStatus: 404 });
  results.originals = [];
  for (const [id, hash] of originals) {
    assert.equal((await guest.request.get(front + '/photos/' + id)).status(), 404);
    const source = await owner.request.get('/media/' + id);
    const guestSource = await guest.request.get('/media/' + id);
    assert.equal(source.status(), 200);
    assert.equal(digest(await source.body()), hash);
    assert([401, 403, 404].includes(guestSource.status()));
    results.originals.push({ id, sha256: hash, ownerStatus: source.status(), guestStatus: guestSource.status() });
  }
  await record();
  await capture('deleted');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ conversation, albumId: created.id, media: [a, b], turns: turns.length, errors }));
} catch (error) {
  await record();
  await capture('error').catch(() => {});
  throw error;
} finally { await browser.close(); }
