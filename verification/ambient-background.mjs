import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

// Use the running blog and its real public article API, in a fresh browser profile.
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const base = process.env.BLOG_PREVIEW_URL || 'http://127.0.0.1:5173';
const backend = process.env.BACKEND_ORIGIN || 'http://127.0.0.1:8091';
async function get(path, origin = base) {
  const response = await fetch(new URL('/api/v1' + path, origin));
  assert.equal(response.status, 200, path);
  return (await response.json()).data;
}
const output = process.env.QA_OUT || fileURLToPath(new URL('.', import.meta.url));
await mkdir(output, { recursive: true });
const articles = (await get('/articles?page=1&size=100')).items;
const target = articles.find(a => a.title.includes('香山看红叶')) || articles[0];
assert.ok(target, '需要至少一篇公开文章');
const path = '/articles/' + encodeURIComponent(target.slug);
const item = await get(path);
assert.deepEqual(await get(path, backend), item);
console.log('Java and frontend HTTP 200, identical public detail:', item.id, item.title);

const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 }, locale: 'zh-CN' });
  const errors = [];
  context.on('weberror', error => errors.push(String(error.error())));
  const page = await context.newPage();
  const settle = p => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const capture = name => page.screenshot({ path: join(output, 'ambient-' + name + '.jpg'), type: 'jpeg', quality: 92 });
  const sky = page.locator('.ambient-sky');
  const toggle = p => p.getByRole('button', { name: '背景动态', exact: true });
  async function expectState(p, season, playing) {
    await p.locator('html[data-season="' + season + '"][data-ambient-motion="' + (playing ? 'playing' : 'paused') + '"]').waitFor({ state: 'attached' });
    await p.locator('.ambient-landscape').waitFor({ state: 'attached' });
    await settle(p);
    assert.equal(await p.locator('.ambient-sky').count(), 1);
    assert.equal(await p.locator('postal-sky').getAttribute('data-weather'), season);
    assert.equal(await p.locator('postal-sky .ambient-snowfall').count(), season === 'snow' ? 1 : 0);
    assert.equal(await p.locator('postal-sky .ambient-paw').count(), season === 'snow' ? 16 : 0);
    assert.equal(await toggle(p).getAttribute('aria-pressed'), String(playing));
    assert.equal(await p.locator('.ambient-sky').getAttribute('aria-hidden'), 'true');
    const styles = await p.locator('.ambient-sky').evaluate(el => {
      const css = getComputedStyle(el);
      return [css.position, css.pointerEvents, el.inert];
    });
    assert.deepEqual(styles, ['fixed', 'none', true]);
  }
  async function checkWidth(p, width, height) {
    await p.setViewportSize({ width, height });
    await settle(p);
    const sizes = await p.evaluate(() => {
      const root = document.documentElement;
      const toggle = document.querySelector('.ambient-toggle');
      const box = toggle.getBoundingClientRect();
      const dock = document.querySelector('.reading-dock')?.getBoundingClientRect();
      const parts = [...document.querySelectorAll('.topbar > .brand, .topbar > .site-nav, .topbar > .visitor-actions, .st-topbar > season-switch, .st-topbar > .st-top-actions')];
      const overlaps = [];
      for (const [index, part] of parts.entries()) {
        const a = part.getBoundingClientRect();
        for (const other of parts.slice(index + 1)) {
          const b = other.getBoundingClientRect();
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlaps.push([part.className, other.className]);
        }
      }
      return { width: root.scrollWidth, toggle: toggle.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)), bottom: dock?.bottom, overlaps };
    });
    assert.ok(sizes.width <= width + 1, JSON.stringify({ width, sizes }));
    assert.ok(sizes.toggle, 'Background control is clickable at ' + width);
    assert.deepEqual(sizes.overlaps, [], 'Header overlap at ' + width + ': ' + JSON.stringify(sizes.overlaps));
    if (p === page) assert.ok(Math.abs(sizes.bottom - height) < 2, 'Reading dock stays on the viewport edge');
  }
  async function checkMotion(selector, playing) {
    // Compare both CSS motion and actual painted pixels beside the article.
    const clip = { x: 5, y: 105, width: 285, height: 710 };
    const sample = () => page.locator(selector).evaluateAll(els => els.map(el => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y, getComputedStyle(el).transform];
    }));
    await page.evaluate(async () => {
      const img = new Image();
      const background = getComputedStyle(document.querySelector('.ambient-landscape')).backgroundImage;
      img.src = background.slice(5, -2);
      await img.decode();
    });
    if (!playing) {
      await page.waitForFunction(() => document.querySelector('.ambient-sky').getAnimations({ subtree: true }).every(a => a.playState !== 'running'));
      await page.waitForTimeout(180);
    }
    const before = await sample();
    const first = await page.screenshot({ clip });
    await page.waitForTimeout(480);
    const after = await sample();
    const last = await page.screenshot({ clip });
    assert.equal(JSON.stringify(before) !== JSON.stringify(after), playing, selector + ' displacement');
    const delta = await page.evaluate(async ([a, b]) => {
      const pixels = async src => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + src;
        await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, image.width, image.height).data;
      };
      const [p, q] = await Promise.all([pixels(a), pixels(b)]);
      let changed = 0, max = 0;
      for (let i = 0; i < p.length; i += 4) {
        const change = Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i+1] - q[i+1]), Math.abs(p[i+2] - q[i+2]));
        if (change >= 3) changed++;
        max = Math.max(max, change);
      }
      return { changed, max };
    }, [first.toString('base64'), last.toString('base64')]);
    console.log(selector, playing ? 'moving' : 'still', 'geometry, margin pixel delta', delta);
    assert.equal(delta.changed > 0, playing, selector + ' painted movement in the visible margin');
  }

  await page.goto(new URL(path, base).href);
  await page.locator('.reading-dock').waitFor();
  await page.locator('#comments .rd-meta').first().waitFor();
  assert.equal(await page.locator('.reading-letter > header h1').textContent(), item.title);
  await page.evaluate(() => document.fonts.ready);
  await expectState(page, 'sun', true);
  await checkMotion('.ambient-cloud', true);
  await capture('sun');
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  await expectState(page, 'snow', true);
  await checkMotion('.ambient-flake', true);
  await page.evaluate(() => {
    const body = document.querySelector('.cat-markdown').getBoundingClientRect();
    scrollBy(0, body.top + Math.max(0, body.height - innerHeight) * .45);
  });
  await settle(page);
  await page.waitForTimeout(250);
  await capture('snow');
  await page.evaluate(() => scrollTo(0, 0));
  await toggle(page).click();
  await expectState(page, 'snow', false);
  await checkMotion('.ambient-flake', false);
  assert.equal(await page.evaluate(() => localStorage.getItem('kasukabe:ambient-motion')), 'paused');

  const studio = await context.newPage();
  await studio.goto(new URL('/admin/', base).href);
  await expectState(studio, 'snow', false);
  for (const width of [320, 390, 768, 1280]) await checkWidth(studio, width, 900);
  await toggle(studio).click();
  await expectState(page, 'snow', true);
  await studio.close();
  await page.bringToFront();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expectState(page, 'snow', false);
  assert.equal(await toggle(page).isDisabled(), true);
  await checkMotion('.ambient-flake', false);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expectState(page, 'snow', true);
  for (const width of [320, 360, 389, 390, 414, 768, 851, 1024, 1141, 1440, 1920]) {
    await checkWidth(page, width, 844);
    if (width === 390) await capture('mobile');
  }
  const firstSky = await sky.elementHandle();
  await page.locator('.site-nav a[href="/"]').click();
  await page.locator('.hero-picture').waitFor();
  await expectState(page, 'snow', true);
  assert.ok(await firstSky.evaluate(el => el === document.querySelector('.ambient-sky')), 'SPA keeps one sky');
  await toggle(page).click();
  await expectState(page, 'snow', false);
  const heroRunning = await page.locator('.hero-picture').evaluate(el =>
    el.getAnimations({ subtree: true }).some(a => a.animationName === 'winter-post-snowfall' && a.playState === 'running'));
  assert.equal(heroRunning, false);
  await page.locator('.site-nav a[href="/articles"]').click();
  await page.waitForURL('**/articles');
  await expectState(page, 'snow', false);
  assert.equal(await page.locator('.reading-dock').count(), 0);
  await page.reload();
  await expectState(page, 'snow', false);
  await page.getByRole('radio', { name: '晴天', exact: true }).check();
  await expectState(page, 'sun', false);
  await toggle(page).click();
  await expectState(page, 'sun', true);
  assert.deepEqual(errors, []);
  console.log('Passed: landscape, sun, snow, pause, studio sync, SPA, reload, 320–1920 widths, reduced motion and reading dock.');
} finally {
  await browser.close();
}
