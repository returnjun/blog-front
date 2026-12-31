import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { siteDateFormatter } from '../public/dates.js';

const { BLOG_PREVIEW_URL: baseURL, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  STUDIO_EDITOR_ISOLATED, BLOG_PLAYWRIGHT_MODULE, BLOG_CHROME_EXECUTABLE, PLAYWRIGHT_PATH,
  BROWSER_EXECUTABLE, QA_OUT } = process.env;
if (baseURL !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password || STUDIO_EDITOR_ISOLATED !== 'yes') {
  throw Error('只允许在隔离验收站点创建和发布作品、工具');
}
const { chromium } = createRequire(import.meta.url)(BLOG_PLAYWRIGHT_MODULE || PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BLOG_CHROME_EXECUTABLE || BROWSER_EXECUTABLE });
const desktop = { width: 1440, height: 1040 };
const options = { baseURL, locale: 'zh-CN', timezoneId: 'America/Los_Angeles', viewport: desktop, reducedMotion: 'reduce' };
const page = await browser.newPage(options);
const reader = await browser.newPage(options);
const errors = [], messages = [], writes = [];
for (const tab of [page, reader]) {
  tab.setDefaultTimeout(12000);
  tab.on('pageerror', error => errors.push(error.message));
}
page.on('request', request => {
  if (request.method() === 'POST' && request.url().includes('/ai/')) messages.push(request.url());
  if (!['GET', 'HEAD'].includes(request.method())) writes.push(new URL(request.url()).pathname);
});
const api = '/api/v1';
const field = name => page.locator('#sc-' + name);
const time = field('publicationTime');
const button = name => page.locator('.sc-actions [data-action="' + name + '"]');
const capture = async (target, name) => {
  if (QA_OUT) await target.screenshot({ path: join(QA_OUT, 'showcase-' + name + '.png'), animations: 'disabled' });
};
async function success(response) {
  const body = await response.json();
  assert.equal(response.status(), 200, body.info);
  assert.equal(body.code, '0000', body.info);
  return body.data;
}
async function admin(url, data, method = data ? 'POST' : 'GET') {
  return success(await page.request.fetch(api + '/admin' + url, { method, headers: { 'X-Blog-Request': '1' }, data }));
}
async function guest(url) { return success(await reader.request.get(api + url)); }
async function submit(action, endpoint, method = 'POST') {
  const pending = page.waitForResponse(r => new URL(r.url()).pathname === api + '/admin' + endpoint && r.request().method() === method);
  await button(action).click();
  if (['offline', 'trash'].includes(action)) await page.locator('.sf-dialog[open] .sf-confirm').click();
  const response = await pending;
  const saved = await success(response);
  await page.locator('.sc-saved-state').filter({ hasText: '版本 ' + saved.version + ' · 已保存' }).waitFor();
  return { saved, payload: response.request().postDataJSON() };
}
async function fits() {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '写作台横向溢出');
}
async function home() {
  const visible = (await guest('/tools?page=1&size=2')).items;
  await reader.goto('/');
  await reader.locator('.home-pocket :is(.pocket-tools,.pocket-empty)').waitFor();
  const cards = reader.locator('.home-pocket .pocket-tools a');
  assert.deepEqual(await cards.locator('strong').allTextContents(), visible.map(tool => tool.name));
  const direct = ['/tools/focus', '/tools/future-letter'];
  assert.deepEqual(await cards.evaluateAll(links => links.map(a => a.getAttribute('href'))),
    visible.map(tool => direct.includes(tool.entryUrl) ? tool.entryUrl : '/catalog/tools/' + tool.slug));
  return visible;
}
async function exercise(section, zone) {
  const project = section === 'projects';
  const kind = project ? 'project' : 'tool';
  const noun = project ? '作品' : '工具';
  const slug = kind + '-time-' + randomUUID().slice(0, 8);
  const name = (project ? '北斗观测笔记' : '星图指南') + ' · ' + slug.slice(-4);
  const folder = '/' + section;
  const path = (project ? '/projects/' : '/catalog/tools/') + slug;
  await page.goto('/admin' + folder + '/new');
  await field('name').fill(name);
  await field('slug').fill(slug);
  if (project) {
    await field('summary').fill('记录北斗七星一年中的位置变化。');
    await field('bodyMarkdown').fill('## 春夜\n\n斗柄指东。');
    await field('techStack').fill('Java\nMySQL');
  } else {
    await field('description').fill('从星图中辨认北斗七星。');
    await field('entryUrl').fill('/articles');
    await field('visibility').selectOption('PUBLIC');
  }
  await time.fill('2099-12-31T16:11:55');
  assert.equal(await time.getAttribute('aria-invalid'), 'true');
  assert.equal(await button('schedule').count(), 0);
  assert.match(await page.locator('#sc-publication-help').innerText(), /不能晚于现在/);
  await time.fill('2024-05-07T00:18:26');
  const { saved: draft } = await submit('save', folder);
  const url = folder + '/' + draft.id;
  const transition = async action => (await submit(action, url + '/' + action)).saved;
  assert.equal(Date.parse(draft.draftPublishedAt), Date.parse('2024-05-06T16:18:26Z'));
  assert.equal(draft.publishedAt ?? null, null);
  await page.reload();
  assert.equal(await time.inputValue(), '2024-05-07T00:18:26');
  await time.click();
  await page.locator('.postal-calendar[open] .pc-clear').click();
  const cleared = await submit('save', url, 'PUT');
  assert.equal(cleared.payload.publicationTime, '');
  assert.equal(cleared.saved.draftPublishedAt ?? null, null);
  if (project) {
    await time.fill('2024-05-07T00:18:26');
    await submit('save', url, 'PUT');
  }
  const published = await transition('publish');
  assert.equal(published.status, 'PUBLISHED');
  assert.equal(published.draftPublishedAt ?? null, null);
  if (project) assert.equal(published.publishedAt, draft.draftPublishedAt);
  else assert(Math.abs(Date.now() - Date.parse(published.publishedAt)) < 30000);
  assert.equal(await time.evaluate(input => input.required), true);
  await time.fill('');
  assert.equal(await time.getAttribute('aria-invalid'), 'true');
  await time.fill('2024-04-06T00:09:13');
  const { saved: edited, payload } = await submit('save', url, 'PUT');
  assert.equal(Date.parse(edited.publishedAt), Date.parse('2024-04-05T16:09:13Z'));
  assert.equal((await guest(folder + '/' + slug)).publishedAt, edited.publishedAt);
  await capture(page, section + '-editor');
  await page.setViewportSize({ width: 320, height: 800 });
  await time.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await fits();
  await capture(page, section + '-mobile');
  await page.setViewportSize(desktop);
  const precise = await admin(url, { ...payload, version: edited.version, publicationTime: '2024-04-06T00:09:13.123456+08:00' }, 'PUT');
  assert.match(precise.publishedAt, /\.123456Z$/);
  await page.reload();
  assert.equal(await time.inputValue(), '2024-04-06T00:09:13');
  await field('name').fill(name + ' · 修订');
  const renamed = await submit('save', url, 'PUT');
  assert(!Object.hasOwn(renamed.payload, 'publicationTime'));
  assert.equal(renamed.saved.publishedAt, precise.publishedAt);
  assert.equal((await admin(url)).publishedAt, precise.publishedAt);
  const timeText = siteDateFormatter('zh-CN', { dateStyle: 'medium' }, zone).format(new Date(precise.publishedAt));
  const html = await (await reader.request.get(folder)).text();
  assert.ok(html.includes('href="' + path + '"') && html.includes('datetime="' + precise.publishedAt + '"'));
  await reader.goto(folder);
  const row = reader.locator('.cat-card').filter({ has: reader.locator('h2 a[href="' + path + '"]') });
  assert.equal(await row.locator('time').getAttribute('datetime'), precise.publishedAt);
  await capture(row, section + '-card');
  await row.locator('h2 a').click();
  const visibleTime = reader.locator('.cat-letter-head time');
  assert.equal(await visibleTime.getAttribute('datetime'), precise.publishedAt);
  assert.equal(await visibleTime.innerText(), timeText);
  await capture(reader.locator('.cat-letter-head'), section + '-public');
  if (!project) {
    assert.equal((await home())[0].id, draft.id);
    await field('visibility').selectOption('PRIVATE');
    await submit('save', url, 'PUT');
    assert(!(await home()).some(t => t.id === draft.id));
    assert(!(await (await reader.request.get(folder)).text()).includes(slug));
    await field('visibility').selectOption('PUBLIC');
    await submit('save', url, 'PUT');
  }
  for (const action of ['offline', 'publish', 'trash', 'restore']) {
    assert.equal((await transition(action)).publishedAt, precise.publishedAt);
  }
  await page.goto('/admin' + folder);
  const entry = page.locator('.sc-row').filter({ hasText: name });
  assert.equal(await entry.locator('time').getAttribute('datetime'), precise.publishedAt);
  await capture(page, section + '-list');
  await entry.locator('[href="/admin/ai?' + kind + 'Id=' + draft.id + '"]').click();
  const group = page.locator('.ai-' + kind + '-prompts');
  await group.waitFor();
  await page.locator('.ai-input:enabled').waitFor();
  await group.locator('button[title*="的发布时间改为"]').click();
  assert.equal(await page.locator('.ai-input').inputValue(), '把' + noun + ' #' + draft.id + ' 的发布时间改为「」。');
  await capture(page, section + '-ai');
  await page.setViewportSize({ width: 360, height: 820 });
  await fits();
  await capture(page, section + '-ai-mobile');
  await page.locator('.ai-input').fill('');
  await page.setViewportSize(desktop);
  await page.goto('/admin' + url);
  await transition('trash');
  console.log(noun, draft.id, '首发', published.publishedAt, '补录', edited.publishedAt, '其他修改保留', precise.publishedAt, '访客看到', timeText);
}
// 有真实历史会话的站点可单独回归跳转和草稿保护，不发送任何消息或更改内容。
async function navigation() {
  const [prior] = await admin('/ai/conversations');
  assert(prior, '请在已有历史对话的隔离环境运行导航验收');
  const oldAddress = '/admin/ai?conversation=' + prior.id;
  const input = page.locator('.ai-input:enabled');
  const previous = '留在原对话的文字';
  await page.goto(oldAddress);
  await page.locator('.ai-messages .ai-message').first().waitFor();
  await input.fill(previous);
  for (const kind of ['project', 'tool']) {
    const address = '/admin/' + kind + 's';
    await page.locator('#studio-nav a[href="' + address + '"]').click();
    const row = page.locator('.sc-row').first();
    await row.locator('.sc-title-link').click();
    await time.waitFor();
    await capture(page, kind + '-header');
    await page.locator('.sc-back').click();
    await row.locator('a[href^="/admin/ai?"]').click();
    const prompts = page.locator('.ai-' + kind + '-prompts');
    await prompts.waitFor();
    assert.equal(await input.inputValue(), '');
    await prompts.locator('button[title*="的发布时间改为"]').click();
    const text = await input.inputValue();
    assert.match(text, /的发布时间改为/);
    await page.setViewportSize({ width: 360, height: 820 });
    await page.waitForFunction(() => {
      const field = document.querySelector('.ai-input');
      return field.scrollHeight <= field.clientHeight + 1;
    });
    await capture(page, kind + '-mobile-prompt');
    await page.setViewportSize(desktop);
    await page.goBack();
    await row.waitFor();
    await page.goForward();
    await prompts.waitFor();
    assert.equal(await input.inputValue(), text);
    await prompts.locator('button').first().click();
    assert.equal(await input.inputValue(), text);
    await input.fill('');
    await page.locator('.ai-history-trigger').click();
    await page.locator('.ai-session[data-focus="open-' + prior.id + '"]').click();
    await page.waitForURL('**' + oldAddress);
    await page.locator('.ai-messages .ai-message').first().waitFor();
    assert.equal(await input.inputValue(), previous);
    assert.equal(await prompts.isVisible(), false);
  }
  assert.deepEqual(writes, [], '导航不应产生写入');
  console.log('作品与工具编辑页、对话提示、手机输入框、浏览器回退与前进、原会话草稿独立恢复通过');
}

try {
  assert.equal((await admin('/session', { username, password })).username, username);
  if (process.argv.includes('--navigation')) await navigation();
  else {
    const zone = (await guest('/settings')).site_timezone;
    const before = await home();
    await exercise('projects', zone);
    await exercise('tools', zone);
    assert.deepEqual(await home(), before);
    assert(!(await (await reader.request.get('/sitemap.xml')).text()).includes('/tools/future-letter'));
    console.log('作品、工具的草稿、首发、清空、补录、精度、上下线、恢复、AI 入口和公开显示验证通过');
  }
  assert.deepEqual(messages, [], '选择提示不应自动发送');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
