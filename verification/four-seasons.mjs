import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { sceneryAt } from '../public/ambient-clock.js';

const { QA_OUT, BROWSER_EXECUTABLE, PLAYWRIGHT_PATH } = process.env;
const baseURL = process.env.BLOG_PREVIEW_URL || 'http://127.0.0.1:5173';
const backend = process.env.BACKEND_ORIGIN || 'http://127.0.0.1:8091';
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });

async function titles(origin) {
  const response = await fetch(new URL('/api/v1/articles?page=1&size=5', origin));
  assert.equal(response.status, 200);
  const { data, code } = await response.json();
  assert.equal(code, '0000');
  return data.items.map(({ title }) => title);
}
const latest = await titles(backend);
assert.deepEqual(await titles(baseURL), latest);
console.log('Java + proxy HTTP 200 / 0000', latest);

const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const errors = [];
const capture = async (page, name) => {
  if (QA_OUT) await page.screenshot({ path: join(QA_OUT, name + '.jpg'), quality: 93 });
};
async function open(width, touch = false) {
  const page = await browser.newPage({ baseURL, locale: 'zh-CN', isMobile: touch, hasTouch: touch,
    viewport: { width, height: 844 } });
  page.setDefaultTimeout(12000);
  page.on('pageerror', err => errors.push(err.message));
  page.on('response', response => {
    if (response.status() >= 400 && /\/(ambient-|postal-)/.test(response.url())) errors.push(response.url());
  });
  await page.goto('/');
  await page.locator('.letter-list[aria-busy="false"]').waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(await page.locator('.letter-row h3').allTextContents(), latest);
  const actual = sceneryAt(new Date(), 'sun');
  const sky = page.locator('postal-sky');
  assert.equal(await sky.getAttribute('data-cycle'), actual.cycle);
  assert.equal(await sky.getAttribute('data-light'), actual.light);
  await checkWeather(sky, 'sun');
  console.log(width, 'actual', actual);
  return page;
}
const frame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function checkWeather(sky, weather) {
  const snow = weather === 'snow';
  const visible = await sky.evaluate(el => {
    const bg = selector => getComputedStyle(el.querySelector(selector)).backgroundImage;
    return {
      weather: el.dataset.weather,
      flakes: el.querySelectorAll('.ambient-flake').length,
      paws: el.querySelectorAll('.ambient-paw').length,
      trails: el.querySelectorAll('.ambient-snowfall, .ambient-trail').length,
      landscape: bg('.ambient-landscape'), hills: bg('.ambient-bank'),
      snowAnimations: el.getAnimations({ subtree: true }).filter(a => ['sky-snow', 'sky-step'].includes(a.animationName)).length,
      sun: getComputedStyle(el.querySelector('.ambient-sun')).display
    };
  });
  assert.equal(visible.weather, weather);
  assert.equal(visible.flakes, snow ? 20 : 0);
  assert.equal(visible.paws, snow ? 16 : 0);
  assert.equal(visible.trails, snow ? 3 : 0);
  assert.ok(visible.landscape.includes('postal-hills-' + weather + '.svg'));
  assert.ok(visible.hills.includes('postal-ridges-' + weather + '.svg'));
  assert.equal(visible.sun === 'none', snow);
  if (!snow) assert.equal(visible.snowAnimations, 0);
}
const show = async (page, choice, light) => {
  await page.locator('.sky-ticket [value="' + choice + '"]').check();
  await page.locator('.sky-ticket select').selectOption(light);
  await frame(page);
  const snow = choice === 'snow';
  const cycle = snow ? 'winter' : choice;
  await checkWeather(page.locator('.sky-scene'), snow ? 'snow' : 'sun');
  const state = await page.locator('.sky-scene').evaluate(scene => {
    const style = (s, pseudo) => getComputedStyle(scene.querySelector(s), pseudo);
    return [scene.dataset.cycle, scene.dataset.light, Number(style('.ambient-stars').opacity),
      Number(style('.ambient-cottage', '::after').opacity), scene.querySelectorAll('.ambient-paw').length,
      scene.querySelectorAll('.ambient-speck').length];
  });
  assert.deepEqual(state, [cycle, light, Number(light === 'night'), Number(light !== 'day'),
    snow ? 16 : 0, cycle === 'winter' ? 0 : 16]);
};
async function paused(page) {
  await frame(page);
  const running = await page.locator('.ambient-sky').evaluateAll(skies =>
    skies.flatMap(s => s.getAnimations({ subtree: true })).filter(a => a.playState === 'running').map(a => a.animationName));
  assert.deepEqual(running, []);
}
try {
  const page = await open(1628);
  const button = page.getByRole('button', { name: '查看四季风景' });
  const dialog = page.locator('.sky-window');
  const toggle = page.getByRole('button', { name: '背景动态' });
  const sky = page.locator('postal-sky');
  const scene = page.locator('.sky-scene');
  await button.click();
  await checkWeather(scene, 'sun');
  await show(page, 'snow', 'day');
  await checkWeather(sky, 'sun');
  await show(page, 'winter', 'day');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await checkWeather(sky, 'sun');
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  await checkWeather(sky, 'snow');
  await page.getByRole('radio', { name: '晴天', exact: true }).check();
  await checkWeather(sky, 'sun');
  await page.reload();
  await page.locator('.letter-list[aria-busy="false"]').waitFor();
  await checkWeather(sky, 'sun');
  await capture(page, 'sun-home');
  console.log('晴天初访、手选冬雪预览、晴雪往返与刷新，晴天无雪景节点或降雪动画');
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  await checkWeather(sky, 'snow');
  await page.waitForTimeout(2400);
  await capture(page, 'home');
  await button.click();
  await show(page, 'snow', 'night');
  const train = scene.locator('.ambient-train');
  const steps = scene.locator('.trail-left .ambient-paw');
  const shown = () => steps.evaluateAll(paws => paws.filter(p => Number(getComputedStyle(p).opacity) > .5).length);
  const x = (await train.boundingBox()).x;
  const start = await shown();
  await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.sky-scene .trail-left .ambient-paw:last-child')).opacity) > .8);
  assert.ok(await shown() > start && (await train.boundingBox()).x > x);
  assert.equal(await scene.locator('.ambient-steam').count(), 3);
  await page.waitForTimeout(2600);
  await capture(page, 'winter-night');
  await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.sky-scene .trail-left .ambient-paw:last-child')).opacity) === 0);
  assert.equal(await shown(), 0);
  console.log('火车位移、三缕蒸汽、脚印逐步出现再消退通过');
  const scenes = ['spring', 'summer', 'autumn', 'winter', 'snow'];
  const shots = ['dawn', 'night', 'dusk', 'day', 'day'];
  for (const [index, cycle] of scenes.entries()) {
    for (const light of ['dawn', 'day', 'dusk', 'night']) {
      await show(page, cycle, light);
      const element = scene.locator(cycle === 'snow' ? '.ambient-flake' : cycle === 'winter' ? '.ambient-cloud' : '.ambient-speck').first();
      const sample = () => element.evaluate(el => {
        const { x, y } = el.getBoundingClientRect();
        return [x, y, getComputedStyle(el).opacity];
      });
      const before = await sample();
      await page.waitForTimeout(120);
      assert.notDeepEqual(await sample(), before);
      if (light === shots[index]) await capture(page, cycle + '-' + light);
    }
  }
  console.log('20 种组合的对应粒子、动效、窗灯和星星通过');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await frame(page);
  assert.equal(await page.locator('.ambient-sky').count(), 1);
  assert.ok(await button.evaluate(el => document.activeElement === el));
  assert.ok(await page.getByRole('radio', { name: '雪天', exact: true }).isChecked());
  await toggle.click();
  await button.click();
  for (const cycle of scenes) {
    await show(page, cycle, 'night');
    await paused(page);
  }
  await page.getByRole('button', { name: '关闭风景' }).click();
  await toggle.click();
  await page.close();

  const phone = await open(390, true);
  await phone.getByRole('radio', { name: '雪天', exact: true }).check();
  await phone.locator('.sky-open').tap();
  await show(phone, 'snow', 'night');
  await phone.waitForTimeout(3500);
  await capture(phone, 'phone-winter');
  await phone.emulateMedia({ reducedMotion: 'reduce' });
  for (const cycle of scenes) {
    await show(phone, cycle, 'day');
    await paused(phone);
  }
  for (const width of [280, 320, 360, 390, 430, 768]) {
    await phone.setViewportSize({ width, height: 844 });
    await frame(phone);
    assert.ok(await phone.locator('.sky-ticket').evaluate(el => el.scrollWidth <= el.clientWidth &&
      el.getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth));
  }
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.locator('.sky-ticket button').tap();
  await phone.emulateMedia({ reducedMotion: 'no-preference' });
  await phone.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await phone.waitForTimeout(3600);
  await capture(phone, 'phone-footer');
  const rail = await phone.locator('postal-sky .ambient-rail').boundingBox();
  const village = await phone.locator('postal-sky .village-west').boundingBox();
  const postal = phone.locator('.postal-rail');
  const opener = postal.locator('.postal-toggle');
  const folded = await opener.isVisible();
  const entry = folded ? opener : postal.locator('.footer-inner');
  const atEnd = await entry.boundingBox();
  assert.ok(atEnd.x >= 0 && atEnd.x + atEnd.width <= phone.viewportSize().width / 2 && atEnd.y >= 0 &&
    atEnd.y + atEnd.height < Math.min(rail.y, village.y), '手机左侧邮局入口应避开火车与村庄');
  if (folded) {
    await opener.tap();
    assert.equal(await opener.getAttribute('aria-expanded'), 'true');
    await postal.getByRole('link', { name: '站主写作台' }).waitFor();
    await phone.keyboard.press('Escape');
    assert.equal(await opener.getAttribute('aria-expanded'), 'false');
  }
  await phone.locator('.home-back-top').tap();
  await phone.waitForFunction(() => scrollY === 0);
  const atTop = await entry.boundingBox();
  assert.ok(Math.abs(atTop.x - atEnd.x) <= 1 && Math.abs(atTop.y - atEnd.y) <= 1, '返回顶部后左侧邮局入口应保持原位');
  await phone.getByRole('radio', { name: '晴天', exact: true }).tap();
  await checkWeather(phone.locator('postal-sky'), 'sun');
  await phone.locator('.sky-open').tap();
  await checkWeather(phone.locator('.sky-scene'), 'sun');
  await show(phone, 'winter', 'day');
  await capture(phone, 'phone-winter-day');
  assert.deepEqual(errors, []);
  console.log('Esc、焦点、偏好保留、暂停、触屏、减少动态、手机页尾和窄屏边界通过');
} finally {
  await browser.close();
}
