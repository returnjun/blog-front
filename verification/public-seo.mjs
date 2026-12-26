import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

// 使用真实本机测试库，创建、改名并回收本次测试文章。不得指向日常或生产服务。
const env = process.env;
const base = new URL(env.BLOG_PREVIEW_URL);
const username = env.STUDIO_QA_USERNAME || env.PERSONAL_SITE_ADMIN_USERNAME;
const password = env.STUDIO_QA_PASSWORD || env.PERSONAL_SITE_ADMIN_PASSWORD;
if (base.hostname !== '127.0.0.1' || !base.port || ['8091','5173'].includes(base.port) ||
    env.STUDIO_EDITOR_ISOLATED !== 'yes' || !username || !password) throw Error('需指定隔离的本机测试服务和站主账户');
const { chromium } = createRequire(import.meta.url)(env.BLOG_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: env.BLOG_CHROME_EXECUTABLE });
const owner = await browser.newContext({ baseURL: base.origin });
const guest = await browser.newContext({ baseURL: base.origin, javaScriptEnabled: false });
const article = '/api/v1/admin/articles';
const original = 'seo-check-' + randomUUID();
const next = original + '-new';
const path = '/articles/' + original;
const content = { slug: original, title: '一封给春天的信', summary: '', articleType: 'TECH', tags: ['旅行', '春天'],
  visibility: 'PUBLIC', bodyMarkdown: '## 寄信的那天\n\n沿着河岸散步，遇见傍晚的第一颗星。' };
async function write(url, data, method = 'POST') {
  const response = await owner.request.fetch(url, { method, headers: { 'X-Blog-Request': '1' }, data });
  const result = await response.json();
  assert.equal(response.status(), 200, url + ' ' + result.info);
  assert.equal(result.code, '0000');
  return result.data;
}
async function get(url, expected = 200) {
  const response = await guest.request.get(url, { maxRedirects: 0 });
  assert.equal(response.status(), expected, url);
  return response;
}
async function inMap(slug) {
  return (await (await get('/sitemap.xml')).text()).includes('<loc>' + base.origin + '/articles/' + slug + '</loc>');
}
const snapshot = async () => (await (await get('/api/v1/analytics/site')).json()).data.siteViews;
try {
  const before = await snapshot();
  for (const path of ['/', '/tools', '/tools/focus', '/tools/future-letter', '/reader?next=/articles/example',
    '/decisions?date=2026-12-13', '/articles?publishedDate=2026-12-20']) {
    const response = await get(path);
    const html = await response.text();
    assert.match(html, /id="public-snapshot"/, path);
    assert.match(html, /<title data-site-meta>[^<]+<\/title>/, path);
    if (path.includes('?') || path === '/tools/future-letter') {
      assert.equal(response.headers()['x-robots-tag'], 'noindex', path);
    } else {
      assert.ok(html.includes('rel="canonical" href="' + base.origin + path + '"'), path);
    }
  }
  assert.equal((await get('/tools/focus/', 301)).headers().location, '/tools/focus');
  await write('/api/v1/admin/session', { username, password });
  let record = await write(article, content);
  const id = article + '/' + record.id;
  const seo = id + '/seo';
  const invisible = async url => {
    const resp = await get(url, 404);
    assert.equal(resp.headers()['x-robots-tag'], 'noindex');
    assert.ok(!(await resp.text()).includes(content.title));
  };
  await invisible(path);
  assert.equal(await inMap(original), false);
  record = await write(id + '/publish', { version: record.version });
  const reader = await guest.newPage();
  const response = await reader.goto(path + '?from=qa');
  assert.equal(response.status(), 200);
  assert.equal(await reader.locator('#main h1').innerText(), content.title);
  assert.match(await reader.locator('#main .cat-markdown').innerText(), /沿着河岸散步/);
  assert.equal(await reader.locator('link[rel=canonical]').getAttribute('href'), base.origin + path);
  assert.match(await reader.locator('meta[name=description]').getAttribute('content'), /沿着河岸散步/);
  const schema = JSON.parse(await reader.locator('script[type="application/ld+json"]').textContent());
  assert.equal(schema['@type'], 'BlogPosting');
  assert.equal(schema.headline, content.title);
  assert.ok(schema.dateModified && schema.datePublished);
  assert.equal(await inMap(original), true);
  assert.ok((await (await get('/articles')).text()).includes('href="' + path + '"'));
  console.log('草稿不公开，发布后无需 JS 即可读到标题、完整正文、结构化数据和列表链接。');
  const edit = { title: '春天 & 邮局', description: '河边的“第一颗星” <三月> & 一封信', coverAlt: '河岸与邮筒', noIndex: true, version: 0 };
  let changed = await write(seo, edit, 'PUT');
  const hidden = await reader.reload();
  assert.equal(hidden.headers()['x-robots-tag'], 'noindex');
  assert.equal(await reader.locator('meta[name=robots]').getAttribute('content'), 'noindex');
  assert.equal(await reader.locator('meta[property="og:title"]').getAttribute('content'), edit.title);
  assert.equal(await reader.locator('meta[name="twitter:description"]').getAttribute('content'), edit.description);
  assert.equal(await reader.locator('#main h1').innerText(), content.title);
  assert.equal(await inMap(original), false);
  await write(seo, { ...changed, noIndex: false }, 'PUT');
  assert.equal(await inMap(original), true);
  assert.equal((await get(path)).headers()['x-robots-tag'], undefined);
  assert.equal(await snapshot(), before, '匿名 HTML 与站点地图读取不应增加统计');
  const tab = await browser.newPage({ baseURL: base.origin });
  const errors = [];
  tab.on('pageerror', error => errors.push(error.message));
  await tab.goto('/articles');
  const open = () => tab.locator('a.cat-title-link[href="' + path + '"]').click();
  await open();
  await tab.locator('.cat-readership').waitFor();
  assert.ok((await tab.title()).startsWith(edit.title));
  assert.equal(await tab.locator('meta[name="description"]').getAttribute('content'), edit.description);
  await tab.locator('.site-nav a[href="/albums"]').click();
  await tab.locator('.album-index').waitFor();
  assert.equal(await tab.locator('script[type="application/ld+json"]').count(), 0);
  assert.equal(await tab.locator('link[rel=canonical]').getAttribute('href'), base.origin + '/albums');
  await tab.goBack();
  await tab.locator('.cat-readership').waitFor();
  assert.ok((await tab.title()).startsWith(edit.title));
  assert.deepEqual(errors, []);
  console.log('自定义标题和分享描述、收录开关、站内跳转与返回均正常，原文标题保持不变。');
  record = await write(id, { ...content, slug: next, version: record.version }, 'PUT');
  const destination = path + '-new';
  const moved = await get(path + '?from=old', 301);
  assert.equal(moved.headers().location, destination + '?from=old');
  assert.equal(await inMap(original), false);
  assert.equal(await inMap(next), true);
  await get(destination);
  record = await write(id, { ...content, slug: next, version: record.version, visibility: 'PRIVATE' }, 'PUT');
  await invisible(path);
  await invisible(destination);
  assert.equal(await inMap(next), false);
  await write(id + '/trash', { version: record.version });
  await invisible(destination);
  for (const url of ['/reader', '/admin/', '/tools/future-letter','/articles?keyword=信']) {
    assert.equal((await get(url)).headers()['x-robots-tag'], 'noindex', url);
  }
  const robots = await get('/robots.txt');
  assert.ok((await robots.text()).includes('Sitemap: ' + base.origin + '/sitemap.xml'));
  assert.match((await get('/sitemap.xml')).headers()['content-type'], /application\/xml/);
  console.log('旧地址 301、私密及回收后新旧地址 404，站点地图、抓取规则和账号页均通过。');
} finally {
  await browser.close();
}
