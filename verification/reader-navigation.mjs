import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// 使用隔离站点的真实文章与上架歌单。打开文章会正常产生阅读记录。
const { BLOG_PREVIEW_URL, BLOG_PLAYWRIGHT_MODULE, BLOG_CHROME_EXECUTABLE, QA_OUT } = process.env;
const base = new URL(BLOG_PREVIEW_URL);
assert(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname), '请使用本地验收站点');
const { chromium } = createRequire(import.meta.url)(BLOG_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: BLOG_CHROME_EXECUTABLE });
try {
  const page = await browser.newPage({ baseURL: base.origin, viewport: { width: 1366, height: 840 }, locale: 'zh-CN' });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  async function snap(name) {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (QA_OUT) await page.screenshot({ path: join(QA_OUT, 'reader-' + name + '.png'), animations: 'disabled' });
  }
  async function read(path, action) {
    const [response] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/' + path),
      action()
    ]);
    assert.equal(response.status(), 200, response.url());
    const reply = await response.json();
    assert.equal(reply.code, '0000');
    console.log(response.status(), response.url());
    return { data: reply.data, params: new URL(response.url()).searchParams };
  }
  const rows = page.locator('.letter-list[aria-busy="false"] .letter-row h3');
  const tab = type => page.locator('.mail-tabs button[data-type="' + type + '"]');
  async function inbox(type, action) {
    const { data, params } = await read('articles', action);
    assert.equal(params.get('type') || '', type);
    assert(data.items.length > 0, '请准备已发布的公开文章 ' + type);
    if (type) assert(data.items.every(item => item.articleType === type));
    await rows.first().waitFor();
    assert.equal(await tab(type).getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await rows.allTextContents(), data.items.map(item => item.title));
    return data.items[0];
  }

  const { data: songs } = await read('music', () => page.goto('/', { waitUntil: 'domcontentloaded' }));
  assert(songs.length > 0, '请至少上架一首歌');
  await rows.first().waitFor();
  assert.equal(await tab('').getAttribute('aria-pressed'), 'true');
  await inbox('TECH', () => tab('TECH').click());
  const article = await inbox('LIFE', () => tab('LIFE').click());
  await rows.first().click();
  const headline = page.locator('.reading-letter h1');
  await headline.waitFor();
  assert.equal(await headline.textContent(), article.title);
  const restored = await inbox('LIFE', () => page.goBack());
  assert.equal(restored.id, article.id);
  await page.locator('.inbox').scrollIntoViewIfNeeded();
  await snap('restored');
  console.log('首页返回后仍选中生活', article.slug);

  await page.locator('.inbox a[href="/articles"]').click();
  const search = page.locator('.cat-query input[name="keyword"]');
  await search.fill(article.title);
  async function submitSearch() {
    const { data, params } = await read('articles', () => page.locator('.cat-query .cat-submit').click());
    assert.equal(params.get('keyword'), article.title);
    assert(data.items.some(item => item.id === article.id));
    await page.locator('.cat-title-link').filter({ hasText: article.title }).first().waitFor();
    assert.equal(await search.inputValue(), article.title);
  }
  await submitSearch();
  const entries = await page.evaluate(() => history.length);
  await submitSearch();
  assert.equal(await page.evaluate(() => history.length), entries);
  await snap('search');
  await page.goBack();
  await page.waitForURL(new URL('/articles', base).href);
  await search.waitFor();
  assert.equal(await search.inputValue(), '');
  console.log('重复查找后一次后退回到未筛选列表', entries);
  await inbox('', () => page.locator('a.brand').click());

  const volume = page.locator('.radio-volume');
  const mute = page.locator('.radio-mute');
  async function checkVolume(value) {
    assert.equal(await volume.inputValue(), String(value));
    assert.equal(await mute.getAttribute('aria-label'), value ? '静音' : '取消静音');
    const state = await page.locator('.radio audio').evaluate(a => ({ volume: a.volume, muted: a.muted }));
    assert.deepEqual(state, { volume: value / 100, muted: !value });
    console.log('电台', state);
  }
  async function openRadio() {
    await page.locator('.radio-open').click();
    await volume.waitFor();
    assert.equal(await page.locator('.radio-title').textContent(), songs[0].title);
  }
  await openRadio();
  await volume.press('Home');
  for (let i = 0; i < 18; i++) await volume.press('ArrowRight');
  await checkVolume(18);
  await volume.press('Home');
  await checkVolume(0);
  await mute.click();
  await checkVolume(18);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openRadio();
  await checkVolume(18);
  await mute.click();
  await checkVolume(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openRadio();
  await checkVolume(0);
  await mute.click();
  await checkVolume(18);
  await snap('radio-mobile');
  await page.locator('.radio-play').click();
  const player = await page.locator('.radio audio').elementHandle();
  await page.waitForFunction(el => !el.paused && el.currentTime > 0,player);
  await page.locator('.radio-close').click();
  const position = await player.evaluate(el => el.currentTime);
  await rows.first().click();
  await page.locator('.reading-letter h1').waitFor();
  assert(await player.evaluate(el => el === document.querySelector('.radio audio') && !el.paused));
  await page.waitForFunction(t => document.querySelector('.radio audio').currentTime > t,position);
  console.log('手机跨页面连续播放',position,await player.evaluate(el=>el.currentTime));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
