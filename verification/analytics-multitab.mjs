import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

// 在独立站点的同一自然日内实际计入一人次、一次首页浏览、两篇各一次阅读。
const { BLOG_PREVIEW_URL, QA_OUT, BLOG_PLAYWRIGHT_MODULE, PLAYWRIGHT_PATH,
  BLOG_CHROME_EXECUTABLE, BROWSER_EXECUTABLE } = process.env;
const target = new URL(process.argv[2] || BLOG_PREVIEW_URL);
if (!['127.0.0.1', 'localhost'].includes(target.hostname) || ['', '5173', '8091'].includes(target.port)) {
  throw new Error('请设置 BLOG_PREVIEW_URL 指向隔离的本机前端，或传入该站已发布的文章完整网址');
}
const firstSlug = target.pathname.match(/^\/articles\/([a-z0-9-]+)\/?$/)?.[1];
if (!firstSlug && target.pathname !== '/') throw new Error('请指定已发布的技术、生活或日记测试文章');
const { chromium } = createRequire(import.meta.url)(BLOG_PLAYWRIGHT_MODULE || PLAYWRIGHT_PATH || 'playwright');
const uuidV4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const visitors = new Set();
const reports = new Set();
const errors = [];
const format = new Intl.NumberFormat('zh-CN');
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });

async function get(path) {
  const response = await fetch(new URL('/api/v1' + path, target), { cache: 'no-store', redirect: 'error' });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.code, '0000');
  return result.data;
}

async function visit(page, slug, navigate) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/analytics/visit'),
    navigate()
  ]);
  assert.equal(response.status(), 200);
  const { articleSlug, pagePath, visitorId, pageViewId } = response.request().postDataJSON();
  assert.equal(articleSlug, slug);
  assert.equal(pagePath, slug ? '/articles/' + slug : '/', '不同入口都应上报同一个规范路径');
  assert.match(visitorId, uuidV4);
  assert.match(pageViewId, uuidV4);
  visitors.add(visitorId.toLowerCase());
  assert.ok(!reports.has(pageViewId.toLowerCase()), '各次打开都应发出独立的上报');
  reports.add(pageViewId.toLowerCase());
  const result = await response.json();
  assert.equal(result.code, '0000');
  assert.equal(result.data.siteViews, result.data.homeViews + result.data.articleViews, '每次访问的总浏览与分项一致');
  if (slug) {
    const count = format.format(result.data.viewCount);
    await page.locator('.cat-readership').filter({ hasText: '阅读 ' + count + ' 次' }).waitFor();
  }
  return result.data;
}

const list = await get('/articles?page=1&size=2');
const a = firstSlug || list.items[0]?.slug;
const b = list.items.find(item => item.slug !== a)?.slug;
assert.ok(a && b, '隔离库需至少两篇公开文章');
const snapshot = slug => get('/analytics/articles/' + slug);
const [before, beforeB] = await Promise.all([snapshot(a), snapshot(b)]);
const browser = await chromium.launch({ headless: true, executablePath: BLOG_CHROME_EXECUTABLE || BROWSER_EXECUTABLE });
try {
  function check(data, slug, reads, homes = 0) {
    assert.equal(visitors.size, 1, '两个标签和多次刷新应使用同一访客标识');
    if (slug) assert.equal(data.viewCount, (slug === a ? before : beforeB).viewCount + 1, '同日每篇文章只计一次');
    assert.equal(data.siteVisitors, before.siteVisitors + 1);
    assert.equal(data.siteViews, before.siteViews + reads + homes, '累计浏览按当日新增首页浏览和逐篇阅读增长');
    assert.equal(data.articleViews, before.articleViews + reads, '文章阅读按文章分别去重');
    assert.equal(data.homeViews, before.homeViews + homes, '阅读文章不会计入首页浏览');
  }
  const context = await browser.newContext({ baseURL: target.origin, locale: 'zh-CN' });
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  const initial = await Promise.all(pages.map((page, i) => visit(page, a, async () => {
    await page.goto('/articles/' + a + (i ? '/?from=second#reading' : ''));
    await page.bringToFront();
  })));
  const start = performance.now();
  for (const data of initial) check(data, a, 1);
  check(await snapshot(a), a, 1);
  assert.equal((await snapshot(b)).viewCount, beforeB.viewCount, '阅读第一篇不应计入第二篇');
  const first = pages[0];
  await first.bringToFront();
  check(await visit(first, a, () => first.reload()), a, 1);
  check(await visit(first, b, () => first.goto('/articles/' + b)), b, 2);
  const home = () => visit(first, undefined, () => first.locator('.brand').click());
  check(await home(), undefined, 2, 1);

  // 真实等待，确保旧的 30 秒去重逻辑会被识别。心跳期间两篇文章的统计不得变化。
  await wait(Math.max(0, start + 31_000 - performance.now()));
  for (const slug of [a, b]) {
    check(await snapshot(slug), slug, 2, 1);
    check(await visit(first, slug, () => first.goto('/articles/' + slug)), slug, 2, 1);
  }
  const after = await home();
  check(after, undefined, 2, 1);
  check(await get('/analytics/site'), undefined, 2, 1);
  for (const [attribute, field] of [['visitor-total', 'siteVisitors'], ['view-total', 'siteViews'],
    ['home-views', 'homeViews'], ['article-views', 'articleViews']]) {
    const number = first.locator('#home-visitors [data-' + attribute + ']');
    await number.filter({ hasText: new RegExp('^' + format.format(after[field]) + '$') }).waitFor();
  }
  if (QA_OUT) await first.locator('.hero-frame').screenshot({
    path: join(QA_OUT, 'visitors-after-reading.png'), animations: 'disabled'
  });
  assert.equal(reports.size, 8);
  assert.deepEqual(errors, []);
  console.log('同日双标签、刷新和交替阅读两篇文章后回首页通过。访客增加一人次，首页浏览一次，文章阅读两次。', { before, after });
} finally {
  await browser.close();
}
