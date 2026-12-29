import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { renderArticleMarkdown } from '../public/article-markdown.js';

const { PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, QA_OUT } = process.env;
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const baseURL = process.env.BLOG_PREVIEW_URL || 'http://127.0.0.1:5173';
const backend = process.env.BACKEND_ORIGIN || 'http://127.0.0.1:8091';
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });
async function get(path, origin = backend) {
  const response = await fetch(new URL('/api/v1' + path, origin));
  assert.equal(response.status, 200);
  const { code, data } = await response.json();
  assert.equal(code, '0000');
  return data;
}
const articlePath = item => '/articles/' + encodeURIComponent(item.slug);
const list = await get('/articles?page=1&size=100');
let article, plain;
for (const item of list.items.sort((a, b) => Number(b.title.includes('finish_reason')) - Number(a.title.includes('finish_reason')))) {
  const detail = await get(articlePath(item));
  const html = renderArticleMarkdown(detail.bodyMarkdown);
  if (!/<h[1-6]>/.test(html)) plain ??= detail;
  else if (html.includes('<pre>') && html.includes('<table>') && html.split('<tr>').length > 4) article ??= detail;
  if (article && plain) break;
}
assert.ok(article && plain, '需要含代码与表格的多章节文章和无章节文章');
for (const item of [article, plain]) {
  assert.deepEqual(await get(articlePath(item), baseURL), item);
  console.log('Java + proxy HTTP 200 / 0000', item.id, item.title);
}

const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const errors = [];
async function open(mobile) {
  const page = await browser.newPage({
    baseURL, locale: 'zh-CN', viewport: mobile ? { width: 390, height: 844 } : { width: 1526, height: 590 },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 1 : 1.25
  });
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(8000);
  await page.goto(articlePath(article));
  await ready(page, article);
  return page;
}
async function ready(page, item) {
  await page.locator('#comments .rd-meta').first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('.cat-letter-head h1').textContent(), item.title);
  assert.equal(await page.locator('.reading-width').count(), 1);
}
async function shot(page, name) {
  if (QA_OUT) await page.screenshot({ path: join(QA_OUT, name + '.jpg'), quality: 91 });
}
async function measure(page) {
  const result = await page.evaluate(async () => {
    const rect = selector => document.querySelector(selector)?.getBoundingClientRect();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.all([...document.querySelectorAll('.site-header, .reading-tools')]
      .flatMap(el => el.getAnimations().map(a => a.finished.catch(() => {}))));
    const box = rect('.reading-letter'), comments = rect('#comments'), text = rect('.cat-markdown');
    const trigger = rect('.reading-width-trigger'), panel = rect('.reading-width-panel');
    const player = rect('.radio-mini'), dock = rect('.reading-dock');
    const intersectsPostal = selector => {
      const el = document.querySelector(selector);
      if (!el.checkVisibility()) return false;
      const rail = el.getBoundingClientRect();
      return [trigger, panel, rect('.reading-progress')].some(control => control.width && control.height &&
        control.right > rail.left && control.left < rail.right && control.bottom > rail.top && control.top < rail.bottom);
    };
    const side = document.querySelector('.reading-layout').dataset.outline === 'side';
    return {
      viewport: innerWidth, overflow: document.documentElement.scrollWidth - innerWidth,
      left: box.x, right: box.right, width: Math.round(text.width),
      size: document.querySelector('.reading-width-size').textContent,
      aligned: Math.abs(box.x - comments.x) < 1 && Math.abs(box.width - comments.width) < 1,
      playerClear: !player?.width || (side ? player.left >= box.right :
        player.top >= dock.top && player.left >= rect('.reading-arrival').right),
      postalClear: !intersectsPostal('.postal-toggle') && !intersectsPostal('.footer-inner'),
      accessible: panel.left >= 0 && panel.right <= innerWidth && panel.top >= 0 && trigger.bottom <= innerHeight,
      placement: document.querySelector('.reading-layout').dataset.outline,
      header: rect('.site-header').bottom,
      row: rect('.cat-markdown tr:nth-child(3)')?.top
    };
  });
  const label = JSON.stringify(result);
  assert.ok(result.overflow <= 1 && result.aligned && result.accessible && result.playerClear && result.postalClear, label);
  assert.equal(result.size, result.width + ' px', label);
  return result;
}
const trigger = page => page.getByRole('button', { name: '页宽', exact: true });
const choose = (page, name) => page.getByRole('button', { name, exact: true }).click();
const range = page => page.getByRole('slider', { name: '正文宽度' });
const position = page => page.getByRole('checkbox', { name: '把目录移到顶部' });
const scrollToRow = page => page.locator('.cat-markdown tr:nth-child(3)').first()
  .evaluate(el => scrollBy(0, el.getBoundingClientRect().top - 20));

try {
  const page = await open(false);
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  await page.evaluate(() => scrollTo(0, 170));
  const initial = await measure(page);
  await shot(page, 'desktop-default');
  await trigger(page).click();
  assert.equal(await range(page).inputValue(), '50');
  const painted = () => range(page).evaluate(el => el.style.getPropertyValue('--range-fill'));
  assert.equal(await painted(), '50%');
  await shot(page, 'desktop-controls');
  await choose(page, '标准');
  const standard = await measure(page);
  assert.equal(await painted(), '0%');
  assert.equal(standard.width, 730);
  await page.keyboard.press('Escape');
  assert.ok(await trigger(page).evaluate(el => el === document.activeElement));
  await shot(page, 'desktop-standard');
  await trigger(page).click();
  await choose(page, '满宽');
  const full = await measure(page);
  assert.equal(await painted(), '100%');
  await choose(page, '关闭页宽设置');
  await shot(page, 'desktop-full');
  await trigger(page).click();
  await position(page).check();
  const maximum = await measure(page);
  assert.ok(standard.width < initial.width && initial.width < full.width && full.width < maximum.width);
  assert.equal(maximum.placement, 'top');
  console.log('1526 px', [standard.width, initial.width, full.width, maximum.width]);
  await page.keyboard.press('Escape');
  await shot(page, 'desktop-top');
  await page.locator('.reading-outline-toggle').click();
  await page.locator('.reading-outline-link').nth(1).click();
  const heading = await page.locator('.cat-markdown :target').boundingBox();
  const bar = await page.locator('.reading-tools').boundingBox();
  assert.ok(heading.y >= bar.y + bar.height && heading.y < bar.y + bar.height + 45);
  await trigger(page).click();
  await position(page).uncheck();
  await choose(page, '标准');
  await scrollToRow(page);
  const before = await measure(page);
  assert.ok(Math.abs(before.row - 20) < 1 && before.header === 0, JSON.stringify(before));
  const track = await range(page).boundingBox();
  await page.mouse.move(track.x + 8, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * .78, track.y + track.height / 2, { steps: 16 });
  await page.mouse.up();
  const dragged = await measure(page);
  assert.ok(Math.abs(dragged.row - before.row) < 6 && dragged.header === 0, JSON.stringify(dragged));
  const picked = Number(await range(page).inputValue());
  assert.ok(picked > 60 && picked < 99);
  await range(page).press('ArrowRight');
  assert.equal(Number(await range(page).inputValue()), picked + 1);
  await page.reload();
  await ready(page, article);
  await trigger(page).click();
  assert.equal(Number(await range(page).inputValue()), picked + 1);
  console.log('Drag + keyboard + reload', picked + 1, 'row before/after', before.row, dragged.row);
  await choose(page, '标准');
  await page.keyboard.press('Escape');
  await scrollToRow(page);
  await measure(page);
  await page.keyboard.press('/');
  await page.locator('#search-keyword').fill(plain.title);
  await page.keyboard.press('Enter');
  await page.locator('.cat-title-link').filter({ hasText: plain.title }).first().click();
  await ready(page, plain);
  await trigger(page).click();
  assert.equal(await position(page).count(), 0);
  await choose(page, '满宽');
  const plainWidth = await measure(page);
  assert.ok(Math.abs(plainWidth.left + plainWidth.right - plainWidth.viewport) < 1);
  await page.goBack();
  await page.locator('.cat-title-link').first().waitFor();
  assert.equal(await page.locator('.reading-width').count(), 0);
  await page.goBack();
  await ready(page, article);
  const returned = await measure(page);
  assert.ok(Math.abs(returned.row - 20) < 6 && returned.width === full.width, JSON.stringify(returned));
  console.log('Changed width in another article, returned to row at', returned.row);
  await trigger(page).click();
  await position(page).check();
  await page.reload();
  await ready(page, article);
  assert.equal((await measure(page)).placement, 'top');
  await trigger(page).click();
  await position(page).focus();
  await page.setViewportSize({ width: 959, height: 780 });
  assert.ok(await range(page).evaluate(el => el === document.activeElement));
  await page.setViewportSize({ width: 960, height: 780 });
  assert.equal(await position(page).isChecked(), true);
  await position(page).uncheck();
  for (const width of [280, 320, 390, 480, 481, 768, 959, 960, 1020, 1021, 1440, 1920, 2560]) {
    await page.setViewportSize({ width, height: 780 });
    const widths = [];
    for (const label of ['标准', '舒展', '满宽']) {
      await choose(page, label);
      const result = await measure(page);
      assert.equal(result.placement, width < 960 ? 'top' : 'side');
      widths.push(result.width);
    }
    assert.ok(widths[0] < widths[1] && widths[1] < widths[2], JSON.stringify({ width, widths }));
    console.log(width, widths);
  }
  await page.close();

  const mobile = await open(true);
  await mobile.evaluate(() => scrollTo(0, 750));
  await measure(mobile);
  await trigger(mobile).tap();
  await mobile.getByRole('button', { name: '满宽', exact: true }).tap();
  const phone = await measure(mobile);
  assert.equal(phone.placement, 'top');
  assert.equal(phone.width, 356);
  await shot(mobile, 'mobile-controls');
  await mobile.touchscreen.tap(175, 190);
  assert.equal(await trigger(mobile).getAttribute('aria-expanded'), 'false');
  await shot(mobile, 'mobile-full');
  if (await mobile.locator('.radio-mini').isVisible()) {
    await mobile.locator('.radio-open').tap();
    await mobile.locator('#radio-panel').waitFor();
    await mobile.locator('.radio-close').tap();
  }
  await mobile.reload();
  await ready(mobile, article);
  assert.equal((await measure(mobile)).width, phone.width);
  console.log('Touch, radio placement, page reloading, no page errors', phone.width);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
