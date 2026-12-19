import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// Isolated MySQL + real Spring worker without a generation credential. Never run against the owner's site.
const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password, QA_OUT } = process.env;
if (process.env.STUDIO_HISTORY_ISOLATED !== 'yes' || !username || !password || !base ||
    new URL(base).hostname !== '127.0.0.1' || new URL(base).port === '5173') throw new Error('仅限独立测试站点');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const page = await ctx.newPage();
page.setDefaultTimeout(9000);
const errors = [], deletes = [], ids = new Set();
const api = '/api/v1/admin/ai';
const headers = { 'X-Blog-Request': '1' };
const url = id => api + '/conversations/' + id;
const button = (name, target = page) => target.getByRole('button', { name, exact: true });
const history = button('最近对话');
const input = page.getByRole('textbox', { name: '消息', exact: true });
const search = page.getByRole('searchbox', { name: '搜索对话标题' });
const confirm = button('确认删除');
const snap = async name => {
  if (QA_OUT) await page.screenshot({ path: join(QA_OUT, name + '.png'), animations: 'disabled', fullPage: true });
};
const checkWidth = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
ctx.on('page', tab => tab.on('pageerror', err => errors.push(err.message)));
page.on('pageerror', err => errors.push(err.message));
page.on('request', r => { if (r.method() === 'DELETE') deletes.push(new URL(r.url()).pathname); });
async function data(response, expected) {
  assert.equal(response.status(), expected);
  const json = await response.json();
  assert.equal(json.code, '0000');
  return json.data;
}
async function confirmRemoval(id) {
  const response = page.waitForResponse(r => new URL(r.url()).pathname === url(id) && r.request().method() === 'DELETE');
  await confirm.click();
  await data(await response, 200);
  await confirm.waitFor({ state: 'hidden' });
  assert.equal((await ctx.request.get(url(id))).status(), 404);
  ids.delete(id);
  console.log('DELETE', url(id), '200 code=0000, GET 404');
}
try {
  await page.goto('/admin/');
  await page.getByLabel('站主账号').fill(username);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await button('登录写作台').click();
  await page.getByRole('link', { name: '聊聊想法' }).waitFor();
  assert.deepEqual(await data(await ctx.request.get(api + '/conversations'), 200), []);
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  await page.getByRole('link', { name: '聊聊想法' }).click();
  await input.waitFor();
  await page.locator('.ai-model-trigger[data-selection="follow"]').waitFor();
  await snap('compose');
  assert.equal(await page.locator('.ai-modes, .ai-starters').count(), 0);
  await input.fill('留在新对话的草稿');
  assert(await button('发送消息').isEnabled());
  assert.deepEqual(await data(await ctx.request.get(api + '/conversations'), 200), []);
  const first = '给十二月的北京写一封信';
  const second = '聊聊 AI 和敏捷开发';
  const fileName = '冬日笔记.txt';
  const uploaded = await data(await ctx.request.post(api + '/attachments', {
    headers, multipart: { file: { name: fileName, mimeType: 'text/plain', buffer: Buffer.from('窗外下雪了。') } }
  }), 200);
  const create = async (content, action, attachmentIds = []) => {
    const task = await data(await ctx.request.post(api + '/tasks', {
      headers, data: { requestId: randomUUID(), action, ...(action === 'CHAT' ? { articleType: 'TECH' } : {}), content, attachmentIds }
    }), 202);
    ids.add(task.conversationId);
    return task;
  };
  // 旧会话与自动模式共用历史、重试和删除流程。
  const one = await create(first, 'CHAT', [uploaded.id]), two = await create(second, 'AUTO');
  const spare = await data(await ctx.request.post(api + '/conversations', { headers }), 200);
  ids.add(spare.id);
  const failed = async task => {
    for (let attempt = 0; attempt < 40; attempt++) {
      const found = await data(await ctx.request.get(api + '/tasks/' + task.requestId), 200);
      if (found.state === 'FAILED') return found;
      if (found.state === 'DONE') throw new Error('验收环境不应连接付费模型');
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    throw new Error('任务未按预期结束');
  };
  await Promise.all([failed(one), failed(two)]);
  assert.equal(await input.inputValue(), '留在新对话的草稿');
  await history.click();
  await button(first).waitFor();
  await snap('history');
  assert.equal(await page.locator('.ai-session-row').count(), 3);
  await search.fill('无匹配标题');
  await page.getByText('没有匹配的对话。').waitFor();
  await search.fill('敏捷');
  assert.equal(await page.locator('.ai-session-row').count(), 1);
  await button('删除对话「' + second + '」').click();
  assert.equal(await button('取消').evaluate(b => b === document.activeElement), true);
  await page.keyboard.press('Escape');
  await confirm.waitFor({ state: 'hidden' });
  assert.deepEqual(deletes, []);
  await button(second).click();
  await page.locator('.ai-recovery[data-state="FAILED"]').waitFor();
  await button('修改后再发').click();
  assert.equal(await input.inputValue(), second);
  assert.equal(await page.getByLabel('文章类型', { exact: true }).count(), 0);
  await input.fill('编辑中的内容');
  await history.click();
  await button('删除对话「' + first + '」').click();
  await snap('delete');
  await confirmRemoval(one.conversationId);
  assert.equal((await ctx.request.get(api + '/attachments/' + uploaded.id + '/download')).status(), 404);
  assert.equal((await ctx.request.get(api + '/tasks/' + one.requestId)).status(), 404);
  await page.keyboard.press('Escape');
  assert.equal(await input.inputValue(), '编辑中的内容');
  assert.equal(new URL(page.url()).searchParams.get('conversation'), String(two.conversationId));
  const peer = await ctx.newPage();
  await peer.goto('/admin/ai?conversation=' + two.conversationId);
  await button('删除当前对话', peer).waitFor();
  await page.getByRole('radio', { name: '晴天', exact: true }).check();
  await page.setViewportSize({ width: 390, height: 844 });
  await history.click();
  await checkWidth();
  await snap('mobile-history');
  await page.keyboard.press('Escape');
  await button('删除当前对话').click();
  await snap('mobile-confirm');
  await button('取消').click();
  assert.equal(await input.inputValue(), '编辑中的内容');
  await button('删除当前对话').click();
  await confirmRemoval(two.conversationId);
  await peer.waitForURL('**/admin/ai', { timeout: 5000 });
  await peer.close();
  assert.equal(new URL(page.url()).search, '');
  assert.equal(await input.inputValue(), '留在新对话的草稿');
  await page.reload();
  await input.waitFor();
  assert.equal(await input.inputValue(), '留在新对话的草稿');
  await input.fill('');
  await page.setViewportSize({ width: 320, height: 720 });
  await checkWidth();
  await snap('narrow');
  await history.click();
  await button('删除对话「' + spare.title + '」').click();
  await confirmRemoval(spare.id);
  await page.getByText('还没有对话，发一条消息试试吧。').waitFor();
  assert.deepEqual(deletes, [url(one.conversationId), url(two.conversationId), url(spare.id)]);
  await page.goto('/admin/ai?conversation=' + two.conversationId);
  await page.getByText('对话不存在或已删除').waitFor();
  assert.equal(new URL(page.url()).search, '');
  assert.deepEqual(await data(await ctx.request.get(api + '/conversations'), 200), []);
  assert.deepEqual(errors, []);
  console.log('历史搜索、取消及确认、私有文件、草稿隔离、跨标签页、失效地址及移动端通过');
} catch (error) {
  await snap('history-failure');
  console.error('Browser errors', errors);
  throw error;
} finally {
  for (const id of ids) await ctx.request.delete(url(id), { headers });
  await browser.close();
}
