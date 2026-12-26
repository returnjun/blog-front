import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const env = process.env;
const base = new URL(env.BLOG_PREVIEW_URL);
const username = env.STUDIO_QA_USERNAME || env.PERSONAL_SITE_ADMIN_USERNAME;
const password = env.STUDIO_QA_PASSWORD || env.PERSONAL_SITE_ADMIN_PASSWORD;
if (env.STUDIO_EDITOR_ISOLATED !== 'yes' || base.hostname !== '127.0.0.1' || !base.port ||
    ['5173', '8091'].includes(base.port) || !username || !password) {
  throw Error('此验收会发布测试文章，请指定本机隔离环境及测试站主账户。');
}
if (env.QA_OUT) await mkdir(env.QA_OUT, { recursive: true });
const { chromium } = createRequire(import.meta.url)(env.BLOG_PLAYWRIGHT_MODULE || env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: env.BLOG_CHROME_EXECUTABLE || env.BROWSER_EXECUTABLE });
const desktop = { width: 1366, height: 1050 };
const options = { baseURL: base.origin, viewport: desktop, locale: 'zh-CN' };
const owner = await browser.newContext(options);
const guest = await browser.newContext(options);
const page = await owner.newPage();
const errors = [], writes = [];
const admin = '/api/v1/admin/articles';
const headers = { 'X-Blog-Request': '1' };
const slug = 'seo-qa-' + Date.now();
const panel = page.locator('.sc-seo[data-ready="true"]');
const input = name => page.locator('#sc-seo-' + name);
const button = name => page.getByRole('button', { name, exact: true });
const saveSeo = button('单独保存 SEO');
const noIndex = input('noIndex');
const meta = { title: '平阴的雪夜与一封信', description: '从夜色中的红邮筒说起。', coverAlt: '白雪覆盖的红邮筒', noIndex: true };
page.setDefaultTimeout(18000);
page.on('pageerror', error => errors.push(error.message));
page.on('request', request => {
  const path = new URL(request.url()).pathname;
  if (path.startsWith(admin) && request.method() !== 'GET') writes.push(request.method() + ' ' + path);
});
async function read(response) {
  const body = await response.json();
  assert.equal(response.status(), 200, JSON.stringify(body));
  assert.equal(body.code, '0000', body.info);
  return body.data;
}
const responseFor = (method, suffix) => page.waitForResponse(r => r.request().method() === method &&
  new URL(r.url()).pathname.endsWith(suffix));
async function submit(control, method, suffix) {
  const [response] = await Promise.all([responseFor(method, suffix), control.click()]);
  return read(response);
}
async function capture(label) {
  await page.evaluate(() => document.fonts.ready);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label + ' 横向溢出');
  if (env.QA_OUT) await panel.screenshot({ path: join(env.QA_OUT, 'studio-seo-' + label + '.png'), animations: 'disabled' });
}
async function markdown(text) {
  await button('Markdown 源码').click();
  await page.locator('#sc-bodyMarkdown').fill(text);
  await button('写作').click();
}
try {
  const session = await read(await owner.request.post('/api/v1/admin/session', { headers, data: { username, password } }));
  assert.equal(session.username, username);
  await page.goto('/admin/articles/new');
  await page.locator('#sc-title').fill('雪停后寄出一封信');
  await page.locator('#sc-slug').fill(slug);
  await page.locator('#sc-visibility').selectOption('PUBLIC');
  await markdown('## 夜色\n\n窗外飘起了雪。');
  await panel.locator('summary').click();
  assert.equal(await noIndex.isChecked(), false);
  assert.equal(await panel.locator('.sc-seo-card p').innerText(), '夜色 窗外飘起了雪。');
  await page.locator('#sc-summary').fill('邮筒披上了白色的外衣。');
  assert.equal(await panel.locator('.sc-seo-card p').innerText(), '邮筒披上了白色的外衣。');
  await input('title').fill('雪'.repeat(121));
  await page.locator('[data-action=publish]').click();
  await panel.getByRole('alert').filter({ hasText: '120' }).waitFor();
  assert.deepEqual(writes, []);
  for (const key of ['title', 'description', 'coverAlt']) await input(key).fill(meta[key]);
  await noIndex.check();
  assert((await panel.locator('.sc-seo-card strong').innerText()).startsWith(meta.title));
  assert.equal(await panel.locator('.sc-seo-card p').innerText(), meta.description);
  const record = await submit(page.locator('[data-action=publish]'), 'POST', '/publish');
  const endpoint = admin + '/' + record.id;
  const seo = endpoint + '/seo';
  const getSeo = async () => read(await owner.request.get(seo));
  const publicArticle = async () => read(await guest.request.get('/api/v1/articles/' + slug));
  assert.deepEqual(writes, ['POST ' + admin, 'PUT ' + seo, 'POST ' + endpoint + '/publish']);
  assert.equal(record.status, 'PUBLISHED');
  assert.deepEqual(await getSeo(), { ...meta, version: 1 });
  const published = await publicArticle();
  assert.equal(published.title, '雪停后寄出一封信');
  assert.deepEqual(published.seo, meta);
  console.log('首次发表前已保存 SEO', record.id, slug, published.seo);

  await page.reload();
  await panel.locator('summary').click();
  assert.equal(await input('title').inputValue(), meta.title);
  assert(await noIndex.isChecked());
  assert.equal(await panel.locator('a').getAttribute('href'), '/admin/ai?seoArticle=' + record.id);
  await capture('desktop');
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  await page.setViewportSize({ width: 390, height: 844 });
  await capture('mobile');
  await page.setViewportSize(desktop);
  if (env.STUDIO_SEO_AI_UI === 'yes') {
    const sent = [];
    owner.on('request', request => {
      if (request.method() !== 'GET' && new URL(request.url()).pathname.startsWith('/api/v1/admin/ai/')) sent.push(request.method());
    });
    const [chat] = await Promise.all([owner.waitForEvent('page'), panel.locator('a').click()]);
    chat.on('pageerror', error => errors.push(error.message));
    const message = chat.locator('.ai-input');
    const choices = chat.locator('.ai-seo-prompts button');
    await choices.first().waitFor();
    assert.deepEqual(await choices.evaluateAll(list => list.map(el => el.dataset.tool)),
      ['read_article_seo', 'audit_article_seo', 'update_article_seo', 'reset_article_seo']);
    for (const choice of await choices.all()) {
      await choice.click();
      const prompt = await message.inputValue();
      assert.equal(prompt, await choice.getAttribute('title'));
      assert(prompt.includes('#' + record.id) && prompt.includes('SEO'));
    }
    if (env.QA_OUT) await chat.screenshot({ path: join(env.QA_OUT, 'studio-seo-ai.png'), animations: 'disabled' });
    await message.fill('正在写的消息');
    await choices.first().click();
    assert.equal(await message.inputValue(), '正在写的消息');
    assert.deepEqual(sent, []);
    await chat.close();
    console.log('四个 AI 提示均可预填，保留已有输入，未自动发出任务。');
  }

  // 从另一请求更新服务器版本，验证冲突时只合并本地已修改的字段。
  const external = async description => read(await owner.request.put(seo, { headers, data: { ...await getSeo(), description } }));
  await input('title').fill('雪夜邮筒');
  await page.locator('.sc-back').click();
  await page.getByRole('dialog').filter({ hasText: '未保存的 SEO' }).getByRole('button', { name: '继续编辑' }).click();
  assert.equal(await input('title').inputValue(), '雪夜邮筒');
  const remote = await external('傍晚，第一片雪花落在邮筒上。');
  const [conflict] = await Promise.all([responseFor('PUT', seo), saveSeo.click()]);
  assert.equal(conflict.status(), 409);
  await panel.locator('.sc-seo-conflict').filter({ hasText: remote.description }).waitFor();
  await button('保留本页修改').click();
  assert.equal(await input('title').inputValue(), '雪夜邮筒');
  assert.equal(await input('description').inputValue(), remote.description);
  const merged = await submit(saveSeo, 'PUT', seo);
  assert.deepEqual(merged, { ...remote, title: '雪夜邮筒', version: remote.version + 1 });
  assert.equal((await read(await owner.request.get(endpoint))).version, record.version);

  // 其他标签页更新 SEO 后，普通正文保存不应写回旧版本。
  const revised = await external('第二场雪落在家乡。');
  await page.locator('#sc-summary').fill('第二场雪。');
  await submit(page.locator('[data-action=save]'), 'PUT', endpoint);
  await page.locator('[data-action=save]:enabled').waitFor();
  assert.deepEqual(await getSeo(), revised);
  await button('重新读取').click();
  await page.waitForFunction(value => document.querySelector('#sc-seo-description').value === value, revised.description);
  await button('恢复自动文案').click();
  assert(await noIndex.isChecked());
  assert.equal(await panel.locator('.sc-seo-card p').innerText(), '第二场雪。');
  await noIndex.uncheck();
  const reset = await submit(saveSeo, 'PUT', seo);
  assert.deepEqual(reset, { title: '', description: '', coverAlt: '', noIndex: false, version: revised.version + 1 });
  assert.equal((await publicArticle()).seo, null);
  await panel.locator('summary').filter({ hasText: '自动' }).waitFor();
  console.log('冲突合并、独立版本、恢复自动通过', merged.version, reset.version);

  const [aboutResponse] = await Promise.all([responseFor('GET', admin + '/about'), page.goto('/admin/about')]);
  const about = await read(aboutResponse);
  await panel.locator('summary').click();
  assert((await panel.locator('.sc-seo-card small').innerText()).endsWith('/about'));
  if (!about) {
    await page.locator('#sc-title').fill('关于我');
    await page.locator('#sc-visibility').selectOption('PRIVATE');
    await markdown('你好，我是春日部邮局的作者。');
    await input('title').fill('关于邮局的作者');
    const [draft, saved] = await Promise.all([submit(page.locator('[data-action=save]'), 'POST', admin), responseFor('PUT', '/seo')]);
    assert.equal(draft.status, 'DRAFT');
    assert.equal(draft.visibility, 'PRIVATE');
    assert.equal((await read(saved)).title, '关于邮局的作者');
    assert.equal((await read(await owner.request.get(admin + '/' + draft.id + '/seo'))).title, '关于邮局的作者');
    console.log('关于我私密草稿', draft.id);
  } else {
    const settings = await read(await owner.request.get(admin + '/' + about.id + '/seo'));
    assert.equal(await input('title').inputValue(), settings.title);
    assert.equal(await noIndex.isChecked(), settings.noIndex);
    console.log('已有关于我页面，仅读取', about.id);
  }
  assert.deepEqual(errors, []);
  console.log('写作台 SEO 验收完成');
} finally {
  await browser.close();
}
