import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';

const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, STUDIO_EDITOR_ISOLATED, QA_OUT } = process.env;
if (base !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password || STUDIO_EDITOR_ISOLATED !== 'yes') {
  throw Error('关于我验收只能在隔离环境中运行');
}
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const desktop = { width: 1280, height: 1030 };
const mobile = { width: 390, height: 844 };
const options = { baseURL: base, viewport: desktop, locale: 'zh-CN' };
const owner = await browser.newContext(options);
const guest = await browser.newContext(options);
const page = await owner.newPage();
const reader = await guest.newPage();
const errors = [];
const discussion = [];
const admin = '/api/v1/admin/articles';
for (const tab of [page, reader]) {
  tab.setDefaultTimeout(18000);
  tab.on('pageerror', error => errors.push(error.message));
  tab.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (/\/comments(?:\/|$)/.test(path)) discussion.push(path);
  });
}
const title = '关于我';
const summary = '我想在变化里，做一个家人靠得住的人。';
const intro = '你好，我是春日部邮局的作者。这里收着我写过的代码、读过的书，还有一些舍不得忘记的日常。';
const button = name => page.getByRole('button', { name, exact: true });
const responseFor = (tab, path, method = 'GET') => tab.waitForResponse(r =>
  new URL(r.url()).pathname === path && r.request().method() === method);
async function read(response) {
  const body = await response.json();
  assert.equal(response.status(), 200, body.info);
  assert.equal(body.code, '0000', body.info);
  return body.data;
}
async function capture(tab, label, fullPage = false) {
  await tab.evaluate(async () => { await document.fonts.ready; });
  const width = await tab.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert(width[0] <= width[1] + 1, label + ' 横向溢出 ' + width.join(' / '));
  if (QA_OUT) await tab.screenshot({ path: join(QA_OUT, 'about-' + label + '.png'), fullPage, animations: 'disabled' });
}
async function editor() {
  const [response] = await Promise.all([
    responseFor(page, admin + '/about'), page.goto('/admin/about', { waitUntil: 'domcontentloaded' })
  ]);
  const record = await read(response);
  await page.locator('#sc-title').waitFor();
  assert.equal(await page.locator('#sc-slug').inputValue(), 'about');
  assert.equal(await page.locator('#sc-articleType').inputValue(), 'PAGE');
  assert.equal(await page.locator('.rd-setting').count(), 0);
  return record;
}
async function write(text) {
  await page.locator('#sc-title').fill(title);
  await page.locator('#sc-summary').fill(summary);
  await page.locator('#sc-visibility').selectOption('PUBLIC');
  await button('Markdown 源码').click();
  await page.locator('#sc-bodyMarkdown').fill(text);
  await button('写作').click();
}
async function save(label, method, path) {
  const [response] = await Promise.all([responseFor(page, path, method), button(label).click()]);
  const record = await read(response);
  await page.locator('.sc-saved-state').filter({ hasText: '已保存' }).waitFor();
  return record;
}
async function verifyActivity(response) {
  const stats = await read(response);
  assert.equal(stats.days.length, 30);
  assert.equal(stats.days[0].date, stats.startDate);
  assert.equal(stats.days.at(-1).date, stats.endDate);
  assert.equal(stats.days.reduce((sum, day) => day.count + sum, 0), stats.total);
  assert.equal(stats.days.filter(day => day.count > 0).length, stats.activeDays);
  const cards = reader.locator('.public-activity');
  const dates = cards.locator('.activity-dates button');
  await dates.nth(29).waitFor();
  const cells = await dates.evaluateAll(list => list.map(b => ({
    label: b.getAttribute('aria-label'), ink: [...b.classList].find(c => c.startsWith('ink-')),
    current: b.getAttribute('aria-current')
  })));
  assert.deepEqual(cells, stats.days.map(({ date, count }, i) => {
    assert.equal(Date.parse(date), Date.parse(stats.startDate) + i * 86400000);
    return {
      label: Number(date.slice(5, 7)) + '月' + Number(date.slice(-2)) + '日，' + count + ' 次操作',
      ink: 'ink-' + (!count ? 0 : count === 1 ? 1 : count < 4 ? 2 : count < 8 ? 3 : 4),
      current: i === 29 ? 'date' : null
    };
  }));
  assert.deepEqual((await cards.locator('.activity-totals b').allTextContents()).map(Number), [stats.total, stats.activeDays]);
  return { start: stats.startDate, end: stats.endDate, cells: cells.length, total: stats.total, activeDays: stats.activeDays };
}
async function visit(path, size, closing) {
  await reader.mouse.move(0, 0);
  const [activity] = await Promise.all([
    responseFor(reader, '/api/v1/activity'), reader.goto(path, { waitUntil: 'domcontentloaded' })
  ]);
  const stats = await verifyActivity(activity);
  if (path !== '/') {
    await reader.locator('.cat-markdown').filter({ hasText: closing }).waitFor();
    assert.equal(await reader.locator('.cat-letter h1').innerText(), title);
    assert.equal(await reader.locator('#comments, .rd-thread, .rd-form, [aria-label="文章评论"]').count(), 0);
    if (path === '/about') await capture(reader, 'public-' + size, true);
  } else {
    const area = reader.locator(size === 'desktop' ? '.home-columns' : '.public-activity');
    await area.evaluate(el => el.scrollIntoView({ behavior: 'instant', block: 'center' }));
    await capture(reader, 'home-' + size);
  }
  assert.deepEqual(discussion, []);
  return stats;
}
try {
  const session = await read(await owner.request.post('/api/v1/admin/session', {
    headers: { 'X-Blog-Request': '1' }, data: { username, password }
  }));
  assert.equal(session.username, username);
  let record = await editor();
  const created = !record;
  if (record?.status !== 'PUBLISHED') {
    await write(intro);
    if (!record) {
      record = await save('保存草稿', 'POST', admin);
      assert.equal(record.status, 'DRAFT');
      assert.equal(record.slug, 'about');
      assert.equal(record.bodyMarkdown, intro);
    }
    record = await save(record.status === 'OFFLINE' ? '重新发布' : '发布', 'POST', admin + '/' + record.id + '/publish');
    assert.equal(record.status, 'PUBLISHED');
    assert.equal((await read(await guest.request.get('/api/v1/articles/about'))).bodyMarkdown, intro);
  }
  const before = record;
  const ending = '以后再回头看，我希望自己可以说，那时候能做的事，我都认真做了。';
  const closing = before.bodyMarkdown.includes(ending) ? '等到将来回头看，愿自己少一点遗憾，多一些踏实。' : ending;
  const text = [intro, '在 AGI 时代，我常常问自己，我能为别人做些什么？我还没有完整的答案，只想一直学下去，把新学到的东西用在一个个具体的问题上。',
    '经济环境不太好，日子也有过得吃力的时候。我希望家里人需要帮忙时，自己能站出来，接过他们肩上的一点重量。', closing].join('\n\n');
  await write(text);
  record = await save('保存修改', 'PUT', admin + '/' + record.id);
  assert.equal(record.id, before.id);
  assert(record.version > before.version);
  assert.equal(record.status, 'PUBLISHED');
  const adminRecord = await editor();
  const publicRecord = await read(await guest.request.get('/api/v1/articles/about'));
  for (const article of [adminRecord, publicRecord]) {
    assert.equal(article.slug, 'about');
    assert.equal(article.articleType, 'PAGE');
    assert.equal(article.title, title);
    assert.equal(article.summary, summary);
    assert.equal(article.bodyMarkdown.trim(), text);
  }
  assert.equal(adminRecord.id, record.id);
  assert.equal(adminRecord.version, record.version);
  await button('Markdown 源码').click();
  assert.equal((await page.locator('#sc-bodyMarkdown').inputValue()).trim(), text);
  await button('写作').click();
  const views = {};
  for (const [size, viewport] of Object.entries({ desktop, mobile })) {
    await page.setViewportSize(viewport);
    await reader.setViewportSize(viewport);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await capture(page, 'admin-' + size, size === 'mobile');
    for (const path of ['/about', '/articles/about', '/']) views[size + path] = await visit(path, size, closing);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(discussion, []);
  console.log(JSON.stringify({ created, id: record.id, status: record.status, version: record.version, discussion, views }));
} finally {
  await browser.close();
}
