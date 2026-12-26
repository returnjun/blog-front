import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// 同一站点自然日内会实际新增两人次和两次首页浏览。仅在没有其他访问者的独立本机验收库运行。
const { BLOG_PREVIEW_URL: baseURL, QA_OUT, BLOG_PLAYWRIGHT_MODULE, PLAYWRIGHT_PATH,
  BLOG_CHROME_EXECUTABLE, BROWSER_EXECUTABLE } = process.env;
if (!/^http:\/\/(127\.0\.0\.1|localhost):[1-9]\d{1,4}\/?$/.test(baseURL) ||
    ['', '5173', '8091'].includes(new URL(baseURL).port)) {
  throw new Error('请设置 BLOG_PREVIEW_URL 指向隔离前端，例如 http://127.0.0.1:15173');
}
const { chromium } = createRequire(import.meta.url)(BLOG_PLAYWRIGHT_MODULE || PLAYWRIGHT_PATH || 'playwright');
const uuidV4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const pageViewIds = new Set();
const format = new Intl.NumberFormat('zh-CN');
const selectors = {
  siteVisitors: '[data-visitor-total]', siteViews: '[data-view-total]',
  homeViews: '[data-home-views]', articleViews: '[data-article-views]'
};
const errors = [];
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });

function counts(result) {
  assert.equal(result.code, '0000');
  const stats = {};
  for (const name of Object.keys(selectors)) {
    const value = result.data[name];
    assert.ok(Number.isSafeInteger(value) && value >= 0, name + ' 缺失或无效');
    stats[name] = value;
  }
  assert.equal(stats.siteViews, stats.homeViews + stats.articleViews, '累计浏览应等于首页浏览与文章阅读之和');
  return stats;
}

async function total() {
  const response = await fetch(new URL('/api/v1/analytics/site', baseURL), { cache: 'no-store', redirect: 'error' });
  assert.equal(response.status, 200);
  return counts(await response.json());
}

async function activity(page, action, timeout = 15000) {
  const response = await page.waitForResponse(r => r.request().method() === 'POST' &&
    new URL(r.url()).pathname === '/api/v1/analytics/' + action, { timeout });
  assert.equal(response.status(), 200);
  const { visitorId, pageViewId, articleSlug, pagePath } = response.request().postDataJSON();
  assert.match(visitorId, uuidV4);
  assert.ok(articleSlug == null, '首页和文章目录不应上报文章标识');
  return { visitorId, pageViewId, pagePath, stats: counts(await response.json()) };
}

async function visit(page, path, navigate) {
  const [event] = await Promise.all([activity(page, 'visit'), navigate()]);
  assert.equal(event.pagePath, path, '提交规范页面路径，不携带查询参数和锚点');
  assert.match(event.pageViewId, uuidV4);
  const key = event.pageViewId.toLowerCase();
  assert.notEqual(key, event.visitorId.toLowerCase());
  assert.ok(!pageViewIds.has(key), '每次进入页面应生成独立的浏览标识');
  pageViewIds.add(key);
  return event;
}

async function checkHome(page, expected, { shot, timeout = 15000 } = {}) {
  const widget = page.locator('#home-visitors');
  await Promise.all(Object.entries(selectors).map(async ([name, selector]) => {
    const counter = widget.locator(selector);
    const value = format.format(expected[name]);
    await counter.filter({ hasText: new RegExp('^' + value + '$') }).waitFor({ timeout });
    assert.equal((await counter.innerText()).trim(), value, name);
  }));
  await page.evaluate(() => document.fonts.ready);
  const layout = await widget.evaluate(el => ({
    width: innerWidth,
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    clipped: [el, ...el.querySelectorAll('.home-stat, .home-stat > span')]
      .some(node => node.clientWidth && node.scrollWidth > node.clientWidth + 1)
  }));
  assert.ok(!layout.overflow && !layout.clipped, JSON.stringify(layout));
  if (shot && QA_OUT) await page.locator('.hero-frame').screenshot({
    path: join(QA_OUT, 'visitors-' + shot + '.png'), animations: 'disabled'
  });
  console.log('首页', layout.width, 'px', expected);
}

const before = await total();
const expected = (visitors, homeViews) => ({
  siteVisitors: before.siteVisitors + visitors, siteViews: before.siteViews + homeViews,
  homeViews: before.homeViews + homeViews, articleViews: before.articleViews
});
const browser = await chromium.launch({ executablePath: BLOG_CHROME_EXECUTABLE || BROWSER_EXECUTABLE });
try {
  const options = { baseURL, locale: 'zh-CN' };
  const desktop = await browser.newContext({ ...options, viewport: { width: 1440, height: 900 } });
  const mobile = await browser.newContext({
    ...options, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true
  });
  for (const context of [desktop, mobile]) {
    context.setDefaultTimeout(15000);
    context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  }
  const pages = await Promise.all([desktop.newPage(), desktop.newPage()]);
  const entries = await Promise.all(pages.map((page, i) => visit(page, '/', async () => {
    await page.goto(i ? '/?from=second#post' : '/');
    await page.bringToFront();
  })));
  const desktopId = entries[0].visitorId;
  assert.equal(entries[1].visitorId, desktopId, '同时首次打开的两个标签应共用访客标识');
  const both = expected(1, 1);
  assert.deepEqual(await total(), both, '同一浏览器并发打开同一页面只计一次浏览');
  for (const [i, entry] of entries.entries()) {
    assert.deepEqual(entry.stats, both);
    await checkHome(pages[i], both);
  }
  const first = pages[0];
  await first.bringToFront();
  const refreshed = await visit(first, '/', () => first.reload());
  const refreshedAt = performance.now();
  assert.equal(refreshed.visitorId, desktopId);
  assert.deepEqual(refreshed.stats, both, '同日刷新首页不重复计数');
  await checkHome(first, refreshed.stats, { shot: 'desktop' });
  assert.deepEqual(await total(), both);

  const phone = await mobile.newPage();
  await phone.bringToFront();
  const second = await visit(phone, '/articles', () => phone.goto('/articles/?from=mobile#list'));
  assert.notEqual(second.visitorId, desktopId);
  assert.deepEqual(second.stats, expected(2, 1));
  assert.deepEqual(await total(), expected(2, 1), '从文章列表首次进入只记录访客，无首页浏览或文章阅读');
  assert.equal(await phone.locator('#home-visitors').count(), 0);
  const home = await visit(phone, '/', () => phone.locator('.brand').click());
  assert.equal(home.visitorId, second.visitorId);
  assert.deepEqual(home.stats, expected(2, 2), '独立浏览器首次进入首页只增加首页浏览，不重复记录访客');
  const back = await visit(phone, '/articles', () => phone.locator('.hero-copy a[href="/articles"]').click());
  assert.equal(back.visitorId, home.visitorId);
  assert.deepEqual(back.stats, home.stats, '同日返回列表，网址参数和尾部斜杠不影响去重');
  const again = await visit(phone, '/', () => phone.locator('.brand').click());
  assert.equal(again.visitorId, home.visitorId);
  assert.deepEqual(again.stats, home.stats, '同日返回首页不再增加浏览');
  await checkHome(phone, home.stats, { shot: 'mobile' });
  await phone.getByRole('radio', { name: '雪天', exact: true }).check();
  await phone.locator('html[data-season="snow"]').waitFor();
  await checkHome(phone, home.stats, { shot: 'snow' });
  await phone.setViewportSize({ width: 320, height: 720 });
  await checkHome(phone, home.stats, { shot: 'narrow' });
  assert.deepEqual(await total(), home.stats, '切换主题和调整窗口不应增加统计');

  // 保持页面可见，不切换标签、不手动调用接口，等待一次真实定时心跳。
  assert.equal(await phone.evaluate(() => document.visibilityState), 'visible');
  const pulse = await activity(phone, 'heartbeat', 45000);
  assert.equal(pulse.visitorId, second.visitorId);
  assert.equal(pulse.pageViewId, undefined, '心跳不应上报新的浏览标识');
  assert.equal(pulse.pagePath, undefined, '心跳无需携带页面路径');
  assert.deepEqual(pulse.stats, home.stats, '自动心跳不应增加访客或浏览');
  assert.deepEqual(await total(), home.stats);
  await checkHome(phone, home.stats);
  console.log('自动心跳后累计访客和浏览量保持不变。');

  await first.bringToFront();
  await checkHome(first, home.stats, { timeout: 40_000 });
  assert.deepEqual(await total(), home.stats, '换回原标签不应增加访客或浏览');
  assert.ok(performance.now() - refreshedAt >= 30_000, '已等待一次真实的 30 秒定时心跳');
  const last = await visit(first, '/', () => first.reload());
  assert.equal(last.visitorId, desktopId);
  assert.deepEqual(last.stats, expected(2, 2), '超过旧的 30 秒窗口后，同日重新访问仍不增加浏览');
  await checkHome(first, last.stats);
  const repeat = await visit(first, '/', () => first.reload());
  assert.equal(repeat.visitorId, desktopId);
  assert.deepEqual(repeat.stats, last.stats, '同日再次刷新仍然去重');
  await checkHome(first, last.stats);
  assert.deepEqual(await total(), last.stats);
  assert.equal(pageViewIds.size, 9);
  assert.deepEqual(errors, []);
  console.log('双标签、刷新、跨页、心跳和独立浏览器均通过。', before, '→', last.stats);
} finally {
  await browser.close();
}
