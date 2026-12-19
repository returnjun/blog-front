import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, STUDIO_EDITOR_ISOLATED, QA_OUT } = process.env;
if (base !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password || STUDIO_EDITOR_ISOLATED !== 'yes') {
  throw Error('只允许在隔离验收站点定时发布测试文章');
}
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
try {
  // 编辑器和访客均位于洛杉矶，投递设置使用北京时间。只使用真实时钟和两个独立会话。
  const desktop = { width: 1440, height: 1180 };
  const options = { baseURL: base, locale: 'zh-CN', timezoneId: 'America/Los_Angeles', viewport: desktop };
  const studio = await browser.newContext(options);
  const guest = await browser.newContext(options);
  const page = await studio.newPage();
  const reader = await guest.newPage();
  const errors = [], writes = [];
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
  const title = '等雪停了，寄一封信';
  const slug = 'letter-after-snow-' + randomUUID().slice(0, 8);
  const recorded = '2026-05-07';
  const guestArticle = () => guest.request.get('/api/v1/articles/' + slug, { timeout: 5000 });
  const capture = async (target, label) => {
    if (QA_OUT) await target.screenshot({ path: join(QA_OUT, 'schedule-' + label + '.png'), animations: 'disabled' });
  };
  async function read(response) {
    const body = await response.json();
    assert.equal(response.status(), 200, body.info);
    assert.equal(body.code, '0000');
    return body.data;
  }
  const admin = async (url, data) => read(await studio.request.fetch(prefix + url, {
    method: data ? 'POST' : 'GET', headers: { 'X-Blog-Request': '1' }, data
  }));
  const button = name => page.getByRole('button', { name, exact: true });
  const time = page.locator('#sc-publicationTime');
  const beijing = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 19);
  const future = seconds => (Math.ceil(Date.now() / 1000) + seconds) * 1000;
  async function submit(label, url, when) {
    if (when) await time.fill(beijing(when));
    const [response] = await Promise.all([
      page.waitForResponse(r => path(r) === prefix + url && r.request().method() === 'POST'),
      button(label).click()
    ]);
    const item = await read(response);
    assert.equal(item.slug, slug);
    assert.equal(item.status, 'DRAFT');
    assert.equal(item.scheduleFailed, false);
    assert(item.publishedAt == null);
    assert.equal(item.contentDate, recorded);
    if (when) {
      assert.equal(Date.parse(item.scheduledAt), when);
      await button('取消定时').waitFor();
      await button('更新定时').waitFor();
    } else {
      assert(item.scheduledAt == null);
      await button('取消定时').waitFor({ state: 'hidden' });
    }
    assert.equal((await guestArticle()).status(), 404, '预约、改期和取消均不能直接公开文章');
    console.log(label, item.id, 'HTTP 200', item.status, item.scheduledAt, '版本', item.version, '访客 404');
    return item;
  }

  assert.equal((await admin('/session', { username, password })).username, username);
  await page.goto('/admin/articles/new');
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  await page.locator('#sc-title').fill(title);
  await page.locator('#sc-summary').fill('窗外飘起了雪，正适合把想说的话慢慢写下来。');
  await page.locator('#sc-slug').fill(slug);
  await page.locator('#sc-articleType').selectOption('LIFE');
  await page.locator('#sc-visibility').selectOption('PUBLIC');
  await page.locator('#sc-contentDate').fill(recorded);
  await button('Markdown 源码').click();
  await page.locator('#sc-bodyMarkdown').fill('傍晚，路灯一盏一盏亮起来。窗外的雪落在邮筒上，给它添了一顶白帽子。\n\n'
    + '我从抽屉里找出一张信纸，把这段日子里攒下来的小事写给远方的朋友。\n\n'
    + '等雪停了，这封信就该出发了。');
  await button('写作').click();

  const first = future(3600);
  const draft = await submit('定时发布', '/articles/schedule', first);
  const endpoint = '/articles/' + draft.id;
  await page.waitForURL('**/admin' + endpoint);
  assert.deepEqual(writes, ['POST /articles/schedule']);
  await page.reload();
  await button('取消定时').waitFor();
  assert.equal(await time.inputValue(), beijing(first).replace(/:00$/, ''));
  await capture(page, 'editor');
  await page.setViewportSize({ width: 390, height: 844 });
  await time.evaluate(input => input.scrollIntoView({ block: 'center', behavior: 'instant' }));
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '手机编辑器横向溢出');
  const field = await time.boundingBox();
  assert(field && field.y >= 0 && field.y + field.height < (await page.locator('.sc-savebar').boundingBox()).y);
  await capture(page, 'mobile');
  await page.setViewportSize(desktop);

  const revised = future(10);
  await submit('更新定时', endpoint + '/schedule', revised);
  assert.equal(Date.parse((await admin(endpoint)).scheduledAt), revised);
  await submit('取消定时', endpoint + '/cancel-schedule');
  const cancelled = await admin(endpoint);
  assert(cancelled.scheduledAt == null && cancelled.status === 'DRAFT');
  await page.reload();
  await time.waitFor();
  assert(!await button('取消定时').isVisible());
  const due = future(20);
  await submit('定时发布', endpoint + '/schedule', due);
  await page.locator('.sc-back').click();
  await page.waitForURL('**/admin/drafts');
  const row = page.locator('.sc-row').filter({ hasText: slug });
  await row.waitFor();
  const summary = await row.innerText();
  assert(summary.includes(title) && summary.includes(beijing(due).slice(11, 16)), summary);
  await capture(page, 'drafts');
  await page.close();
  assert.deepEqual(writes, ['POST /articles/schedule', 'POST ' + endpoint + '/schedule',
    'POST ' + endpoint + '/cancel-schedule', 'POST ' + endpoint + '/schedule']);

  // 旧的计划时间已过，新的时间还没到。页面关闭后只有服务端可以执行投递。
  await delay(Math.max(0, due - Date.now() - 2000));
  assert(Date.now() > revised && Date.now() < due);
  assert.equal((await guestArticle()).status(), 404, '原预约取消后应继续保持草稿');
  console.log('旧时间已过，访客仍为 404，等待北京时间', beijing(due));
  await delay(Math.max(0, due - Date.now()));
  let response;
  do {
    response = await guestArticle();
    if (response.status() !== 404) break;
    await delay(1000);
  } while (Date.now() < due + 30000);
  const article = await read(response);
  const published = await admin(endpoint);
  assert.equal(published.status, 'PUBLISHED');
  assert(published.scheduledAt == null && !published.scheduleFailed);
  assert.equal(Date.parse(published.publishedAt), due);
  assert.equal(Date.parse(article.publishedAt), due);
  assert.equal(article.contentDate, recorded);
  assert.equal(article.title, title);
  await reader.goto('/articles/' + slug);
  const letter = reader.locator('.cat-letter');
  const times = letter.locator('.cat-letter-head .cat-meta time');
  await times.nth(1).waitFor();
  assert.equal(Date.parse(await times.first().getAttribute('datetime')), due);
  assert.equal(await times.nth(1).innerText(), '记录于 ' + recorded);
  assert((await letter.locator('.cat-markdown').innerText()).includes('这封信就该出发了'));
  await capture(reader, 'reader');
  assert.deepEqual(errors, []);
  console.log('关闭编辑器后按时发布', draft.id, slug, '访客 200', article.publishedAt, '记录日期', article.contentDate);

  // 将已发表文章重新预约，核对下线确认、延迟公开配图以及编辑器到期自动刷新。
  const edit = await studio.newPage();
  edit.setDefaultTimeout(15000);
  edit.on('pageerror', error => errors.push(error.message));
  const action = name => edit.getByRole('button', { name, exact: true });
  await edit.goto('/admin' + endpoint);
  const cover = await studio.request.get('/assets/kasukabe-snow.webp');
  assert.equal(cover.status(), 200);
  const upload = edit.waitForResponse(r => path(r) === prefix + '/media' && r.request().method() === 'POST');
  await edit.locator('.sc-properties input[type=file]').setInputFiles({
    name: '雪天.webp', mimeType: 'image/webp', buffer: await cover.body()
  });
  const picture = await read(await upload);
  assert.equal(picture.visibility, 'PRIVATE');
  await edit.waitForFunction(id => document.querySelector('#sc-coverMediaId').value === String(id), picture.id);
  const pictureStatus = async () => (await guest.request.get('/media/' + picture.id)).status();
  const nextTime = future(10);
  await edit.locator('#sc-publicationTime').fill(beijing(nextTime));
  await action('定时发布').click();
  await action('下线并定时发布').click();
  await action('确认定时公开').waitFor();
  await capture(edit, 'media');
  assert.equal((await guestArticle()).status(), 200);
  assert.equal(await pictureStatus(), 404);
  const saving = edit.waitForResponse(r => path(r) === prefix + endpoint + '/schedule' && r.request().method() === 'POST');
  await action('确认定时公开').click();
  const offline = await read(await saving);
  assert.equal(offline.status, 'OFFLINE');
  assert.equal(Date.parse(offline.scheduledAt), nextTime);
  assert.equal((await guestArticle()).status(), 404);
  assert.equal(await pictureStatus(), 404);
  await action('取消定时').waitFor();
  await action('下线').waitFor({ timeout: 28000 });
  assert(!(await edit.locator('.sc-plan').isVisible()));
  assert.equal(await pictureStatus(), 200);
  assert.equal(Date.parse((await read(await guestArticle())).publishedAt), nextTime);
  assert.deepEqual(errors, []);
  console.log('已发表文章确认后下线，配图与文章同时公开，编辑页自动回显已发布', draft.id, picture.id);
} finally { await browser.close(); }
