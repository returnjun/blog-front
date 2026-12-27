import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';

// 在不连接模型的真实隔离站点上完成附件上传、任务受理和失败后重试，不向线上发送验收材料。
const env = process.env;
const base = new URL(env.BLOG_PREVIEW_URL);
if (base.hostname !== '127.0.0.1' || !base.port || ['5173', '8091'].includes(base.port) ||
    env.STUDIO_EDITOR_ISOLATED !== 'yes' || !env.STUDIO_QA_USERNAME || !env.STUDIO_QA_PASSWORD)
  throw Error('请使用隔离的回环站点和独立测试账号。');
const { chromium } = createRequire(import.meta.url)(env.BLOG_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: env.BLOG_CHROME_EXECUTABLE });
const context = await browser.newContext({ baseURL: base.origin, locale: 'zh-CN', viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(12000);
const errors = [], posts = [];
const endpoint = '/api/v1/admin/ai/';
const urlOf = r => new URL(r.url()).pathname;
page.on('pageerror', e => errors.push(e.message));
page.on('request', r => {
  if (r.method() === 'POST' && urlOf(r).startsWith(endpoint)) posts.push(urlOf(r).slice(endpoint.length));
});
const text = page.getByRole('textbox', { name: '消息', exact: true });
const composer = page.locator('.ai-composer');
const cards = composer.locator('.ai-file-card');
const send = composer.locator('.ai-send');
const capture = async name => {
  if (env.QA_OUT) await page.locator('.ai-thread').screenshot({ path: join(env.QA_OUT, name + '.png'), animations: 'disabled' });
};
const limit = '字'.repeat(11998) + '📮';
const long = ' 这是一封测试信。\n\n' + limit + '\n结尾的文字也要保留。  ';
const prompt = '帮我整理这份笔记，只给建议。';
const create = (path, status = 202) => page.waitForResponse(r =>
  urlOf(r) === endpoint + path && r.request().method() === 'POST' && r.status() === status);
try {
  await page.goto('/admin/');
  await page.getByLabel('站主账号').fill(env.STUDIO_QA_USERNAME);
  await page.getByLabel('密码', { exact: true }).fill(env.STUDIO_QA_PASSWORD);
  await page.getByRole('button', { name: '登录写作台' }).click();
  await page.getByRole('navigation', { name: '写作台导航' }).waitFor();
  const config = (await (await page.request.get(endpoint + 'gateway')).json()).data;
  assert.equal(new URL(config.endpoint).hostname, '127.0.0.1');
  assert.equal(new URL(config.endpoint).port, '18095', '请使用未启动的本地模型端口以验证真实失败回执');
  await page.goto('/admin/ai');
  await text.waitFor();
  await text.fill('  ' + limit + '  ');
  assert.equal(await cards.count(), 0);
  await text.press('End');
  await page.keyboard.insertText('尾');
  assert.equal(await cards.count(), 1);
  assert.equal(await text.inputValue(), '');
  await composer.getByText('移除', { exact: true }).click();
  assert(await send.isDisabled());
  await text.fill(long);
  assert.equal(await cards.count(), 1);
  await text.fill(prompt);
  await page.reload();
  await cards.waitFor();
  assert.equal(await text.inputValue(), prompt);
  await composer.getByText('编辑', { exact: true }).click();
  const editor = page.getByRole('textbox', { name: '长文内容' });
  assert.equal(await editor.inputValue(), long);
  await editor.fill('临时文字');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await composer.getByText('编辑', { exact: true }).click();
  assert.equal(await editor.inputValue(), long);
  await editor.fill(long + '\n第二版');
  await page.getByRole('button', { name: '保存修改' }).click();
  await composer.getByText('编辑', { exact: true }).click();
  assert.equal(await editor.inputValue(), long + '\n第二版');
  await editor.press('Escape');
  await composer.getByText('移除', { exact: true }).click();
  assert.equal(await text.inputValue(), prompt);
  assert.deepEqual(posts, []);
  console.log('12000 边界、直接输入、编辑、取消、刷新和移除均通过，未上传。');

  // 用独立无头浏览器里的原生复制、粘贴验证选区替换及中文输入。
  const copy = async value => {
    const scratch = await context.newPage();
    await scratch.goto('/robots.txt');
    await scratch.evaluate(t => {
      const source = document.createElement('textarea');
      document.body.append(source);
      source.value = t; source.select();
    }, value);
    await scratch.keyboard.press('Control+c');
    await scratch.close();
    await page.bringToFront();
  };
  await copy(long);
  await text.fill('替换我' + prompt);
  await text.evaluate(input => {
    input.setSelectionRange(0, 3);
    // Windows 复制文本时用 CRLF，比较对象为浏览器实际接收到的剪贴板字节。
    window.firstPaste = new Promise(resolve => input.addEventListener('paste',
      event => resolve(event.clipboardData.getData('text/plain')), { once: true }));
  });
  await text.press('Control+v');
  const clipboard = await page.evaluate(() => window.firstPaste);
  assert.equal(clipboard.replaceAll('\r\n', '\n'), long);
  assert.equal(await text.inputValue(), prompt);
  assert.equal(await cards.count(), 1);
  await capture('long-text-desktop');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    assert(await send.isEnabled());
    if (width === 390) await capture('long-text-mobile');
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await text.press('Control+End');
  for (let n = 0; n < 3; n++) await text.press('Control+v');
  assert.equal(await cards.count(), 4);
  assert.equal(new Set(await cards.locator('strong').allTextContents()).size, 4);
  await text.press('Control+v');
  assert(await send.isDisabled());
  assert((await text.inputValue()).includes('结尾的文字也要保留。'));
  assert(await page.locator('#ai-length-warning').isVisible());
  await composer.getByText('移除', { exact: true }).last().click();
  assert.equal(await text.inputValue(), prompt);
  assert.equal(await cards.count(), 4);
  assert(await send.isEnabled());
  while (await cards.count() > 1) await composer.getByText('移除', { exact: true }).last().click();
  assert.equal(await cards.count(), 1);
  assert.deepEqual(posts, []);
  console.log('真实粘贴保留提问、选区、四附件上限、窄屏及桌面显示通过。');

  await context.setOffline(true);
  await send.click();
  await page.locator('.ai-notice.st-error:visible').waitFor();
  assert.equal(await cards.count(), 1);
  assert.equal(await text.inputValue(), prompt);
  await context.setOffline(false);
  await page.reload();
  await cards.waitFor();
  posts.length = 0;
  const [upload, task] = await Promise.all([create('attachments', 200), create('tasks'), text.press('Enter')]);
  const attachment = (await upload.json()).data, receipt = (await task.json()).data;
  const payload = task.request().postDataJSON();
  assert.equal(payload.content, prompt);
  assert.deepEqual(payload.attachmentIds, [attachment.id]);
  assert.equal(attachment.mime, 'text/plain');
  assert.equal(attachment.size, Buffer.byteLength(clipboard));
  assert.deepEqual(posts, ['attachments', 'tasks']);
  const download = await page.request.get(endpoint + 'attachments/' + attachment.id + '/download');
  assert.equal(download.status(), 200);
  assert((await download.body()).equals(Buffer.from(clipboard)), '原文 UTF-8 字节应完全一致');
  const thread = 'conversations/' + receipt.conversationId;
  const detail = (await (await page.request.get(endpoint + thread)).json()).data;
  assert.equal(detail.messages[0].content, prompt);
  assert.equal(detail.messages[0].attachments[0].id, attachment.id);
  const proof = { attachment, conversationId: receipt.conversationId, state: receipt.state, content: payload.content,
    attachmentIds: payload.attachmentIds, byteForByteEqual: true };
  console.log('断网保留，重新打开后发送成功，私有下载一致', JSON.stringify(proof));
  if (env.QA_OUT) await writeFile(join(env.QA_OUT, 'accepted.json'), JSON.stringify(proof, null, 2));
  const retry = page.getByRole('button', { name: '重试原请求' });
  await retry.waitFor();
  await Promise.all([create(thread + '/tasks/' + receipt.requestId + '/retry'), retry.click()]);
  await page.getByRole('button', { name: '修改后再发' }).waitFor();
  assert.equal(posts.filter(p => p === 'attachments').length, 1);
  assert.deepEqual(errors, []);
  console.log('模型服务离线后重试沿用已绑定附件，没有重复上传。');

  await page.goto('/admin/ai');
  await text.fill(long);
  assert.equal(await text.inputValue(), '');
  assert.equal(await cards.count(), 1);
  const [onlyFile, fileTask] = await Promise.all([create('attachments', 200), create('tasks'), send.click()]);
  const only = (await onlyFile.json()).data;
  assert.equal(fileTask.request().postDataJSON().content, '');
  assert.deepEqual(fileTask.request().postDataJSON().attachmentIds, [only.id]);
  const saved = await page.request.get(endpoint + 'attachments/' + only.id + '/download');
  assert.equal(saved.status(), 200);
  assert((await saved.body()).equals(Buffer.from(long)));
  assert.deepEqual(errors, []);
  console.log('仅长文附件也可点击发送，任务受理', fileTask.status(), '附件字节数', only.size);
} finally {
  await browser.close();
}
