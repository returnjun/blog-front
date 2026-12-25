import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { renderArticleMarkdown } from '../public/article-markdown.js';

// Run against the local visitor site and the same Java process as its proxy.
const { QA_OUT, PLAYWRIGHT_PATH, BROWSER_EXECUTABLE } = process.env;
const baseURL = process.env.BLOG_PREVIEW_URL || 'http://127.0.0.1:5173';
const backend = process.env.BACKEND_ORIGIN || 'http://127.0.0.1:8091';
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });

async function get(path, origin) {
  const response = await fetch(new URL('/api/v1' + path, origin));
  assert.equal(response.status, 200, path);
  const { code, data } = await response.json();
  assert.equal(code, '0000');
  return data;
}
const list = await get('/articles?page=1&size=100', backend);
let article;
let path;
for (const item of list.items) {
  path = '/articles/' + encodeURIComponent(item.slug);
  const detail = await get(path, backend);
  if (renderArticleMarkdown(detail.bodyMarkdown).match(/<h[1-6]>/g)?.length >= 4) {
    article = detail;
    break;
  }
}
assert.ok(article, '需要有多个章节的真实公开长文');
assert.deepEqual(await get(path, baseURL), article);
console.log('Java + proxy HTTP 200 / 0000', list.total, 'public articles, verified', article.id, path, article.title);

const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const errors = [];
async function open(mobile) {
  const context = await browser.newContext({
    baseURL, locale: 'zh-CN', viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile, hasTouch: mobile
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(path);
  await page.locator('#comments .rd-meta').first().waitFor();
  assert.equal(await page.locator('.reading-letter h1').first().textContent(), article.title);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function check(page, hidden) {
  const view = await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const header = document.querySelector('.site-header');
    const rail = document.querySelector('.reading-tools');
    await Promise.all([header, rail].filter(Boolean).flatMap(el => el.getAnimations().map(a => a.finished.catch(() => {}))));
    const box = header.getBoundingClientRect();
    const root = document.documentElement;
    return {
      width: innerWidth, scrollWidth: root.scrollWidth, y: scrollY, height: box.height, top: box.top, bottom: box.bottom,
      inset: parseFloat(getComputedStyle(root).scrollPaddingTop), rail: rail?.getBoundingClientRect().top,
      progress: document.querySelector('.reading-progress')?.getAttribute('aria-valuenow'),
      documentTop: document.querySelector('main').getBoundingClientRect().top + scrollY
    };
  });
  const label = JSON.stringify(view);
  assert.ok(view.scrollWidth <= view.width + 1, label);
  assert.ok(Math.abs(hidden ? view.bottom : view.top) < 1, label);
  assert.ok(Math.abs(view.inset - view.bottom) < 1, label);
  if (view.rail != null && view.y > 300) {
    assert.ok(Math.abs(view.rail - view.bottom - (view.width < 960 ? 4 : 20)) < 1, label);
  }
  return view;
}
async function shot(page, name) {
  if (QA_OUT) await page.screenshot({ path: join(QA_OUT, name + '.jpg'), quality: 92 });
}
async function jump(page, index) {
  const menu = page.locator('.reading-outline-toggle');
  await menu.tap();
  const link = page.locator('.reading-outline-link').nth(index);
  const hash = await link.getAttribute('href');
  await link.tap();
  await page.waitForFunction(hash => location.hash === hash, hash);
  return hash;
}
async function section(page, hash) {
  const view = await check(page, true);
  const title = await page.locator(hash).boundingBox();
  const rail = await page.locator('.reading-tools').boundingBox();
  assert.ok(title.y >= rail.y + rail.height && title.y <= rail.y + rail.height + 25, JSON.stringify({ view, title, rail }));
  assert.equal(await page.locator('.reading-outline-link[aria-current]').getAttribute('href'), hash);
  return view;
}
try {
  const page = await open(false);
  for (const width of [320, 390, 959, 960, 999, 1000, 1440]) {
    await page.evaluate(() => scrollTo(0, 0));
    await page.setViewportSize({ width, height: 800 });
    const start = await check(page, false);
    await page.evaluate(() => scrollTo(0, 580));
    const down = await check(page, true);
    assert.equal(down.documentTop, start.documentTop);
    await page.evaluate(() => scrollBy(0, -7));
    await check(page, true);
    await page.evaluate(() => scrollBy(0, -10));
    const up = await check(page, false);
    assert.equal(up.documentTop, start.documentTop);
    console.log(width, 'header / outline down / outline up', start.height, down.rail, up.rail);
  }
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 200);
  await page.waitForFunction(() => scrollY > 600);
  const folded = await check(page, true);
  await shot(page, 'desktop-reading');
  await page.mouse.move(420, 2);
  const restored = await check(page, false);
  assert.equal(restored.progress, folded.progress);
  assert.equal(restored.y, folded.y);
  await shot(page, 'desktop-navigation');
  await page.locator('.search-trigger').click();
  await page.keyboard.press('Escape');
  await page.mouse.click(8, 380);
  await page.locator('main').evaluate(el => el.focus({ preventScroll: true }));
  await page.evaluate(() => scrollBy(0, 100));
  await check(page, true);
  await page.keyboard.press('Shift+Tab');
  await check(page, false);
  assert.equal(await page.locator('.site-header :focus-visible').count(), 1);
  await page.evaluate(() => scrollBy(0, 150));
  await check(page, false);
  await page.keyboard.press('Tab');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const selector of ['.site-header', '.reading-tools']) {
    assert.equal(await page.locator(selector).evaluate(el => getComputedStyle(el).transitionProperty), 'none');
  }
  await page.locator('.site-nav a[href="/tools"]').click();
  await page.locator('.pocket-focus').waitFor();
  assert.equal((await check(page, false)).y, 0);
  // 断网时首次打开尚未加载的页面，不能让应用永久停留在加载文案。
  await page.context().setOffline(true);
  try {
    await page.locator('.site-nav a[href="/albums"]').click();
    await page.getByRole('heading', { name: '页面未能加载' }).waitFor();
  } finally {
    await page.context().setOffline(false);
  }
  await page.getByRole('button', { name: '重新加载', exact: true }).click();
  await page.locator('.album-index').waitFor();
  console.log('Offline route and retry verified');
  await page.goto('/admin/');
  assert.equal(await page.locator('.site-header').evaluate(el => getComputedStyle(el).position), 'static');
  await page.context().close();

  const mobile = await open(true);
  const cdp = await mobile.context().newCDPSession(mobile);
  const swipe = async distance => {
    const x = 210;
    const from = distance > 0 ? 660 : 210;
    const send = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y ? [{ x, y }] : [] });
    await send('touchStart', from);
    for (let i = 1; i <= 14; i++) await send('touchMove', Math.round(from - distance * i / 14));
    // Hold before lifting to avoid kinetic scrolling into another chapter.
    await new Promise(resolve => setTimeout(resolve, 160));
    await send('touchEnd');
  };
  await swipe(500);
  await check(mobile, true);
  await shot(mobile, 'mobile-reading');
  await swipe(-110);
  await check(mobile, false);
  await shot(mobile, 'mobile-navigation');
  await swipe(250);
  await check(mobile, true);
  await section(mobile, await jump(mobile, 3));
  const hash = await jump(mobile, 1);
  const before = await section(mobile, hash);
  await shot(mobile, 'mobile-chapter');
  await mobile.keyboard.press('/');
  await mobile.locator('#search-keyword').fill(article.title);
  await mobile.keyboard.press('Enter');
  await mobile.locator('.cat-title-link').filter({ hasText: article.title }).first().waitFor();
  await check(mobile, false);
  await mobile.goBack();
  await mobile.locator('#comments .rd-meta').first().waitFor();
  await mobile.waitForFunction(y => Math.abs(scrollY - y) < 2, before.y);
  const after = await section(mobile, hash);
  assert.equal(after.progress, before.progress);
  console.log('Touch, both chapter directions, search and back', hash, before.y, after.y, after.progress + '%');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
