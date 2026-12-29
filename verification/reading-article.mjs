import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderArticleMarkdown } from '../public/article-markdown.js';

// Run with an already running local frontend + real backend. No fixtures or account are needed.
const base = process.env.BLOG_PREVIEW_URL || 'http://127.0.0.1:5173';
const backend = process.env.BACKEND_ORIGIN || 'http://127.0.0.1:8091';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
if (process.env.QA_OUT) await mkdir(process.env.QA_OUT, { recursive: true });
const output = name => process.env.QA_OUT ? join(process.env.QA_OUT, name) : fileURLToPath(new URL(name, import.meta.url));
const api = async (path, origin = base) => {
  const response = await fetch(new URL('/api/v1' + path, origin));
  assert.equal(response.status, 200, path);
  return (await response.json()).data;
};
const articlePath = item => '/articles/' + encodeURIComponent(item.slug);
const catalog = await api('/articles?page=1&pageSize=100');
const preferred = catalog.items.find(a => a.title === '第一次去香山看红叶，我想留在北京了');
const target = process.env.ARTICLE_SLUG ? { slug: process.env.ARTICLE_SLUG } : preferred || catalog.items[0];
assert.ok(target, '需要至少一篇已公开的文章');
const first = await api(articlePath(target));
const backendArticle = await api(articlePath(target), backend);
assert.deepEqual(first, backendArticle, 'Java public response and frontend proxy response agree');
const shortHash = createHash('sha256').update(first.bodyMarkdown).digest('hex').slice(0, 16);
console.log('Public detail / Java + frontend HTTP 200:', first.id, first.slug, first.title, 'published', first.publishedAt, 'Markdown SHA256 prefix', shortHash);
const hasHeading = item => /<h[1-6]>/.test(renderArticleMarkdown(item.bodyMarkdown));
let headed = hasHeading(first) ? first : undefined;
let plain = headed ? undefined : first;
for (const item of catalog.items) {
  if (headed && plain) break;
  if (item.slug === first.slug) continue;
  const detail = await api(articlePath(item));
  if (hasHeading(detail)) headed ??= detail;
  else plain ??= detail;
}
assert.ok(headed && plain, '请提供真实的有章节及无章节公开文章以覆盖两种目录状态');

const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const tools = page.locator('.reading-tools');
  const dock = page.locator('.site-footer.reading-dock');
  const footer = page.locator('.site-footer');
  const postal = footer.locator('.postal-rail');
  const postalToggle = postal.locator('.postal-toggle');
  const writer = postal.getByRole('link', { name: '站主写作台' });
  const bar = dock.getByRole('progressbar');
  const outline = tools.locator('.reading-outline');
  const toggle = tools.locator('.reading-outline-toggle');
  const settle = () => page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.all([...document.querySelectorAll('.site-header,.reading-tools')]
      .flatMap(el => el.getAnimations().map(a => a.finished.catch(() => {}))));
  });
  async function showPostalRail() {
    if (await postalToggle.isVisible() && await postalToggle.getAttribute('aria-expanded') === 'false') {
      await postalToggle.click();
      assert.equal(await postalToggle.getAttribute('aria-expanded'), 'true');
    }
    await writer.waitFor();
  }
  async function closePostalRail() {
    if (!await postalToggle.isVisible()) return;
    await page.keyboard.press('Escape');
    assert.equal(await postalToggle.getAttribute('aria-expanded'), 'false');
    await writer.waitFor({ state: 'hidden' });
  }
  async function open(item) {
    const statsResponse = page.waitForResponse(response =>
      /\/api\/v1\/analytics\/(visit|heartbeat|articles\/)/.test(response.url()) && response.ok());
    await page.goto(new URL(articlePath(item), base).href);
    await dock.waitFor();
    await page.locator('#comments .rd-meta').first().waitFor();
    assert.equal(await page.locator('.reading-letter h1').first().textContent(), item.title);
    assert.equal(await page.locator('.reading-letter .cat-lead').allTextContents().then(rows => rows[0] || ''), item.summary || '');
    const same = await page.locator('.reading-letter .cat-markdown').evaluate((body, expected) => {
      const template = document.createElement('template');
      template.innerHTML = expected;
      const letters = body.cloneNode(true);
      for (const heading of letters.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
        heading.removeAttribute('id');
        heading.removeAttribute('tabindex');
      }
      for (const trigger of letters.querySelectorAll('.image-viewer-trigger')) {
        if (trigger.tagName === 'BUTTON') trigger.replaceWith(...trigger.childNodes);
        else {
          trigger.classList.remove('image-viewer-trigger');
          if (!trigger.classList.length) trigger.removeAttribute('class');
          trigger.removeAttribute('aria-label');
          trigger.removeAttribute('aria-haspopup');
        }
      }
      return letters.innerHTML === template.innerHTML;
    }, renderArticleMarkdown(item.bodyMarkdown));
    assert.equal(same, true, 'Real Markdown text, links and media survived mounting');
    const stats = (await (await statsResponse).json()).data;
    await showPostalRail();
    const online = postal.locator('#site-online');
    await online.waitFor();
    assert.equal(await online.textContent(), '在线 ' + new Intl.NumberFormat('zh-CN').format(stats.siteOnline) + ' 人');
    assert.equal(await page.locator('#site-online').count(), 1);
    assert.equal((await postal.locator('.postal-home').textContent()).trim(), '春日部邮局');
    assert.equal(await postal.locator('.postal-home').getAttribute('href'), '/');
    assert.equal(await writer.getAttribute('href'), '/admin/');
    await closePostalRail();
    await page.evaluate(() => document.fonts.ready);
    await settle();
  }
  async function measure(width, height) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => scrollTo(0, 0));
    await settle();
    const size = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector)?.getBoundingClientRect();
      const article = rect('.reading-letter'), rail = rect('.reading-tools');
      const comments = rect('#comments');
      const postal = document.querySelector('.postal-rail');
      const entry = rect(postal.querySelector('.postal-toggle').checkVisibility() ? '.postal-toggle' : '.footer-inner');
      return {
        viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth,
        article: [article.left, article.width, article.top],
        rail: rail && [rail.left, rail.width, rail.top, rail.height],
        commentLeft: comments.left,
        postalFixed: getComputedStyle(postal).position === 'fixed',
        entry: entry.toJSON(), progressRow: rect('.reading-dock-strip').toJSON()
      };
    });
    assert.ok(size.scrollWidth <= width + 1, JSON.stringify(size));
    assert.ok(Math.abs(size.commentLeft - size.article[0]) < 2, 'Article and comments align');
    assert.equal(await page.getByRole('progressbar', { name: '正文阅读进度' }).count(), 1);
    assert.equal(await tools.getByRole('progressbar').count(), 0, 'Progress is absent from the side/top navigation');
    assert.ok(size.postalFixed && size.entry.width > 0 && size.entry.left >= 0 && size.entry.right <= width / 2,
      'Postal controls remain fixed on the left ' + JSON.stringify(size));
    assert.ok(size.entry.top >= 0 && size.entry.bottom <= height &&
      (size.entry.bottom <= size.progressRow.top || size.entry.right <= size.progressRow.left),
      'Postal controls stay clear of the reading progress strip ' + JSON.stringify(size));
    if (size.rail) {
      if (width >= 960) assert.ok(size.rail[0] >= size.article[0] + size.article[1], JSON.stringify(size));
      else {
        assert.ok(size.rail[2] + size.rail[3] <= size.article[2] + 2, JSON.stringify(size));
        assert.ok(size.rail[3] <= 70, JSON.stringify(size));
      }
    } else {
      assert.ok(Math.abs(size.article[0] * 2 + size.article[1] - width) < 2, JSON.stringify(size));
    }
    return size;
  }
  async function dockPosition(label) {
    await settle();
    const m = await dock.evaluate(el => {
      const r = el.getBoundingClientRect();
      const header = document.querySelector('.site-header');
      const box = header.getBoundingClientRect();
      return { position: getComputedStyle(el).position, y: r.top, bottom: r.bottom, height: r.height,
        viewport: visualViewport.offsetTop + visualViewport.height, width: innerWidth, state: el.dataset.journey,
        hidden: document.documentElement.hasAttribute('data-nav-hidden'),
        headerPosition: getComputedStyle(header).position, headerY: box.top, headerBottom: box.bottom };
    });
    assert.equal(m.position, 'fixed', label);
    assert.ok(Math.abs(m.bottom - m.viewport) < 2 && m.y >= 0 && m.height > 0, label + ' ' + JSON.stringify(m));
    assert.equal(m.headerPosition, 'sticky', label);
    assert.ok(Math.abs(m.hidden ? m.headerBottom : m.headerY) < 1 && m.headerBottom < m.y, label + ' ' + JSON.stringify(m));
    return m;
  }
  async function openStudioFromRail() {
    await showPostalRail();
    await writer.click();
    await page.waitForURL('**/admin/');
    await page.getByRole('heading', { name: '站主写作台' }).waitFor();
    assert.equal(await dock.count(), 0);
    await page.goBack();
    await dock.waitFor();
    await postal.locator('#site-online:not([hidden])').waitFor({ state: 'attached' });
  }
  async function readMiddle() {
    await page.evaluate(() => {
      const body = document.querySelector('.cat-markdown').getBoundingClientRect();
      window.scrollBy(0, body.top + Math.max(0, body.height - innerHeight) * .45);
    });
    await page.waitForFunction(() => document.querySelector('.reading-dock').dataset.journey === 'travel');
    await page.waitForFunction(() => {
      const track = document.querySelector('.reading-stamp-track');
      const percent = Number(document.querySelector('.reading-progress').getAttribute('aria-valuenow'));
      const offset = parseFloat(getComputedStyle(track.querySelector('.reading-stamp')).left);
      return Math.abs(offset - track.clientWidth * percent / 100) < .9;
    });
    return dockPosition('mid-article');
  }
  async function readEnd() {
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction(() => document.querySelector('.reading-dock').dataset.journey === 'end');
    assert.equal(await bar.getAttribute('aria-valuenow'), '100');
    const rect = await dockPosition('comments');
    await showPostalRail();
    assert.ok(await writer.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }), 'Writer link remains reachable inside the fixed postal rail');
    await closePostalRail();
    return rect;
  }
  await open(first);
  let arrivals = 0;
  await page.exposeFunction('recordArrivalForVerification', () => { arrivals++; });
  await dock.locator('.reading-arrival').evaluate(el => el.addEventListener('animationstart', () => window.recordArrivalForVerification()));
  const picture = page.locator('.reading-postage-picture');
  const seasonalPicture = () => picture.evaluate(el => getComputedStyle(el).backgroundImage);
  const seasonalRoute = () => dock.evaluate(el => [...el.querySelectorAll('*')].flatMap(child =>
    ['', '::before', '::after'].map(pseudo => getComputedStyle(child, pseudo || null).backgroundImage)).join(' '));
  assert.match(await seasonalPicture(), /kasukabe\.webp/);
  assert.match(await seasonalRoute(), /kasukabe\.webp/);
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  assert.equal(await page.locator('html').getAttribute('data-season'), 'snow');
  assert.match(await seasonalPicture(), /kasukabe-snow\.webp/);
  assert.match(await seasonalRoute(), /kasukabe-snow\.webp/);
  await page.waitForFunction(() => [...document.querySelectorAll('.cat-markdown img')].filter(el => el.getBoundingClientRect().top < innerHeight + 200).every(img => img.complete && img.naturalWidth));
  for (const [width, height] of [[1920, 1080], [1440, 900], [1021, 900], [1020, 900], [851, 900], [390, 844], [320, 690]]) {
    const size = await measure(width, height);
    const start = await dockPosition('article top');
    assert.equal(start.hidden, false);
    assert.equal(start.state, 'start');
    assert.equal(await dock.count(), 1);
    assert.equal(await page.locator('.reading-receipt').count(), 0);
    if (width === 1440 || width === 390) {
      await page.screenshot({ path: output(width === 1440 ? 'reading-article-desktop.jpg' : 'reading-article-mobile.jpg'), type: 'jpeg', quality: 92 });
    }
    const middle = await readMiddle();
    assert.equal(middle.hidden, true);
    const percent = await bar.getAttribute('aria-valuenow');
    assert.ok(+percent > 0 && +percent < 100);
    if (width === 1440 || width === 390) await page.screenshot({
      path: output(width === 1440 ? 'reading-dock-desktop.jpg' : 'reading-dock-mobile.jpg'), type: 'jpeg', quality: 92
    });
    const last = await readEnd();
    assert.ok(Math.abs(middle.y - start.y) < 2 && Math.abs(last.y - start.y) < 2, 'Dock top is stable throughout reading');
    console.log('Viewport / dock top on entry, during reading, at comments / progress', size.viewport,
      [start.y,middle.y,last.y].map(Math.round), [0, +percent, 100]);
  }
  // Chromium exposes real CSS safe-area env values through its device emulation protocol.
  // A shorter viewport with a focused textarea covers layout, not the native keyboard itself.
  assert.equal(arrivals, 1, 'The real landing animation plays once across multiple trips down the same article');
  await page.setViewportSize({ width: 390, height: 844 });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 24 } });
  const safe = await dockPosition('24px safe area');
  const percentBox = await dock.locator('.reading-percent').boundingBox();
  assert.ok(percentBox.y + percentBox.height <= safe.viewport - 24, 'Percent clears the emulated home indicator');
  await page.setViewportSize({ width: 390, height: 500 });
  const comment = page.locator('#comments textarea').first();
  await comment.focus();
  assert.equal(await comment.evaluate(el => el === document.activeElement), true);
  await dockPosition('short viewport with focused comment');
  const submit = page.locator('#comments .rd-form button').first();
  await submit.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await settle();
  assert.ok(await submit.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= document.querySelector('.reading-dock').getBoundingClientRect().top &&
      el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }), 'Submit button is unobstructed while composing on a short viewport');
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  await cdp.detach();
  await measure(1440, 900);
  await open(plain);
  assert.equal(await tools.count(), 0);
  assert.equal(await outline.count(), 0);
  assert.equal(await toggle.count(), 0);
  await open(headed);
  await measure(1440, 900);
  const sections = page.locator('.reading-letter .cat-markdown :is(h1,h2,h3,h4,h5,h6)');
  const titles = await sections.allTextContents();
  assert.deepEqual(await outline.getByRole('link').allTextContents(), titles);
  assert.ok(titles.length);
  assert.equal(await bar.getAttribute('aria-valuenow'), '0');
  await page.evaluate(() => {
    const box = document.querySelector('.cat-markdown').getBoundingClientRect();
    window.scrollTo(0, window.scrollY + box.top + Math.max(0, box.height - innerHeight) / 2);
  });
  await page.waitForFunction(() => {
    const p = +document.querySelector('.reading-progress').getAttribute('aria-valuenow');
    return p > 0 && p < 100;
  });
  const mid = await bar.getAttribute('aria-valuenow');
  await page.locator('#comments').scrollIntoViewIfNeeded();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForFunction(() => document.querySelector('.reading-progress').getAttribute('aria-valuenow') === '100');
  console.log('Outline:', headed.id, titles.length, 'headings. No outline:', plain.id, 'Progress:', [0, +mid, 100]);

  await page.evaluate(() => scrollTo(0, 0));
  await measure(390, 844);
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await toggle.click();
  const chosen = Math.min(1, titles.length - 1);
  const anchor = outline.getByRole('link', { includeHidden: true }).nth(chosen);
  const hash = await anchor.getAttribute('href');
  await anchor.click();
  await page.waitForFunction(hash => location.hash === hash, hash);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await settle();
  const position = await sections.nth(chosen).boundingBox();
  const railBox = await tools.boundingBox();
  assert.ok(position.y >= railBox.y + railBox.height - 1 && position.y < 200, JSON.stringify({ position, railBox }));
  assert.equal(await anchor.getAttribute('aria-current'), 'location');
  assert.equal(await sections.nth(chosen).evaluate(el => el === document.activeElement), true);
  await page.reload();
  await tools.waitFor();
  await settle();
  const afterReload = await sections.nth(chosen).boundingBox();
  const railAfterReload = await tools.boundingBox();
  assert.ok(afterReload.y >= railAfterReload.y + railAfterReload.height - 1 &&
    afterReload.y < railAfterReload.y + railAfterReload.height + 48, 'Reloaded section is visible below mobile tools: ' + afterReload.y);
  const direct = await context.newPage();
  try {
    await direct.goto(new URL(articlePath(headed) + '#comments', base).href);
    await direct.locator('#comments .rd-meta').first().waitFor();
    await direct.waitForFunction(() => {
      const rect = document.querySelector('#comments')?.getBoundingClientRect();
      const header = document.querySelector('.site-header').getBoundingClientRect();
      const dock = document.querySelector('.reading-dock')?.getBoundingClientRect();
      return rect && dock && rect.top >= header.bottom - 1 && rect.top + 50 < dock.top;
    }, null, { timeout: 5000 });
    await direct.waitForFunction(() => document.querySelector('.reading-dock')?.dataset.journey === 'end');
    assert.equal(await direct.locator('.reading-arrival-ink').count(), 0, 'Direct comments visit yields a settled seal');
  } finally { await direct.close(); }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settle();
  const animations = await page.locator('.reading-page').evaluate(el => el.getAnimations({ subtree: true })
    .filter(a => a.playState === 'running').map(a => [a.effect.target?.className, a.transitionProperty || a.animationName]));
  assert.deepEqual(animations, [], 'Reduced motion disables article animations: ' + JSON.stringify(animations));
  assert.equal(await page.locator('.reading-postage').evaluate(el => getComputedStyle(el).animationName), 'none');
  await readEnd();
  assert.deepEqual(await dock.evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === 'running').map(a => a.animationName || a.transitionProperty)), []);
  assert.equal(await dock.locator('.reading-stamp').evaluate(el => getComputedStyle(el).transitionProperty), 'none');
  await page.locator('.reading-letter .cat-crumb a[href="/articles"]').click();
  await page.waitForURL('**/articles');
  assert.equal(await page.locator('.reading-layout,.reading-tools,.reading-dock,#comments').count(), 0);
  await postal.locator('#site-online:not([hidden])').waitFor({ state: 'attached' });
  assert.equal(await footer.evaluate(el => getComputedStyle(el).position), 'static');
  assert.equal(await footer.locator('.reading-dock-strip').count(), 0);
  await page.locator('.cat-title-link[href^="/articles/"]').first().waitFor();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await settle();
  const listHeader = page.locator('.site-header');
  assert.ok(Math.abs(await listHeader.evaluate(el => el.getBoundingClientRect().bottom)) < 1);
  await page.evaluate(() => scrollBy(0, -40));
  await settle();
  assert.ok(Math.abs(await listHeader.evaluate(el => el.getBoundingClientRect().top)) < 1);
  await page.goBack();
  await tools.waitFor();
  assert.equal(await page.locator('.reading-tools').count(), 1);
  assert.equal(await dock.count(), 1);
  assert.equal(await page.locator('.reading-letter h1').first().textContent(), headed.title);
  await openStudioFromRail();
  assert.deepEqual(errors, []);
  console.log('Passed: real Markdown/media and online count, sticky website header, viewport-bottom dock, responsive footer layout, optional outline, centered unheaded article, snow, wide/mobile layouts, anchored section, focus, Escape, route cleanup, back, reduced motion, no JS page errors.');
} finally {
  await browser.close();
}
