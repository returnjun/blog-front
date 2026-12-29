import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { articleTypes, formatFor } from '../public/catalog-elements.js';

const { QA_OUT, PLAYWRIGHT_PATH, BROWSER_EXECUTABLE } = process.env;
const baseURL = process.env.BLOG_PREVIEW_URL || 'http://127.0.0.1:5173';
const backend = process.env.BACKEND_ORIGIN || 'http://127.0.0.1:8091';
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });

async function read(path, origin) {
  const response = await fetch(new URL('/api/v1/' + path, origin));
  assert.equal(response.status, 200, path);
  const { code, data } = await response.json();
  assert.equal(code, '0000', path);
  return data;
}
async function compare(path, fields = data => data) {
  const [direct, proxy] = await Promise.all([read(path, backend), read(path, baseURL)]);
  assert.deepEqual(fields(proxy), fields(direct), path);
  return direct;
}

const articles = (type = '') => 'articles?page=1&size=5' + (type ? '&type=' + type : '');
const articleFields = data => [data.total, data.items.map(a =>
  [a.id, a.slug, a.title, a.summary, a.articleType, a.publishedAt, a.coverMediaId])];
const latest = await compare(articles(), articleFields);
const dates = formatFor(await compare('settings', settings => settings.site_timezone));
const [albums, activity, links] = await Promise.all(['albums', 'activity', 'friend-links'].map(path => compare(path)));
const covers = albums.filter(a => a.coverMediaId).slice(0, 3);
assert.ok(covers.length, '需要带封面的公开相册');
console.log('Java + proxy 200 / 0000', covers.map(a => [a.title, a.photoCount]),
  activity.startDate, activity.endDate, activity.total, activity.activeDays, 'links', links.length);

const errors = [];
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
async function open(width, touch = false) {
  const page = await browser.newPage({ baseURL, locale: 'zh-CN', hasTouch: touch, isMobile: touch,
    viewport: { width, height: 844 } });
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  const articleRequests = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/v1/articles') articleRequests.push(request.url());
  });
  await page.goto('/');
  await ready(page);
  assert.deepEqual(articleRequests, [], '首屏应复用服务端的文章快照');
  await verifyInbox(page);
  await verifyPostalRail(page);
  return page;
}
async function verifyInbox(page, type = '') {
  await page.locator('.letter-list[aria-busy="false"]').waitFor();
  const path = articles(type);
  const { items, total } = type ? await compare(path, articleFields) : latest;
  assert.equal(items.length, Math.min(total, 5));
  assert.equal(await page.locator('.inbox-pager, .inbox-prev, .inbox-next').count(), 0, '首页来信不应包含分页控件');
  assert.equal(await page.locator('.mail-tabs [aria-pressed=true]').getAttribute('data-type'), type);
  const rows = await page.locator('.letter-row').evaluateAll(nodes => nodes.map(row => ({
    href: row.getAttribute('href'), title: row.querySelector('h3').textContent,
    latest: row.querySelector('.letter-latest')?.textContent || '',
    type: row.querySelector('.letter-type')?.textContent,
    date: row.querySelector('time')?.textContent,
    summary: row.querySelector('p')?.textContent || '',
    cover: row.querySelector('img.cover')?.getAttribute('src') || ''
  })));
  assert.deepEqual(rows, items.map((a, index) => ({
    href: '/articles/' + encodeURIComponent(a.slug), title: a.title,
    latest: index === 0 ? '最新' : '', type: articleTypes[a.articleType],
    date: dates.format(new Date(a.publishedAt)), summary: a.summary || '',
    cover: a.coverMediaId ? '/media/' + a.coverMediaId : ''
  })), path);
  await verifyLetterLayout(page);
  await verifyColumns(page);
  console.log(path, '200 / 0000', total, items.map(a => a.id));
}
async function verifyLetterLayout(page) {
  const { fonts, clipped } = await page.locator('.letter-list').evaluate(list => ({
    fonts: [...list.querySelectorAll('h3')].map(title => {
      const style = getComputedStyle(title);
      return [style.fontSize, style.fontWeight, style.lineHeight].join(' ');
    }),
    clipped: [...list.querySelectorAll('h3, p, time, .letter-type, .cover')].filter(node =>
      !node.checkVisibility() || node.scrollHeight > node.clientHeight + 1 ||
      node.scrollWidth > node.clientWidth + 1).map(node => node.textContent || node.src)
  }));
  assert.ok(new Set(fonts).size <= 1, '所有来信应使用一致的标题样式');
  assert.deepEqual(clipped, [], page.viewportSize().width + 'px 来信内容不应截断');
}
async function ready(page) {
  await page.locator('.letter-list[aria-busy="false"]').waitFor();
  await page.locator('.friend-body:not([aria-busy])').waitFor({ state: 'attached' });
  await page.locator('.album-previews').waitFor();
  await page.locator('.activity-dates button').last().waitFor();
  await page.locator('.wc-body:not([aria-busy])').waitFor({ state: 'attached' });
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('.train-journey').count(), 4);
  assert.equal(await page.locator('.home-friends').isVisible(), links.length > 0);
}
async function capture(page, name, fullPage = false) {
  if (!QA_OUT) return;
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter(animation => animation.animationName === 'train-arrival').map(animation => animation.finished)));
  await page.screenshot({ path: join(QA_OUT, name + '.jpg'), quality: 92, fullPage });
}
async function bottom(page) {
  await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await page.locator('.home-back-top').waitFor();
}
async function top(page, touch = false) {
  const button = page.locator('.home-back-top');
  if (touch) await button.tap();
  else await button.click();
  await page.waitForFunction(() => !scrollY && document.activeElement === document.querySelector('main'));
  await page.waitForFunction(() => document.querySelector('.site-header').getBoundingClientRect().top === 0);
  assert.ok(await button.isHidden());
}
async function resize(page, width, height = 844) {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function verifyColumns(page) {
  const { width } = page.viewportSize();
  const { type, count, overflow, today, cards, tools } = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
    const slots = ['.inbox', '.home-albums', '.home-pocket', '.daily', '.time-train', '.public-activity', '.weather-card'];
    const root = document.documentElement;
    return { type: document.querySelector('.mail-tabs [aria-pressed=true]').textContent,
      count: document.querySelectorAll('.letter-row').length,
      overflow: root.scrollWidth - root.clientWidth, today: rect('.home-today'), cards: slots.map(rect),
      tools: [rect('.pocket-focus'), rect('.pocket-future')] };
  });
  const [inbox, albums, pocket, daily, train, activity, weather] = cards;
  const check = (condition, label) => assert.ok(condition, width + 'px ' + type + ' ' + count + '篇 ' + label);
  const near = (a, b) => Math.abs(a - b) <= 1;
  const paired = (left, right) => left.right < right.left && near(left.top, right.top) && near(left.bottom, right.bottom);
  const stacked = (upper, lower) => upper.bottom < lower.top && near(upper.left, lower.left) && near(upper.right, lower.right);
  check(overflow === 0, '页面横向溢出');
  check(cards.every(card => card.width > 0 && card.height > 0), '卡片不可见');
  if (width <= 900) {
    check(cards.every((card, i) => !i || card.top > cards[i - 1].bottom), '单列顺序');
    check(paired(...tools), '手机工具并排');
  } else {
    check(near(today.top, daily.top) && daily.bottom <= weather.top + 1 && near(today.bottom, weather.bottom),
      '邮戳和天气应在右上方依次排列');
    check(stacked(inbox, albums), '相册应在来信正下方');
    if (count >= 4) {
      check(inbox.right < today.left && near(inbox.top, today.top) && near(inbox.bottom, pocket.bottom),
        '来信与右侧三张卡片的上下边缘应对齐');
      check(stacked(today, train) && stacked(train, pocket), '右栏应依次为今日邮戳与天气、时间列车、工具口袋');
      check(paired(...tools), '右栏工具应横向并排');
      check(paired(albums, activity) && stacked(pocket, activity), '创作足迹应在工具下方并与相册对齐');
    } else {
      check(paired(inbox, today) && paired(albums, pocket) && paired(train, activity), '短列表双栏三行应分别对齐');
      check(stacked(today, pocket) && train.top > albums.bottom, '短列表的列车与足迹应在相册和工具下方');
      check(stacked(...tools), '短列表工具应竖排');
    }
  }
}
async function verifyPostalRail(page) {
  const { width, height } = page.viewportSize();
  const rail = page.locator('.postal-rail');
  assert.equal(await rail.evaluate(el => getComputedStyle(el).position), 'fixed');
  assert.equal(await page.locator('#site-online').count(), 1);
  assert.equal(await rail.locator('.postal-status').textContent(), '在线');
  const box = await rail.boundingBox();
  const margin = (await page.locator('.home').boundingBox()).x;
  const folded = await rail.locator('.postal-toggle').isVisible();
  const headerHeight = (await page.locator('.site-header').boundingBox()).height;
  const expectedTop = Math.max(headerHeight + 12, height * .38 - box.height / 2);
  assert.ok(box.x >= 0 && Math.abs(box.y - expectedTop) < 1 && box.y + box.height <= height,
    width + 'px 邮局应固定在左侧偏上，避开导航');
  assert.ok(folded ? box.x + box.width <= 28 : box.x + box.width < margin, width + 'px 邮局遮挡内容');
  if (width >= 1280) assert.equal(folded, false, '有足够空间时写作台可直接点击');
  const entry = folded ? rail.locator('.postal-toggle') : rail.locator('.postal-studio');
  assert.ok(await entry.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }), width + 'px 邮局入口应可点击');
}
async function geometry(page, timer = false) {
  await verifyColumns(page);
  await verifyPostalRail(page);
  const { width } = page.viewportSize();
  const { mode, right, viewport, activityBottom, actions } = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
    return { mode: document.body.dataset.homeActions, right: rect('.home').right, viewport: document.documentElement.clientWidth,
      activityBottom: rect('.public-activity').bottom, actions: ['.home-back-top', '#focus-indicator', '.radio-mini'].map(rect) };
  });
  const check = (condition, label) => assert.ok(condition, width + 'px ' + label);
  const [back, clock, radio] = actions;
  check(!!clock.width === timer, '跨页专注状态');
  if (mode === 'footer') {
    check(back.right < radio.left && back.bottom > radio.top && radio.bottom > back.top, '电台与回顶并排');
    check(back.top > activityBottom, '页尾按钮覆盖足迹');
  } else {
    let last = 0;
    for (const box of actions.filter(box => box.width)) {
      check(box.left >= right && box.right <= viewport, '侧边按钮超出留白 ' + JSON.stringify(box));
      check(box.top > last && box.bottom <= 844, '侧边按钮重叠');
      last = box.bottom;
    }
  }
  return mode;
}
async function radioPanel(page) {
  await page.locator('.radio-open').click();
  const panel = page.locator('#radio-panel');
  await panel.waitFor();
  const box = await panel.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width && box.y >= 0);
  await page.locator('.radio-close').click();
  await panel.waitFor({ state: 'hidden' });
}

try {
  const html = await browser.newPage({ baseURL, javaScriptEnabled: false });
  await html.goto('/');
  assert.deepEqual(await html.locator('#main article h2 a').allTextContents(), latest.items.map(a => a.title));
  assert.deepEqual(await html.locator('#main article p').allTextContents(), latest.items.map(a => a.summary).filter(Boolean));
  const snapshot = JSON.parse(await html.locator('#public-snapshot').textContent());
  assert.deepEqual(articleFields(snapshot['/' + articles()]), articleFields(latest));
  await html.close();
  const page = await open(1628);
  await resize(page, 1440, 540);
  await verifyPostalRail(page);
  await resize(page, 844, 390);
  await verifyPostalRail(page);
  await page.locator('.postal-toggle').click();
  const menu = await page.locator('#postal-links').boundingBox();
  assert.ok(menu.y > (await page.locator('.site-header').boundingBox()).height && menu.y + menu.height <= 390,
    '横屏展开邮局菜单时应避开导航并完整显示');
  await page.keyboard.press('Escape');
  await resize(page, 1628);
  await capture(page, 'sun-full', true);
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  assert.ok(await page.locator('.home-back-top').isHidden());
  for (const type of ['TECH', 'LIFE', 'DIARY', '']) {
    await page.locator('.mail-tabs [data-type="' + type + '"]').click();
    await verifyInbox(page, type);
    for (const width of [390, 900, 901, 2024, 2560]) {
      await resize(page, width);
      await verifyLetterLayout(page);
      await verifyColumns(page);
    }
    await resize(page, 1628);
  }
  console.log('全部、技术、生活、日记的桌面与手机排布通过');
  assert.deepEqual(await page.locator('.preview-label strong').allTextContents(), covers.map(a => a.title));
  assert.deepEqual(await page.locator('.preview-count').allTextContents(), covers.map(a => a.photoCount + ' 张照片'));
  await page.locator('.home-albums').scrollIntoViewIfNeeded();
  const images = page.locator('.album-previews img');
  assert.ok(await images.count());
  await images.evaluateAll(nodes => Promise.all(nodes.map(node => node.decode())));
  const days = page.locator('.activity-dates button');
  assert.equal(await days.count(), activity.days.length);
  assert.deepEqual(await page.locator('.activity-totals b').allTextContents(), [activity.total, activity.activeDays].map(String));
  const period = page.locator('.activity-period');
  const range = await period.textContent();
  await days.last().press('ArrowLeft');
  assert.equal(await period.textContent(), (await days.nth(-2).getAttribute('aria-label')).split('，')[0]);
  await days.nth(-2).blur();
  assert.equal(await period.textContent(), range);
  const widths = [280, 320, 360, 390, 541, 768, 900, 901, 1024, 1280, 1366, 1395, 1396, 1440, 1619, 1620, 1628, 1920, 2024, 2560];
  const modes = new Set();
  for (const width of widths) {
    await resize(page, width);
    await verifyLetterLayout(page);
    await bottom(page);
    modes.add(await geometry(page));
  }
  assert.deepEqual(modes, new Set(['footer', 'compact', 'full']));
  console.log('布局、键盘、照片解码通过', widths);
  await resize(page, 1628);
  await top(page);
  await capture(page, 'snow-full', true);
  await bottom(page);
  await page.waitForFunction(() => document.querySelector('.site-header').getBoundingClientRect().bottom <= 0);
  await capture(page, 'desktop');
  await page.locator('.pocket-focus').click();
  await page.locator('.focus-toggle').click();
  assert.equal(await page.locator('body').getAttribute('data-home-actions'), null);
  await page.locator('.site-nav a[href="/"]').click();
  await ready(page);
  await page.locator('#focus-indicator strong:not(:empty)').waitFor();
  await bottom(page);
  await page.waitForFunction(() => document.querySelector('.site-header').getBoundingClientRect().bottom <= 0);
  await geometry(page, true);
  await capture(page, 'active');
  await radioPanel(page);
  if (QA_OUT) {
    await top(page);
    const { height } = await page.locator('.home-columns').boundingBox();
    await page.setViewportSize({ width: 1628, height: Math.ceil(height + 40) });
    await page.locator('.home-columns').evaluate(el => scrollTo(0, scrollY + el.getBoundingClientRect().top - 20));
    await page.waitForFunction(() => document.querySelector('.site-header').getBoundingClientRect().bottom <= 0);
    await capture(page, 'dashboard');
  }
  for (const width of [1440, 1396, 1366, 390, 1620]) {
    await resize(page, width);
    await bottom(page);
    await geometry(page, true);
    if (width === 1440) await capture(page, 'compact');
  }
  await page.locator('#focus-indicator a').click();
  await page.locator('.focus-toggle').click();
  await page.locator('.site-nav a[href="/"]').click();
  await ready(page);
  await page.locator('#focus-indicator').getByText(/已暂停/).waitFor();
  assert.equal(await page.locator('#focus-indicator[data-paused]').count(), 1);
  for (const width of [1620, 1396]) {
    await resize(page, width);
    await bottom(page);
    await geometry(page, true);
    if (width === 1396) await capture(page, 'paused');
  }
  await page.close();
  const phone = await open(390, true);
  await phone.getByRole('radio', { name: '雪天', exact: true }).check();
  await phone.locator('.mail-tabs [data-type="LIFE"]').tap();
  await verifyInbox(phone, 'LIFE');
  await phone.locator('.inbox a[href="/articles"]').tap();
  await phone.locator('.cat-query').waitFor();
  await phone.goBack();
  await ready(phone);
  await verifyInbox(phone, 'LIFE');
  await phone.locator('.mail-tabs [data-type=""]').tap();
  await verifyInbox(phone);
  await phone.locator('.home-albums').evaluate(el => scrollTo(0, el.getBoundingClientRect().top + scrollY - 16));
  await phone.waitForFunction(() => document.querySelector('.site-header').getBoundingClientRect().bottom <= 0);
  await phone.locator('.album-previews img').evaluateAll(nodes => Promise.all(nodes.map(node => node.decode())));
  await capture(phone, 'mobile');
  await bottom(phone);
  await geometry(phone);
  await capture(phone, 'mobile-footer');
  await radioPanel(phone);
  await top(phone, true);
  await capture(phone, 'mobile-full', true);
  await phone.locator('.pocket-future').tap();
  await phone.waitForURL('**/tools/future-letter');
  assert.ok(await phone.locator('.home-back-top').isHidden());
  assert.equal(await phone.locator('body').getAttribute('data-home-actions'), null);
  assert.deepEqual(errors, []);
  console.log('跨页运行和暂停、电台开合、桌面和触屏回顶、未来信入口、路由清理通过');
} finally {
  await browser.close();
}
