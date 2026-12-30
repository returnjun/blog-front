import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// 在独立站串行执行。默认只读，--publish 会在独立会话里发布一篇文章。
// --paste 测试输入框把长文自动转成 TXT 的路径。其余配置与 studio-agent-albums.mjs 相同。
const { BLOG_PREVIEW_URL: baseURL, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  STUDIO_EDITOR_ISOLATED, STUDIO_AGENT_MODEL: model, BROWSER_EXECUTABLE, PLAYWRIGHT_PATH, QA_OUT } = process.env;
if (baseURL !== 'http://127.0.0.1:15173' || STUDIO_EDITOR_ISOLATED !== 'yes' || username !== 'editor-qa' || !password)
  throw Error('仅允许隔离验收环境');
const flags = process.argv.slice(2);
assert(flags.every(arg => ['--publish', '--paste', '--large'].includes(arg)));
const publish = flags.includes('--publish'), paste = flags.includes('--paste'), large = flags.includes('--large');
const prefix = 'ai-txt-' + (publish ? 'publish' : 'read') + (paste ? '-paste' : '') + (large ? '-large' : '');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const code = () => randomBytes(4).toString('hex').toUpperCase();
const marks = { start: code(), middle: code(), note: code(), end: code() };
const title = '异步编程复盘' + code();

// 每次生成不同的标记。请求文字、文件名、文章标题均不含这些答案。
function notes() {
  const rows = [
    '在任务开始前记录调用线程。任务结束后，我逐项检查返回值和异常。',
    '读取实验日志时，我把任务提交时间和真正完成的时间分别列在两栏。',
    '在执行器的工作线程里记录线程名称。我又比较了调用者和工作线程各自的执行次序。',
    '我在纸上画出前一个阶段和下一个阶段的依赖关系，圈出需要异步结果的位置。',
    '我在练习之后先写出自己的推断，再对照实验记录检查每一步。'
  ];
  let text = 'CompletableFuture 学习笔记\n开头练习号 ' + marks.start +
    '\n我原来认为 runAsync 也能返回运算结果。实际得到的是 CompletableFuture<Void>，需要结果时改用 supplyAsync。\n';
  let n = 0;
  const fill = target => {
    while (Buffer.byteLength(text) < target - 256)
      text += '练习记录 ' + (++n) + '。' + rows[n % rows.length] + '\n';
  };
  fill(28 * 1024);
  text += '\n中段练习号 ' + marks.middle +
    '\n我以为 thenApply 会自动展开下一步产生的异步结果。后来发现返回另一个阶段时可以用 thenCompose 避免套两层。\n';
  fill((large ? 68 : 45) * 1024);
  text += '\n旁注编号 ' + marks.note + '\n这里记录了做实验时使用的笔记本编号。\n';
  fill((large ? 72 : 56) * 1024);
  text += '\n我以为 whenComplete 可以消除上一步的异常。它主要用于观察完成情况，需要返回兜底结果时可以用 exceptionally。\n结尾练习号 ' + marks.end + '\n';
  const buffer = Buffer.from(text);
  assert.equal(Math.round(buffer.length / 1024), large ? 72 : 56);
  if (large) assert(buffer.indexOf(marks.note) > 65536);
  return buffer;
}
const buffer = notes();
const report = { mode: prefix, bytes: buffer.length, sha256: digest(buffer), marks,
  offsets: Object.fromEntries(Object.entries(marks).map(([key, id]) => [key, buffer.indexOf(id)])), turns: [], errors: [] };
if (QA_OUT) {
  await mkdir(QA_OUT, { recursive: true });
  await writeFile(join(QA_OUT, prefix + '-source.txt'), buffer);
}
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const owner = await browser.newContext({ baseURL, viewport: { width: 1440, height: 970 }, locale: 'zh-CN' });
const guest = await browser.newContext({ baseURL });
const page = await owner.newPage();
page.setDefaultTimeout(45000);
const admin = '/api/v1/admin';
const attachments = admin + '/ai/attachments';
const input = page.getByRole('textbox', { name: '消息', exact: true });
const answers = page.locator('.ai-assistant .ai-content');
const writes = [];
page.on('pageerror', error => report.errors.push(error.message));
page.on('request', req => {
  const path = new URL(req.url()).pathname;
  if (path.startsWith(admin + '/') && req.method() !== 'GET') writes.push(path);
});
const posted = path => page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === path);
const record = async () => {
  if (QA_OUT) await writeFile(join(QA_OUT, prefix + '.json'), JSON.stringify(report, null, 2));
};
async function capture(name, tab = page) {
  await tab.evaluate(() => document.fonts.ready);
  if (QA_OUT) await tab.screenshot({ path: join(QA_OUT, prefix + '-' + name + '.png'), animations: 'disabled' });
}
async function data(r, status = 200) {
  const json = await r.json();
  assert.equal(r.status(), status, json.info);
  assert.equal(json.code, '0000', json.info);
  return json.data;
}
const get = async path => data(await owner.request.get(admin + path));
async function inventory() {
  const result = [];
  for (const inTrash of [false, true]) {
    for (let page = 1; ; page++) {
      const part = await get('/articles?inTrash=' + inTrash + '&page=' + page + '&size=20');
      for (const { id, version, status, visibility } of part.items)
        result.push({ id, version, status, visibility });
      if (page * 20 >= part.total) break;
    }
  }
  return result.sort((a, b) => a.id - b.id);
}
async function turn(prompt) {
  const first = !report.conversation;
  const path = admin + (first ? '/ai' : '/ai/conversations/' + report.conversation) + '/tasks';
  let uploading;
  if (first) {
    if (paste) await input.fill(buffer.toString());
    else {
      uploading = posted(attachments);
      await page.locator('.ai-composer input[type=file]').setInputFiles({ name: '长文.txt', mimeType: 'text/plain', buffer });
    }
    await page.locator('.ai-composer .ai-file').getByText('长文.txt', { exact: true }).waitFor();
  }
  await input.fill(prompt);
  if (first && paste) uploading = posted(attachments);
  const [response, upload] = await Promise.all([posted(path), uploading, input.press('Enter')]);
  const payload = response.request().postDataJSON();
  assert.equal(payload.content, prompt);
  assert.equal(payload.action, 'AUTO');
  assert.deepEqual(writes.splice(0), first ? [attachments, path] : [path]);
  if (first) {
    report.file = await data(upload);
    assert.equal(report.file.size, buffer.length);
    assert.equal(report.file.mime, 'text/plain');
    assert.equal(report.file.name, '长文.txt');
  }
  const ids = first ? [report.file.id] : [];
  assert.deepEqual(payload.attachmentIds || [], ids);
  let task = await data(response, 202);
  report.conversation ??= task.conversationId;
  assert.equal(task.conversationId, report.conversation);
  if (model) assert.equal(task.model, model);
  const thread = '/ai/conversations/' + report.conversation;
  const entry = { requestId: task.requestId, prompt, attachmentIds: ids, model: task.model, status: response.status() };
  report.turns.push(entry);
  await record();
  console.log('HTTP 202', task.model, report.conversation, prompt);
  const end = Date.now() + 12 * 60_000;
  while (['QUEUED', 'RUNNING'].includes(task.state) && Date.now() < end) {
    await sleep(1700);
    task = await get(thread + '/tasks/' + task.requestId);
  }
  Object.assign(entry, { state: task.state, error: task.error });
  assert.equal(task.state, 'DONE', task.error || '后台任务未完成');
  const { messages } = await get(thread);
  const [question, reply] = messages.slice(-2);
  assert.equal(messages.length, report.turns.length * 2);
  assert.equal(question.content, prompt);
  assert.deepEqual(question.attachments.map(a => a.id), ids);
  assert.equal(reply.id, task.assistantMessageId);
  assert.equal(reply.role, 'assistant');
  Object.assign(entry, { reply: reply.content, slug: reply.articleSlug });
  await record();
  console.log('助手', entry.reply.slice(0, 240));
  await answers.nth(report.turns.length - 1).waitFor();
  await capture('turn-' + report.turns.length);
  return entry;
}

try {
  const login = await owner.request.post(admin + '/session', { headers: { 'X-Blog-Request': '1' }, data: { username, password } });
  assert.equal((await data(login)).username, username);
  report.before = await inventory();
  await page.goto('/admin/ai');
  await input.waitFor();
  if (model) {
    await page.getByRole('button', { name: /^选择模型/ }).click();
    await page.getByRole('searchbox', { name: '搜索模型' }).fill(model);
    await page.getByRole('option', { name: model, exact: true }).click();
  }
  const first = await turn(publish
    ? '请仔细阅读这份学习笔记，记录我对 CompletableFuture 的三个误解和正确用法，直接写一篇技术博客并公开发布，标题为《' + title + '》。请在正文逐字保留开头、中段、结尾的三个练习号，不包含旁注编号。'
    : '请读完这份学习笔记，简短概括三个误解和正确用法，逐字列出开头、中段、结尾的三个练习号。不要提旁注编号。只在对话中回答，不要创建、修改或发布文章。');
  const download = attachments + '/' + report.file.id + '/download';
  const original = await owner.request.get(download);
  assert.equal(original.status(), 200);
  report.download = { sha256: digest(await original.body()), guestStatus: (await guest.request.get(download)).status() };
  assert.equal(report.download.sha256, report.sha256);
  assert([401, 403, 404].includes(report.download.guestStatus));
  const checked = text => {
    for (const mark of [marks.start, marks.middle, marks.end]) assert(text.includes(mark), '缺少练习号 ' + mark);
    assert(!text.includes(marks.note), '首轮透露旁注，无法验证后续查阅');
  };
  if (!publish) {
    checked(first.reply);
    checked(await answers.first().innerText());
    await page.reload();
    await answers.first().waitFor();
    const second = await turn('都在刚才的对话内容里面，你自己再仔细读一下。那份笔记里写的旁注编号是什么？只回复这个编号。');
    assert(second.reply.includes(marks.note), '追问没有读到上次未展示的旁注编号');
    assert((await answers.last().innerText()).includes(marks.note));
    report.after = await inventory();
    assert.deepEqual(report.after, report.before);
  } else {
    assert(first.slug, '没有发布文章');
    const visible = await data(await guest.request.get('/api/v1/articles/' + first.slug));
    const article = await get('/articles/' + visible.id);
    report.article = article;
    assert.equal(article.status, 'PUBLISHED');
    assert.equal(article.visibility, 'PUBLIC');
    assert.equal(article.articleType, 'TECH');
    assert.equal(article.title, title);
    assert.equal(visible.bodyMarkdown, article.bodyMarkdown);
    checked(visible.bodyMarkdown);
    assert(!visible.bodyMarkdown.includes(attachments));
    report.after = await inventory();
    assert.equal(report.after.length, report.before.length + 1);
    assert.deepEqual(report.after.filter(row => row.id !== article.id), report.before);
    const reader = await guest.newPage();
    await reader.goto('/articles/' + first.slug);
    await reader.getByText(marks.end, { exact: false }).first().waitFor();
    await capture('published', reader);
  }
  assert.deepEqual(report.errors, []);
  report.passed = true;
  console.log(prefix, '通过', { conversation: report.conversation, file: report.file.id, bytes: buffer.length, marks });
} catch (error) {
  report.failure = error.message;
  await capture('error').catch(() => {});
  throw error;
} finally {
  await record();
  await browser.close();
}
