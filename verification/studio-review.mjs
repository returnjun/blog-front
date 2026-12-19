import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password, QA_OUT,
  STUDIO_EDIT_CHAT: chat, STUDIO_EDITOR_ISOLATED } = process.env;
if (STUDIO_EDITOR_ISOLATED !== 'yes' || !password || username !== 'editor-qa' ||
    base !== 'http://127.0.0.1:15173') throw new Error('仅允许独立验收环境');
if (chat) assert.match(chat, /^[1-9]\d*$/);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE});
const ctx = await browser.newContext({baseURL:base, viewport:{width:1440,height:900},locale:'zh-CN'});
const page = await ctx.newPage();
page.setDefaultTimeout(9000);
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const btn = name => page.getByRole('button',{name, exact:true});
const dialog = page.locator('dialog.ae-dialog');
const text = page.getByRole('textbox',{name:'消息',exact:true});
const headers = { 'X-Blog-Request':'1' };
const api = '/api/v1/admin';
async function data(res, expected = 200) {
  assert.equal(res.status(),expected, res.url());
  const reply = await res.json();
  assert.equal(reply.code,'0000');
  return reply.data;
}
const get = async path => data(await ctx.request.get(api + path));
async function snap(name) {
  await page.evaluate(() => document.fonts.ready);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (await dialog.isVisible()) assert(await dialog.evaluate(d=>d.scrollWidth <= d.clientWidth+1));
  if (QA_OUT) await page.screenshot({path:join(QA_OUT,name+'.png'),animations:'disabled'});
}
const post = (path, body) => ctx.request.post(api + path, { headers, data: body });
const call = async (path, body) => data(await post(path, body));
const propose = async (operation, fields) => {
  const preview = await call('/ai/reviews', { operation, fields });
  assert.equal(preview.ticket.state, 'PENDING');
  assert.equal(preview.ticket.operation, operation);
  return preview;
};
const reviewPath = proposal => '/ai/reviews/' + proposal.ticket.id;
async function commit(proposal, publicMedia = []) {
  const saved = await call(reviewPath(proposal) + '/apply', { version: proposal.ticket.version, publicMedia });
  assert.equal(saved.state, 'APPLIED');
  return saved;
}
async function editor(article, name) {
  await page.goto('/admin/articles/' + article.id);
  assert.equal(await page.locator('#sc-title').inputValue(), article.title);
  await btn('Markdown 源码').click();
  assert.equal(await page.locator('#sc-bodyMarkdown').inputValue(), article.bodyMarkdown);
  await snap(name);
}

// 仅在明确启用的隔离环境里，使用旧版客户端的 CHAT 契约与真实模型产生历史改稿。
async function legacyConversation() {
  const initial = await propose('create_draft', {
    title: '邮局的第一场雪', bodyMarkdown: '走到邮局时，雪还没有停。'
  });
  const article = await commit(initial);
  const payload = {
    action: 'CHAT', articleType: 'TECH', requestId: randomUUID(),
    content: '请读取文章 ID ' + article.articleId + ' 的当前正文，保留原文不变，只在文末另起一段追加“街角有一个小邮筒。”，生成修改全文的改稿供我核对。'
  };
  if (process.env.STUDIO_AGENT_MODEL) payload.model = process.env.STUDIO_AGENT_MODEL;
  let task = await data(await post('/ai/tasks', payload), 202);
  const limit = Date.now() + 9 * 60_000;
  while (['RUNNING', 'QUEUED'].includes(task.state) && Date.now() < limit) {
    await sleep(1500);
    task = await get('/ai/tasks/' + task.requestId);
  }
  assert.equal(task.state, 'DONE', task.error || '旧会话未完成');
  assert.equal(task.action, 'CHAT');
  return task.conversationId;
}
async function legacyTicket(conversationId) {
  const path = '/ai/conversations/' + conversationId;
  const detail = await get(path);
  const ticket = detail.reviews.find(t => t.operation === 'update_article');
  assert(ticket, '该旧会话应包含一张修改文章的票据');
  const id = ticket.articleId;
  const original = await get('/articles/' + id);
  assert.equal(original.status, 'DRAFT');
  assert.equal(original.title, '邮局的第一场雪');
  await page.goto('/admin/ai?conversation=' + conversationId);
  const card = page.locator('.ai-assistant .ae-ticket').filter({ hasText: '文章 #' + id + ' ·' });
  if (ticket.state === 'PENDING') {
    assert.equal(original.version, ticket.version);
    const open = card.getByRole('button', { name: '核对改稿' });
    await open.waitFor();
    await snap('proposal');
    await open.click();
    await dialog.locator('.ae-added').first().waitFor();
    await snap('ai-diff');
    await btn('稍后处理').click();
    assert.equal((await get('/articles/' + id)).version, original.version);
    await page.reload();
    await open.click();
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/reviews/' + ticket.id + '/apply') && r.request().method() === 'POST'),
      btn('确认保存').click()
    ]);
    const applied = await data(response);
    assert.equal(applied.state, 'APPLIED');
    assert.equal(applied.articleId, id);
    await btn('完成').click();
    await dialog.waitFor({ state:'hidden' });
    const revised = await get('/articles/' + id);
    assert.equal(revised.version, original.version + 1);
    assert.equal(revised.slug, original.slug);
    assert(revised.bodyMarkdown.includes('小邮筒'));
    assert(revised.bodyMarkdown.includes(original.bodyMarkdown));
    await page.reload();
  } else {
    assert.equal(ticket.state, 'APPLIED');
  }
  const edit = card.getByRole('link', { name: '打开编辑器' });
  assert.equal(await edit.getAttribute('href'), '/admin/articles/' + id);
  assert.equal(await card.getByRole('button').count(), 0);
  assert.equal((await get(path)).reviews.find(t => t.id === ticket.id).state, 'APPLIED');
  console.log('已核对旧版会话与改稿状态', conversationId, ticket.id, id);
  await btn('新对话').click();
  await page.locator('.ai-layout[data-empty="true"]').waitFor();
}
async function checkPublication(restored) {
  const id = restored.id;
  const article = '/articles/' + id;
  const published = await call(article + '/publish', { version: restored.version });
  assert.equal(published.visibility, 'PRIVATE');
  const dates = await propose('update_article', {
    articleId: id, version: published.version, publishedDate: '2024-07-20', visibility: 'PUBLIC'
  });
  await commit(dates);
  const visible = await get(article);
  assert.equal(visible.visibility, 'PUBLIC');
  assert.equal(visible.contentDate, null);
  assert.equal(visible.slug, restored.slug);
  assert.equal(new Intl.DateTimeFormat('sv-SE', { timeZone:'Asia/Shanghai' }).format(new Date(visible.publishedAt)), '2024-07-20');

  const asset = await ctx.request.get('/assets/stamps.webp');
  assert.equal(asset.status(), 200);
  const buffer = await asset.body();
  const upload = async name => data(await ctx.request.post(api + '/media', {
    headers, multipart: { file: { name: name + id + '.webp', mimeType: 'image/webp', buffer } }
  }));
  const image = await upload('邮票-');
  assert.equal(image.visibility, 'PRIVATE');
  const picture = await propose('insert_image', {
    articleId: id, version: visible.version, mediaId: image.id, alt: '冬日邮票', afterText: '早晨出门时，邮筒上积了一层薄雪。'
  });
  assert.deepEqual(picture.expose.map(f => f.id), [image.id]);
  const guest = await browser.newContext({ baseURL: base });
  try {
    const unauthorised = await post(reviewPath(picture) + '/apply', { version: visible.version, publicMedia: [] });
    assert.equal(unauthorised.status(), 409);
    assert.equal((await get(article)).version, visible.version);
    assert.equal((await guest.request.get('/media/' + image.id)).status(), 404);
    await commit(picture, [image.id]);
    assert.equal((await guest.request.get('/media/' + image.id)).status(), 200);
    const illustrated = await get(article);
    assert(illustrated.bodyMarkdown.includes('![冬日邮票](/media/' + image.id + '#image)'));
    assert.equal((await guest.request.get('/api/v1/articles/' + visible.slug)).status(), 200);
    await editor(illustrated, 'image');

    const extra = await upload('私密-');
    const hiddenProposal = await propose('update_article', {
      articleId: id, version: illustrated.version, title: illustrated.title + ' · 图文', visibility: 'PRIVATE',
      bodyMarkdown: '新的第一段。\n\n![冬日来信](/media/' + extra.id + '#image)\n\n保留这句话。'
    });
    assert.deepEqual(hiddenProposal.expose, []);
    await commit(hiddenProposal);
    const hidden = await get(article);
    assert.equal(hidden.visibility, 'PRIVATE');
    assert.equal(hidden.title, illustrated.title + ' · 图文');
    assert.equal(hidden.bodyMarkdown, hiddenProposal.after.bodyMarkdown);
    assert.equal((await guest.request.get('/api/v1/articles/' + visible.slug)).status(), 404);
    assert.equal((await guest.request.get('/media/' + extra.id)).status(), 404);
    await editor(hidden, 'private-edit');
    console.log('已核对旧版改稿的日期、可见性与私有配图授权', id, image.id, extra.id);
  } finally { await guest.close(); }
}
try {
  await page.goto('/admin/');
  await page.getByLabel('站主账号').fill(username);
  await page.getByLabel('密码',{exact:true}).fill(password);
  await btn('登录写作台').click();
  await page.getByRole('link',{name:'聊聊想法'}).waitFor();
  await page.getByRole('radio',{name:'雪天',exact:true}).check();
  await page.getByRole('link',{name:'聊聊想法'}).click();
  await text.waitFor();
  await page.locator('.ai-model-trigger[data-selection="follow"]').waitFor();
  await snap('chat');
  assert.equal(await page.locator('.ai-composer').getByRole('button').count(), 2);
  assert.equal(await page.locator('.ai-modes, .ai-starters, .ae-ticket, .ae-dialog[open]').count(), 0);
  if (chat) await legacyTicket(chat);
  else if (process.env.STUDIO_LEGACY_REVIEW === 'yes') await legacyTicket(await legacyConversation());
  else console.log('未指定旧会话，本轮仅测试旧版审稿 API 与文章编辑器回读。');

  // 新聊天自动执行由 studio-agent.mjs 验收。旧版服务仍需支持确认、放弃和版本保护。
  const title = '十二月的慢信 · ' + randomUUID().slice(0, 5);
  const initial = await propose('create_draft', { title, bodyMarkdown: '早晨出门时，邮筒上积了一层薄雪。\n\n我把信装进口袋。' });
  const created = await commit(initial);
  const id = created.articleId;
  assert.equal((await commit(initial)).articleId, id);
  const article = '/articles/' + id;
  const draft = await get(article);
  assert.equal(draft.visibility, 'PRIVATE');
  assert.equal(draft.status, 'DRAFT');
  assert.equal(draft.version, 0);
  await editor(draft, 'draft');
  const discarded = await propose('update_article', { articleId: id, version: draft.version, title: title + '（暂存）' });
  assert.equal((await data(await ctx.request.delete(api + reviewPath(discarded), { headers }))).state, 'DISMISSED');
  assert.equal((await post(reviewPath(discarded) + '/apply', { version: draft.version })).status(), 409);
  const edit = await propose('update_article', {
    articleId: id, version: draft.version, contentDate: '2026-07-20', tags: ['北京', '冬天'],
    findText: '我把信装进口袋。', replaceWith: '我把信投进红色的邮筒，听见一声轻响。'
  });
  assert.equal((await get(article)).version, draft.version);
  assert.equal((await get(reviewPath(edit))).after.bodyMarkdown, edit.after.bodyMarkdown);
  assert.equal((await post(reviewPath(edit) + '/apply', { version: draft.version + 1 })).status(), 409);
  await commit(edit);
  const newer = await get(article);
  assert.equal(newer.version, 1);
  assert.equal(newer.title, title);
  assert.equal(newer.bodyMarkdown, edit.after.bodyMarkdown);
  assert.deepEqual(newer.tags, ['北京', '冬天']);
  assert.equal(newer.contentDate, '2026-07-20');
  await page.getByRole('radio', { name: '晴天', exact: true }).check();
  await page.setViewportSize({ width:390, height:844 });
  await editor(newer, 'edit');
  const restore = await propose('restore_article', { articleId: id, version: newer.version, restoreVersion: draft.version });
  await commit(restore);
  const restored = await get(article);
  assert.equal(restored.bodyMarkdown, draft.bodyMarkdown);
  assert.equal(restored.version, 2);
  assert.equal(restored.contentDate, null);
  await editor(restored, 'restore');
  await page.setViewportSize({ width:1280, height:900 });
  if (process.env.STUDIO_EDITOR_PUBLISH_TEST === 'yes') await checkPublication(restored);
  await page.goto('/admin/ai');
  await text.waitFor();
  await page.setViewportSize({ width:320, height:720 });
  await snap('narrow');
  assert.deepEqual(errors, []);
  console.log('已核对草稿创建、放弃、版本冲突、恢复与编辑器回读', id, '0→1→2');
} catch(e) {
  await page.screenshot({path:join(QA_OUT||'.','editor-failed.png'),animations:'disabled'});
  console.error(errors,await dialog.locator('.ae-error').textContent({timeout:500}).catch(()=>''));
  throw e;
} finally { await browser.close(); }
