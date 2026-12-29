import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, STUDIO_EDITOR_ISOLATED, QA_OUT } = process.env;
if (base !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password || STUDIO_EDITOR_ISOLATED !== 'yes') {
  throw Error('只允许在隔离验收站点发布测试文章');
}
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
try {
  // 北京时间的午夜在洛杉矶是前一天，能识别错误地使用浏览器本地时间的实现。
  const desktop = { width: 1440, height: 1120 };
  const options = { baseURL: base, locale: 'zh-CN', timezoneId: 'America/Los_Angeles', viewport: desktop };
  const studio = await browser.newContext(options);
  const guest = await browser.newContext(options);
  const page = await studio.newPage();
  const reader = await guest.newPage();
  const writes = [], errors = [];
  for (const tab of [page, reader]) {
    tab.setDefaultTimeout(12000);
    tab.on('pageerror', error => errors.push(error.message));
  }
  const prefix = '/api/v1/admin';
  const path = request => new URL(request.url()).pathname;
  page.on('request', request => {
    if (path(request).startsWith(prefix + '/articles') && request.method() !== 'GET') {
      writes.push(request.method() + ' ' + path(request).slice(prefix.length));
    }
  });
  async function read(response) {
    const body = await response.json();
    assert.equal(response.status(), 200, body.info);
    assert.equal(body.code, '0000');
    return body.data;
  }
  const admin = async (url, data) => read(await studio.request.fetch(prefix + url, {
    method: data ? 'POST' : 'GET', headers: { 'X-Blog-Request': '1' }, data
  }));
  const guestArticle = async slug => read(await guest.request.get('/api/v1/articles/' + slug));
  const capture = async (target, label) => {
    if (QA_OUT) await target.screenshot({ path: join(QA_OUT, 'publication-' + label + '.png'), animations: 'disabled' });
  };
  const button = name => page.getByRole('button', { name, exact: true });
  const time = page.locator('#sc-publicationTime');
  const date = page.locator('#sc-contentDate');
  const toast = page.locator('.sf-toast[data-tone="success"]');
  const saveBy = async (method, url, act) => {
    const [response] = await Promise.all([
      page.waitForResponse(r => path(r) === prefix + url && r.request().method() === method),
      act()
    ]);
    const saved = await read(response);
    if (!url.endsWith('/autosave')) await toast.waitFor();
    return saved;
  };
  const instant = (iso, beijing) => assert.equal(Date.parse(iso), Date.parse(beijing + '+08:00'), '应保留北京时间的年月日和秒');
  async function dates(scope, expected, recorded) {
    const times = scope.locator('.cat-letter-head .cat-meta time');
    await times.nth(1).waitFor();
    assert.deepEqual(await times.allInnerTexts(), ['2026年5月7日', '记录于 ' + recorded]);
    instant(await times.first().getAttribute('datetime'), expected);
  }
  async function fieldFits() {
    await time.evaluate(input => input.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const bounds = await time.boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width + 1);
    assert(bounds.y > 0 && bounds.y + bounds.height < (await page.locator('.sc-savebar').boundingBox()).y);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }

  assert.equal((await admin('/session', { username, password })).username, username);
  const key = randomUUID().slice(0, 8);
  const recorded = '2026-05-01', editedTime = '2026-05-07T00:18:26';
  const first = await admin('/articles', {
    title: '寄往五月的明信片', slug: 'postcard-in-may-' + key, articleType: 'LIFE', visibility: 'PUBLIC',
    summary: '我在公园的长椅上写了一张明信片，过了几天才把它寄出去。',
    bodyMarkdown: '五月的第一天，槐花开了。沿着小路往前走，一路都能闻到淡淡的甜味。\n\n'
      + '我在长椅上摊开明信片，刚写下日期，一朵小白花就落在了纸上。\n\n'
      + '回家后，那张明信片一直夹在书里。直到六天后的清晨，我才想起把它投进街角的邮筒。',
    tags: ['明信片', '五月'], contentDate: recorded
  });
  const endpoint = '/articles/' + first.id;
  const original = await admin(endpoint + '/publish', { version: first.version });
  await page.goto('/admin' + endpoint);
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  await time.waitFor();
  assert.equal(await time.getAttribute('type'), 'datetime-local');
  assert.equal(await time.getAttribute('step'), '1');
  assert.equal(await time.inputValue(), new Date(Date.parse(original.publishedAt) + 8 * 3600000)
    .toISOString().slice(0, 19).replace(/:00$/, ''));
  const calendar = page.locator('.postal-calendar[open]');
  await date.click();
  await calendar.locator('.pc-clear').click();
  assert.equal(await date.inputValue(), '');
  await date.fill(recorded);
  await time.click();
  assert.equal(await calendar.locator('.pc-clear').count(), 0);
  await calendar.locator('.pc-heading').click();
  await calendar.locator('.pc-year').fill('2026');
  await calendar.locator('.pc-months button').nth(4).click();
  await calendar.locator('[data-date="2026-05-07"]').click();
  for (const [i, part] of ['00', '18', '26'].entries()) {
    await calendar.locator('.pc-clock select').nth(i).selectOption(part);
  }
  await capture(calendar, 'datetime');
  await calendar.locator('.pc-done').click();
  assert.equal(await time.inputValue(), editedTime);
  assert.equal(await date.inputValue(), recorded);
  await time.click();
  await page.keyboard.press('Shift+PageDown');
  assert.equal(await calendar.locator('.pc-grid [aria-pressed=true]').getAttribute('data-date'), '2027-05-07');
  await calendar.locator('.pc-done').click();
  assert.equal(await time.inputValue(), '2027-05-07T00:18:26');
  await time.click();
  await page.keyboard.press('Shift+PageUp');
  await calendar.locator('.pc-done').click();
  assert.equal(await time.inputValue(), editedTime);
  await time.blur();
  await capture(page, 'editor');
  await button('预览整篇').click();
  const preview = page.locator('dialog.sc-article-preview[open]');
  await dates(preview, editedTime, recorded);
  await capture(preview.locator('.cat-letter-head'), 'preview');
  await page.keyboard.press('Escape');
  await preview.waitFor({ state: 'hidden' });
  assert.deepEqual(writes, []);
  assert.equal((await guestArticle(original.slug)).publishedAt, original.publishedAt);
  const updated = await saveBy('PUT', endpoint, () => button('保存修改').click());
  assert.equal(updated.version, original.version + 1);
  instant(updated.publishedAt, editedTime);
  assert.equal(updated.contentDate, recorded);
  assert.equal(updated.bodyMarkdown, original.bodyMarkdown);
  assert.deepEqual(writes, ['PUT ' + endpoint]);
  const publicArticle = await guestArticle(original.slug);
  assert.equal(publicArticle.publishedAt, updated.publishedAt);
  assert.equal(publicArticle.contentDate, recorded);
  await reader.goto('/articles/' + original.slug);
  await dates(reader, editedTime, recorded);
  await capture(reader.locator('.cat-letter-head'), 'reader');
  console.log('已发布文章', first.id, '预览无写入，保存 HTTP 200，访客', publicArticle.publishedAt, '记录于', recorded);

  await page.reload();
  assert.equal(await time.inputValue(), editedTime);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('radio', { name: '晴天', exact: true }).check();
  await fieldFits();
  await capture(page, 'mobile');
  await page.setViewportSize({ width: 320, height: 740 });
  await fieldFits();
  await time.click();
  assert.ok(await calendar.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
  await capture(calendar, 'datetime-320');
  await calendar.locator('.pc-next').click();
  await page.keyboard.press('Escape');
  await calendar.waitFor({ state: 'detached' });
  assert.equal(await time.inputValue(), editedTime);
  await page.setViewportSize(desktop);
  await time.fill('');
  await button('保存修改').click();
  assert(await time.evaluate(input => input.validity.valueMissing));
  assert.deepEqual(writes, ['PUT ' + endpoint]);
  const now = Date.now();
  await button('设为现在').click();
  const picked = Date.parse(await time.inputValue() + '+08:00');
  assert(picked >= now - 1000 && picked <= Date.now());
  assert(await time.evaluate(input => input.validity.valid));
  await time.fill('2099-05-07T12:18:30');
  await button('定时发布').click();
  await button('继续编辑').click();
  assert(await time.evaluate(input => input.validity.valid));
  assert.equal((await admin(endpoint)).version, updated.version);
  assert.deepEqual(writes, ['PUT ' + endpoint]);
  await time.fill(editedTime);
  await page.locator('#sc-title').fill('五月的明信片，写给春天');
  const renamed = await saveBy('PUT', endpoint, () => button('保存修改').click());
  assert.equal(renamed.publishedAt, updated.publishedAt);
  assert.equal(renamed.contentDate, recorded);
  console.log('刷新与窄屏回显正确，取消预约不下线，仅改标题保留发布时间');

  const draftTime = '2026-05-08T19:33:28', finalTime = '2026-05-09T00:36:19';
  await page.goto('/admin/articles/new');
  await time.waitFor();
  assert.equal(await time.inputValue(), '');
  await page.locator('#sc-title').fill('第二张明信片');
  await page.locator('#sc-slug').fill('second-postcard-' + key);
  await page.locator('#sc-visibility').selectOption('PUBLIC');
  await button('Markdown 源码').click();
  await page.locator('#sc-bodyMarkdown').fill('一周以后，收到了从远方寄来的回信。');
  await time.fill(draftTime);
  const draft = await saveBy('POST', '/articles', () => button('保存草稿').click());
  assert.equal(draft.status, 'DRAFT');
  assert(draft.publishedAt == null);
  instant(draft.draftPublishedAt, draftTime);
  const draftPath = '/articles/' + draft.id;
  await page.waitForURL('**/admin' + draftPath);
  await page.reload();
  assert.equal(await time.inputValue(), draftTime);
  const autosave = value => saveBy('PUT', draftPath + '/autosave', () => time.fill(value));
  const cleared = await autosave('');
  assert(cleared.draftPublishedAt == null);
  await page.reload();
  assert.equal(await time.inputValue(), '');
  const reserved = await autosave(finalTime);
  instant(reserved.draftPublishedAt, finalTime);
  assert.equal((await guest.request.get('/api/v1/articles/' + draft.slug)).status(), 404);
  await page.reload();
  assert.equal(await time.inputValue(), finalTime);
  const issued = await saveBy('POST', draftPath + '/publish', () => button('发布').click());
  assert.equal(issued.status, 'PUBLISHED');
  assert(issued.draftPublishedAt == null && issued.contentDate == null);
  instant(issued.publishedAt, finalTime);
  assert.equal((await guestArticle(draft.slug)).publishedAt, issued.publishedAt);
  const { items } = await read(await guest.request.get('/api/v1/articles', { params: { keyword: '明信片', size: 50 } }));
  const slugs = items.map(item => item.slug);
  assert(slugs.includes(draft.slug) && slugs.indexOf(draft.slug) < slugs.indexOf(first.slug));
  assert.deepEqual(errors, []);
  console.log('新草稿', draft.id, '预设、清空、自动保存、刷新、发布均通过，访客 404 → 200，列表按选定时间倒序');
} finally { await browser.close(); }
