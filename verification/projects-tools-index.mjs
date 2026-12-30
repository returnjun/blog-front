import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// 在本机站点核对发布数据、内置工具和用户真实点击路径，不创建或更改内容。
const { BLOG_PREVIEW_URL, BLOG_PLAYWRIGHT_MODULE, BLOG_CHROME_EXECUTABLE, QA_OUT } = process.env;
const base = new URL(BLOG_PREVIEW_URL);
assert(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname));
const { chromium } = createRequire(import.meta.url)(BLOG_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: BLOG_CHROME_EXECUTABLE });
const report = { pages: [], layouts: [], opened: [], errors: [] };
try {
  const page = await browser.newPage({ baseURL: base.origin, locale: 'zh-CN', reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => report.errors.push(error.message));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['*/api/v1/analytics/visit', '*/api/v1/analytics/heartbeat'] });
  const size = (await (await page.request.get('/api/v1/settings')).json()).data.page_size || 20;
  const index = page.locator('.cat-index');
  const rows = index.locator('.cat-card');
  const links = rows.locator('h2 a');
  const builtins = ['/tools/focus', '/tools/future-letter'];
  const destination = i => builtins.includes(i.entryUrl) ? i.entryUrl : '/catalog/tools/' + encodeURIComponent(i.slug);
  const hrefs = locator => locator.evaluateAll(list => list.map(a => a.getAttribute('href')));
  async function check(section) {
    await page.locator('.cat-index[data-section=' + section + '] .cat-count').filter({ hasText: '共' }).waitFor();
    const url = new URL(page.url());
    assert.equal(url.pathname, '/' + section);
    if (!url.searchParams.has('page')) url.searchParams.set('page', '1');
    url.searchParams.set('size', size);
    const endpoint = '/api/v1' + url.pathname + url.search;
    const response = await page.request.get(endpoint);
    const { code, data: { items, total } } = await response.json();
    assert.equal(response.status(), 200);
    assert.equal(code, '0000');
    const tools = section === 'tools';
    const actual = await hrefs(links);
    assert.deepEqual(actual, items.map(i => tools ? destination(i) : '/projects/' + encodeURIComponent(i.slug)));
    const count = total + (tools ? ' 项工具' : ' 项作品');
    assert.equal(await index.locator('.cat-count').innerText(), '共 ' + count);
    for (const [i, item] of items.entries()) {
      const row = rows.nth(i);
      assert.equal(await row.locator('h2').textContent(), item.name);
      assert(item.publishedAt, '公开记录应有发布时间');
      assert.equal(await row.locator('time').getAttribute('datetime'), item.publishedAt);
      if (item.summary || item.description) assert.equal(await row.locator('.cat-summary').textContent(), item.summary || item.description);
      if (!tools) assert.deepEqual(await row.locator('.cat-tags a').allTextContents(), item.techStack);
      const thumb = await row.evaluate(el => el.querySelector('img')?.getAttribute('src'));
      if (item.coverMediaId || item.iconMediaId) assert.equal(thumb, '/media/' + (item.coverMediaId || item.iconMediaId));
      else if (thumb && !tools) assert(item.bodyMarkdown.includes(thumb));
    }
    report.pages.push({ endpoint, status: response.status(), code, total, ids: items.map(i => i.id),
      dates: await rows.locator('time').allInnerTexts(), actual });
    return items;
  }
  async function layout(section, width, season, snap = false) {
    await page.setViewportSize({ width, height: width < 500 ? 900 : 1040 });
    await page.locator('season-switch input[value="' + season + '"]').first().evaluate(e => e.click());
    await page.evaluate(() => document.fonts.ready);
    const layout = await rows.evaluateAll(async cards => {
      const images = cards.flatMap(row => [...row.querySelectorAll('img')]);
      await Promise.all(images.map(img => img.decode()));
      const bad = [];
      let previousBottom = 0;
      for (const row of cards) {
        const box = row.getBoundingClientRect();
        const title = row.querySelector('h2').getBoundingClientRect();
        const image = row.querySelector('img');
        const rect = image?.getBoundingClientRect();
        if (box.top < previousBottom - 1 || row.scrollWidth > row.clientWidth + 1) bad.push('列表行错位');
        if (rect && (rect.right > box.right + 1 || rect.left < title.right - 1 && rect.top < title.bottom - 1 ||
            getComputedStyle(image).objectFit !== 'contain')) bad.push('插图与标题重叠或被裁剪');
        if (!image && Math.abs(title.width - box.width) > 1) bad.push('空图位');
        previousBottom = box.bottom;
      }
      return { rows: cards.length, images: images.map(i => i.getAttribute('src')), overflow: document.documentElement.scrollWidth - innerWidth, bad };
    });
    assert(layout.overflow <= 1 && !layout.bad.length, JSON.stringify(layout));
    report.layouts.push({ section, width, season, ...layout });
    if (snap && QA_OUT) await page.screenshot({ path: join(QA_OUT, section + '-' + season + '-' + width + '.png'), animations: 'disabled' });
  }
  async function review(section) {
    await page.goto('/' + section);
    const items = await check(section);
    for (const w of [1440, 1024, 768, 612, 540, 390, 320]) await layout(section, w, 'snow', [1440, 390, 320].includes(w));
    await layout(section, 1366, 'sun', true);
    await layout(section, 390, 'sun');
    return items;
  }

  const projects = await review('projects');
  const chosen = projects.find(i => i.techStack.length && i.developmentStage);
  assert(chosen, '需要一项带开发阶段和技术栈的已发布作品');
  const tag = chosen.techStack[0];
  await rows.nth(projects.indexOf(chosen)).locator('.cat-tags a').first().click();
  const tagged = await check('projects');
  assert.equal(new URL(page.url()).searchParams.get('tech'), tag);
  assert(tagged.length && tagged.every(i => i.techStack.includes(tag)));
  await index.locator('.cat-choice[href*="developmentStage=' + chosen.developmentStage + '"]').click();
  const filtered = await check('projects');
  assert(filtered.length && filtered.every(i => i.developmentStage === chosen.developmentStage && i.techStack.includes(tag)));
  const filteredUrl = page.url();
  await links.first().click();
  await page.locator('.cat-letter h1').waitFor();
  assert.equal(await page.locator('.cat-letter h1').textContent(), filtered[0].name);
  assert.equal(await page.locator('.cat-letter-head time').getAttribute('datetime'), filtered[0].publishedAt);
  report.opened.push(new URL(page.url()).pathname);
  await page.goBack();
  await check('projects');
  assert.equal(page.url(), filteredUrl);
  const search = index.locator('input[name=tech]');
  assert.equal(await search.inputValue(), tag);
  await search.fill(chosen.techStack.at(-1));
  await index.locator('.cat-submit').click();
  const matched = await check('projects');
  assert(matched.some(i => i.id === chosen.id));
  await index.locator('.cat-reset').click();
  await check('projects');
  assert.equal(new URL(page.url()).search, '');
  await page.goto('/projects?developmentStage=ARCHIVED');
  const archived = await check('projects');
  if (!archived.length) await index.getByText('没有找到匹配的作品').waitFor();
  await page.goto('/projects?page=9999');
  await check('projects');
  assert.equal(await rows.count(), 0);
  await index.getByText('返回第一页').click();
  await check('projects');

  const tools = await review('tools');
  for (const [n, tool] of tools.entries()) {
    await links.nth(n).click();
    if (builtins.includes(tool.entryUrl)) {
      await page.locator(tool.entryUrl === '/tools/focus' ? '.focus-toggle' : '.future-welcome a').waitFor();
      assert.equal(new URL(page.url()).pathname, tool.entryUrl);
      report.opened.push(tool.entryUrl);
      await page.goBack();
      await check('tools');
      continue;
    }
    await page.locator('.cat-letter h1').waitFor();
    assert.equal(await page.locator('.cat-letter h1').textContent(), tool.name);
    assert.equal(await page.locator('.cat-letter-head time').getAttribute('datetime'), tool.publishedAt);
    report.opened.push(new URL(page.url()).pathname);
    if (tool.entryUrl?.startsWith('/articles/')) {
      const entry = page.locator('.cat-actions a').filter({ hasText: '进入工具' });
      assert.equal(await entry.getAttribute('href'), tool.entryUrl);
      const response = await page.request.get(tool.entryUrl);
      assert.equal(response.status(), 200);
    }
    await page.goBack();
    await check('tools');
  }
  await page.goto('/tools?page=9999');
  await check('tools');
  await index.getByText('这一页没有内容').waitFor();
  assert.equal(await rows.count(), 0);
  await index.getByText('返回第一页').click();
  await check('tools');
  await page.goto('/');
  const home = (await (await page.request.get('/api/v1/tools?page=1&size=2')).json()).data.items;
  const shortcuts = page.locator('.home-pocket .pocket-tools a');
  if (home.length) {
    await shortcuts.first().waitFor();
    assert.deepEqual(await hrefs(shortcuts), home.map(destination));
    assert.deepEqual(await shortcuts.locator('strong').allTextContents(), home.map(item => item.name));
    await shortcuts.first().click();
    await page.waitForURL('**' + destination(home[0]));
  } else {
    await page.locator('.home-pocket .pocket-empty').waitFor();
    assert.equal(await shortcuts.count(), 0);
  }
  assert.deepEqual(report.errors, []);
  report.passed = true;
  console.log('作品与工具目录验收通过', report.layouts.length, '次布局检查', report.opened, '首页快捷入口正常');
} finally {
  if (QA_OUT) writeFileSync(join(QA_OUT, 'shelves.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
