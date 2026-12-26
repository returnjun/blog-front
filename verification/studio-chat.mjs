import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// 默认只读，明确指定隔离站点时另测在其他客户端删除会话。
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const { BLOG_PREVIEW_URL, STUDIO_QA_USERNAME, STUDIO_QA_PASSWORD } = process.env;
if (!BLOG_PREVIEW_URL || !STUDIO_QA_USERNAME || !STUDIO_QA_PASSWORD) {
  throw new Error('请配置测试写作台地址及测试站主账号。');
}
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  const errors = [], mutations = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => {
    if (r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/api/v1/admin/ai/')) mutations.push(r.method());
  });
  await page.goto(new URL('/admin/', BLOG_PREVIEW_URL).href);
  await page.getByLabel('站主账号').fill(STUDIO_QA_USERNAME);
  await page.getByLabel('密码', { exact: true }).fill(STUDIO_QA_PASSWORD);
  await page.getByRole('button', { name: '登录写作台' }).click();
  const nav = page.getByRole('navigation', { name: '写作台导航' });
  await nav.waitFor();
  assert.deepEqual((await nav.getByRole('link').allTextContents()).slice(0, 2), ['工作台', '对话']);
  const studioHeader = page.locator('.site-header');
  const sharedLayout = () => page.evaluate(() => {
    const box = selector => {
      const r = document.querySelector(selector).getBoundingClientRect();
      return [Math.round(r.left), Math.round(r.width)];
    };
    return [box('.site-header'), box('#studio-nav'), box('#studio-screen'), getComputedStyle(document.body).backgroundImage];
  });
  const deskLayout = await sharedLayout();
  await nav.getByRole('link', { name: '对话', exact: true }).click();
  const message = page.getByRole('textbox', { name: '消息' });
  await message.waitFor();
  assert.deepEqual(await sharedLayout(), deskLayout, '对话应复用与工作台相同的页头、导航和内容边界');
  assert.ok(await studioHeader.isVisible());
  assert.ok(await nav.getByRole('link', { name: '工作台', exact: true }).isVisible());
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  assert.equal(await page.locator('html').getAttribute('data-season'), 'snow');
  assert.equal(await page.locator('.ai-layout').getAttribute('data-empty'), 'true');
  const catalogResponse = await page.request.get(new URL('/api/v1/admin/ai/models', BLOG_PREVIEW_URL).href);
  if (process.env.STUDIO_QA_OFFLINE_GATEWAY === 'yes') {
    // 隔离站的真实模型服务关闭时，模型目录会返回 503，编辑与刷新草稿仍可正常使用。
    assert.equal(catalogResponse.status(), 503);
    await page.locator('.ai-model-label').filter({ hasText: /^备用 · / }).waitFor();
    await message.fill('第一段');
    await message.press('Shift+Enter');
    await page.reload();
    await message.waitFor();
    assert.equal(await message.inputValue(), '第一段\n');
  } else {
    assert.equal(catalogResponse.status(), 200);
    const { effectiveModel, models } = (await catalogResponse.json()).data;
    assert.ok(effectiveModel);
    const selected = models.find(id => id !== effectiveModel) || effectiveModel;
    const picker = page.getByRole('button', { name: /^选择模型/ });
    await page.getByRole('button', { name: '选择模型，当前：跟随上次使用 · ' + effectiveModel, exact: true }).waitFor();
    await picker.click();
    await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/admin/ai/models' && r.ok()),
      page.getByRole('button', { name: '刷新列表' }).click()
    ]);
    if (process.env.STUDIO_MODEL_SCREENSHOT) {
      await page.getByRole('searchbox', { name: '搜索模型' }).focus();
      await page.screenshot({ path: process.env.STUDIO_MODEL_SCREENSHOT });
    }
    await page.getByRole('searchbox', { name: '搜索模型' }).fill(selected);
    await page.getByRole('option', { name: selected, exact: true }).click();
    await message.fill('第一段');
    await message.press('Shift+Enter');
    assert.equal(await message.inputValue(), '第一段\n');
    await page.reload();
    await message.waitFor();
    assert.equal(await picker.getAttribute('aria-label'), '选择模型，当前：' + selected);
    assert.equal(await message.inputValue(), '第一段\n');
    await picker.click();
    await page.getByRole('option', { name: '跟随上次使用 · ' + effectiveModel, exact: true }).click();
    assert.equal(await picker.getAttribute('data-selection'), 'follow');
    assert.equal(await picker.locator('.ai-model-label').innerText(), effectiveModel);
  }
  const composer = page.getByRole('form', { name: '写消息' });
  const attach = composer.getByRole('button', { name: '添加附件' });
  const send = composer.getByRole('button', { name: '发送消息' });
  const singleChat = async () => {
    assert.equal(await page.getByRole('group', { name: '当前模式' }).count(), 0);
    assert.equal(await page.getByLabel('文章类型', { exact: true }).count(), 0);
    assert.equal(await page.locator('.ai-modes, .ai-starters, .ae-dialog[open]').count(), 0);
    assert.equal(await page.locator('.ai-thread').getByRole('button', {
      name: /^(发布|对话|改文章|联网查资料|联网|查找旧文|想个选题|整理提纲|存为草稿|发布文章)$/
    }).count(), 0);
    assert.equal(await composer.getByRole('textbox').count(), 1);
    assert.equal(await composer.getByRole('button').count(), 2);
    assert(await attach.isVisible() && await message.isVisible() && await send.isVisible());
    assert(await send.isEnabled());
  };
  await singleChat();
  // 只检查未发送的本地草稿。计数按 trim 后的 UTF-16 长度，邮筒占两个单元。
  const marker = '请只提建议，不要发布。';
  const longText = '信'.repeat(11998) + '📮';
  const card = composer.locator('.ai-file-card');
  await message.fill('   ');
  assert(await send.isDisabled());
  const atLimit = '  ' + longText + '  ';
  await message.fill(atLimit);
  assert.equal(await message.inputValue(), atLimit);
  assert.equal(await card.count(), 0);
  assert(await send.isEnabled());
  await message.fill(longText + '尾');
  await card.waitFor();
  assert.match(await card.innerText(), /\.txt/i);
  assert.equal(await message.inputValue(), '');
  assert(await message.isEditable() && await send.isEnabled());
  await message.fill(marker);
  await page.reload();
  await card.waitFor();
  assert.equal(await card.count(), 1);
  assert.match(await card.innerText(), /\.txt/i);
  assert.equal(await message.inputValue(), marker);
  assert(await send.isEnabled());
  if (process.env.QA_OUT) await page.screenshot({ path: process.env.QA_OUT + '/studio-chat-length.png' });
  await composer.locator('.ai-attachment-actions').getByText('移除', { exact: true }).click();
  assert.equal(await card.count(), 0);
  assert.equal(await message.inputValue(), marker);
  assert.deepEqual(mutations, [], '本地转换、刷新与移除附件均不应触发上传或发送');
  await message.fill('待发消息留在输入框');
  await page.goto(new URL('/admin/ai?conversation=invalid', BLOG_PREVIEW_URL).href);
  await page.getByText('对话地址无效，已回到新对话', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).search, '');
  assert.equal(await message.inputValue(), '待发消息留在输入框');
  assert(await message.isEditable() && await send.isEnabled());
  assert.deepEqual(mutations, []);
  console.log('消息长度边界、超长转 TXT、草稿刷新恢复、本地移除附件和无效对话链接回退通过。');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await singleChat();
    const recent = page.getByRole('button', { name: '最近对话', exact: true });
    await recent.click();
    assert.equal(await recent.getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(await recent.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  const mobileNav = page.getByRole('button', { name: '写作台导航' });
  assert.equal(await mobileNav.getAttribute('aria-expanded'), 'false');
  await mobileNav.click();
  await nav.getByRole('link', { name: '工作台', exact: true }).click();
  await page.getByRole('heading', { name: '邮局工作台' }).waitFor();
  assert.deepEqual(mutations, [], '切换模型、编辑草稿和查看历史不应写入会话或发布文章');
  if (process.env.STUDIO_EDITOR_ISOLATED === 'yes') {
    assert.equal(new URL(BLOG_PREVIEW_URL).origin, 'http://127.0.0.1:15173');
    assert.equal(STUDIO_QA_USERNAME, 'editor-qa');
    const headers = { 'X-Blog-Request': '1' };
    const list = new URL('/api/v1/admin/ai/conversations', BLOG_PREVIEW_URL);
    const created = await page.request.post(list.href, { headers });
    assert.equal(created.status(), 200);
    const { id } = (await created.json()).data;
    assert(Number.isSafeInteger(id) && id > 0);
    await page.goto(new URL('/admin/ai?conversation=' + id, BLOG_PREVIEW_URL).href);
    await page.getByRole('button', { name: '删除当前对话' }).waitFor();
    const text = '只提建议，当前未发送的文字';
    await message.fill(text);
    assert.equal((await page.request.delete(list.href + '/' + id, { headers })).status(), 200);
    const rejected = page.waitForResponse(r => r.url() === list.href + '/' + id + '/tasks' && r.request().method() === 'POST');
    await send.click();
    assert.equal((await rejected).status(), 404);
    await page.getByText(/原对话已删除，未发送的内容已保留/).waitFor();
    assert.equal(await message.inputValue(), text);
    assert(await message.isEditable());
    assert.equal(await page.getByRole('button', { name: '重试原请求' }).count(), 0);
    if (process.env.QA_OUT) await page.screenshot({ path: process.env.QA_OUT + '/studio-chat-gone.png' });
    await page.reload();
    await page.getByRole('button', { name: '新对话', exact: true }).click();
    assert.equal(await message.inputValue(), '待发消息留在输入框');
    assert.deepEqual(mutations, ['POST']);
    console.log('异地删除后首次发送 HTTP 404，待发文字与原有新对话草稿独立保留，无自动重发。');
  }
  assert.deepEqual(errors, []);
  console.log('写作台导航、单一消息框、对话草稿、手机抽屉和空会话检查通过。');
} finally {
  await browser.close();
}
