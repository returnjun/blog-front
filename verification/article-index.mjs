import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// 对照本机公开文章接口检查单栏目录。访问真实页面，跳过测试浏览器的访问统计。
const { BLOG_PREVIEW_URL, BLOG_PLAYWRIGHT_MODULE, BLOG_CHROME_EXECUTABLE, QA_OUT } = process.env;
const base = new URL(BLOG_PREVIEW_URL);
assert(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname));
const { chromium } = createRequire(import.meta.url)(BLOG_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: BLOG_CHROME_EXECUTABLE });
const report = { pages: [], layouts: [], errors: [] };
try {
  const page = await browser.newPage({ baseURL: base.origin, locale: 'zh-CN', reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => report.errors.push(error.message));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['*/api/v1/analytics/visit', '*/api/v1/analytics/heartbeat'] });
  const index = page.locator('.cat-index[data-section=articles]');
  const rows = index.locator('.cat-card');
  const types = index.getByRole('navigation', { name: '文章类型' });
  const pageSize = (await (await page.request.get('/api/v1/settings')).json()).data.page_size || 20;
  const snap = async name => {
    await page.evaluate(() => document.fonts.ready);
    if (QA_OUT) await page.screenshot({ path: join(QA_OUT, name + '.png'), animations: 'disabled' });
  };
  async function read(action) {
    // 首屏可能直接使用服务器快照。用最终访问地址独立请求公开接口，与浏览器渲染逐条核对。
    const previous = page.url();
    await Promise.all([page.waitForURL(url => url.pathname === '/articles' && url.href !== previous), action()]);
    const url = new URL(page.url());
    if (!url.searchParams.has('page')) url.searchParams.set('page', '1');
    url.searchParams.set('size', pageSize);
    const response = await page.request.get('/api/v1/articles' + url.search);
    const { data, code } = await response.json();
    assert.equal(response.status(), 200);
    assert.equal(code, '0000');
    await index.locator('.cat-loading').waitFor({ state: 'detached' });
    await index.getByText('共 ' + data.total + ' 篇文章', { exact: true }).waitFor();
    assert.deepEqual(await rows.locator('h2').allTextContents(), data.items.map(i => i.title));
    assert.deepEqual(await rows.locator('img').evaluateAll(imgs => imgs.map(i => i.getAttribute('src'))),
      data.items.filter(i => i.coverMediaId).map(i => '/media/' + i.coverMediaId));
    assert.equal(await rows.locator('.cat-card-arrow,.cat-tags').count(), 0);
    report.pages.push({ query: url.search, status: response.status(), code, total: data.total, ids: data.items.map(i => i.id) });
    return data;
  }
  async function layout(width, name) {
    await page.setViewportSize({ width, height: width <= 500 ? 860 : 994 });
    await page.evaluate(() => document.fonts.ready);
    const result = await rows.evaluateAll(async list => {
      const images = list.flatMap(row => [...row.querySelectorAll('img')]);
      await Promise.all(images.map(img => img.decode()));
      const bad = [];
      let bottom = 0;
      for (const row of list) {
        const box = row.getBoundingClientRect();
        const h = row.querySelector('h2').getBoundingClientRect();
        const img = row.querySelector('img');
        const r = img?.getBoundingClientRect();
        if (box.top < bottom - 1 || h.left < box.left - 1 || h.right > box.right + 1 ||
            row.scrollWidth > row.clientWidth + 1) bad.push('行重叠或溢出');
        if (!img && Math.abs(h.width - box.width) > 1) bad.push('无封面文章仍占图位');
        if (img && (r.left <= h.left || r.right > box.right + 1 ||
            (r.left < h.right - 1 && r.top < h.bottom - 1))) bad.push('标题与封面重叠');
        if (img?.classList.contains('tech-cover') && getComputedStyle(img).objectFit !== 'contain') bad.push('技术图裁剪');
        bottom = box.bottom;
      }
      return { count: list.length, covers: images.length, overflow: document.documentElement.scrollWidth - innerWidth, bad };
    });
    report.layouts.push({ width, name, ...result });
    assert(result.overflow <= 1 && !result.bad.length, JSON.stringify(result));
    if (name) await snap(name);
  }

  await page.setViewportSize({ width: 1440, height: 994 });
  const first = await read(() => page.goto('/articles'));
  assert(first.items.length > 0, '需要已有公开文章');
  await page.locator('season-switch input[value="snow"]').first().evaluate(e => e.click());
  await layout(1440, 'snow-desktop');
  await layout(390, 'snow-mobile');
  for (const width of [320, 540, 610, 768, 1024]) await layout(width);
  await page.locator('season-switch input[value="sun"]').first().evaluate(e => e.click());
  await layout(1366, 'sun-desktop');
  const seen = first.items.map(i => i.id);
  for (let n = 2; n <= Math.ceil(first.total / pageSize); n++) {
    const result = await read(() => page.locator('.cat-pager a').filter({ hasText: '下一页' }).click());
    seen.push(...result.items.map(i => i.id));
    await layout(1366, 'page-' + n);
    await layout(390, 'mobile-page-' + n);
  }
  assert.equal(seen.length, first.total);
  assert.equal(new Set(seen).size, first.total);
  if (seen.length > first.items.length) await read(() => page.locator('.cat-pager a').filter({ hasText: '上一页' }).click());

  const tech = await read(() => types.getByRole('link', { name: '技术', exact: true }).click());
  assert(tech.items.every(i => i.articleType === 'TECH'));
  const item = tech.items.find(i => i.seriesId) || tech.items[0];
  assert(item, '需要已有技术文章');
  if (item.seriesId) {
    const series = await read(() => rows.locator('.cat-series[href="/articles?seriesId=' + item.seriesId + '"]').first().click());
    assert(series.items.every(i => i.seriesId === item.seriesId));
    await layout(390, 'series');
    await read(() => types.getByRole('link', { name: '技术', exact: true }).click());
    assert.equal(new URL(page.url()).searchParams.get('seriesId'), String(item.seriesId));
    await read(() => types.getByRole('link', { name: '独立页面', exact: true }).click());
    assert(!new URL(page.url()).searchParams.has('seriesId'));
  }
  await read(() => page.goto('/articles?type=TECH'));
  const form = index.locator('.cat-query');
  await form.locator('[name=keyword]').fill(item.title);
  if (item.tags?.length) await form.locator('[name=tag]').fill(item.tags[0]);
  const result = await read(() => form.locator('.cat-submit').click());
  assert(result.items.some(i => i.id === item.id));
  await layout(390, 'search');
  const searchURL = page.url();
  await rows.locator('h2 a').first().click();
  await page.locator('.reading-letter .cat-markdown').waitFor();
  assert.equal(await page.locator('.reading-letter h1').textContent(), result.items[0].title);
  await read(() => page.goBack());
  assert.equal(page.url(), searchURL);
  assert.equal(await form.locator('[name=keyword]').inputValue(), item.title);
  await read(() => index.locator('.cat-reset').click());
  assert.equal(new URL(page.url()).search, '');
  await read(() => page.goto('/articles?page=' + (Math.ceil(first.total / pageSize) + 1)));
  await index.getByText('这一页没有内容').waitFor();
  await read(() => index.getByText('返回第一页').click());
  for (const section of ['projects', 'tools']) {
    await page.goto('/' + section);
    const other = page.locator('.cat-index[data-section=' + section + ']');
    await other.locator('.cat-index-title').waitFor();
    await other.locator('.cat-loading').waitFor({ state: 'detached' });
    await other.locator('.cat-card,.cat-status').first().waitFor();
    assert.equal(await index.count(), 0);
  }
  assert.deepEqual(report.errors, []);
  report.passed = true;
  console.log('单栏目录验收通过', seen.length, '篇文章', report.layouts.length, '次布局检查');
} finally {
  if (QA_OUT) writeFileSync(join(QA_OUT, 'catalog.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
