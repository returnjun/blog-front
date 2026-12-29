import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { trainSchedule, elapsedPercent } from '../public/time-train.js';
import { dayAtSite } from '../public/decision-calendar.js';

const { PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, QA_OUT, BACKEND_ORIGIN = 'http://127.0.0.1:8091' } = process.env;
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
assert.match(BACKEND_ORIGIN, /^http:\/\/127\.0\.0\.1:\d+$/);
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });
const service = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: '0', BACKEND_ORIGIN },
  stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true
});
let browser;
try {
  const lines = createInterface({ input: service.stdout });
  const [banner] = await once(lines, 'line');
  lines.close();
  const baseURL = banner.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
  const context = await browser.newContext({ locale: 'zh-CN', baseURL, viewport: { width: 1380, height: 940 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const shot = async (name, fullPage = false) => {
    if (QA_OUT) await page.screenshot({ path: join(QA_OUT, name + '.jpg'), quality: 90, fullPage });
  };
  const widths = [280, 320, 360, 390, 480, 600, 700, 701, 768, 901, 1024, 1180, 1280, 1440];
  async function checkLayout(name) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(() => {
        const issues = [];
        if (document.documentElement.scrollWidth > innerWidth + 1) issues.push('页面');
        for (const el of document.querySelectorAll('.daily,.time-train,.pocket-tools a,.focus-paper,.future-paper,.future-side,dialog[open],.train-ticket,#focus-indicator a')) {
          if (el.clientWidth && el.scrollWidth > el.clientWidth + 2) issues.push(el.className || el.tagName);
        }
        return issues;
      });
      if (overflow.length) errors.push([name, width, overflow]);
      if (width === 390) await shot(name + '-mobile', !name.includes('album'));
    }
    await page.setViewportSize({ width: 1380, height: 940 });
  }
  const response = await context.request.get('/api/v1/settings');
  const site = await response.json();
  assert.equal(site.code, '0000');
  const zone = site.data.site_timezone;
  const today = dayAtSite(Date.now(), zone);
  console.log('站点', response.status(), zone, today);
  await page.goto('/');
  await page.locator('.train-ticket').waitFor();
  await page.locator('.letter-list[aria-busy=false]').waitFor();
  const progress = await page.getByRole('progressbar').evaluateAll(bars => bars.map(b => +b.getAttribute('aria-valuenow')));
  const schedule = trainSchedule(Date.now(), zone);
  assert.equal(progress.length, 4);
  for (const [index, key] of ['year','month','week','day'].entries()) {
    assert.ok(Math.abs(progress[index] - Number(elapsedPercent(schedule[key], Date.now()))) <= .2);
  }
  assert.equal(await page.locator('.train-rail use').evaluateAll(trains => trains.filter(t => t.getBBox().width > 0).length), 4);
  assert.equal(await page.locator('.train-ticket time').getAttribute('datetime'), schedule.stop.date);
  console.log('列车', progress, await page.locator('.train-ticket').innerText());
  await shot('home', true);
  await checkLayout('home');
  if (QA_OUT) await page.locator('.time-train').screenshot({ path: join(QA_OUT, 'time-train.png') });
  await page.locator('.stamp-open').click();
  await page.locator('.stamp-collect').click();
  await page.locator('.stamp-days [aria-current=date][data-stamp]').waitFor();
  await shot('album');
  await checkLayout('album');
  await page.locator('.stamp-prev').click();
  assert.equal(await page.locator('.stamp-days [aria-current=date]').count(), 0);
  await page.locator('.stamp-today').click();
  await page.locator('.stamp-close').click();
  await page.reload();
  await page.locator('.stamp-button:disabled').waitFor();
  await page.locator('.stamp-open').click();
  const firstVisit = await page.locator('.stamp-stats').innerText();
  console.log('刷新后邮戳', firstVisit);
  assert.match(firstVisit, /累计\s*1\s*天/);
  const opened = page.waitForResponse(r => r.url().includes('/api/v1/articles?') && new URL(r.url()).searchParams.has('publishedDate'));
  await page.locator('.stamp-letters').click();
  const filtered = await opened;
  const rows = await filtered.json();
  assert.equal(rows.code, '0000');
  assert.equal(new URL(filtered.url()).searchParams.get('publishedDate'), today);
  console.log('日期筛选', filtered.status(), today, rows.data.total, rows.data.items.map(i => dayAtSite(Date.parse(i.publishedAt), zone)));
  assert.ok(rows.data.items.every(i => dayAtSite(Date.parse(i.publishedAt), zone) === today));
  const recent = (await (await context.request.get('/api/v1/articles?page=1&size=1')).json()).data.items[0];
  if (recent) {
    const publishedDate = dayAtSite(Date.parse(recent.publishedAt), zone);
    const months = value => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7));
    const diff = months(today) - months(publishedDate);
    if (diff >= 0 && diff <= 12) {
      await page.locator('.site-nav a[href="/"]').click();
      await page.locator('.stamp-open').click();
      for (let i = 0; i < diff; i++) await page.locator('.stamp-prev').click();
      await page.locator('.stamp-days button[data-day="' + publishedDate + '"]').click();
      await page.locator('.stamp-letters').click();
    } else await page.goto('/articles?publishedDate=' + publishedDate);
    await page.locator('.cat-card h2').filter({ hasText: recent.title }).first().waitFor();
    assert.equal(await page.locator('.pocket-date').innerText(), '投递日 ' + publishedDate + ' ×');
    console.log('有文章的日期', publishedDate, '列表与首篇实际文章一致');
    await shot('day-filter');
  }
  await page.locator('.pocket-date').click();
  await page.locator('.site-nav a[href="/tools"]').click();
  await page.locator('.pocket-focus').waitFor();
  await shot('pocket');
  await checkLayout('pocket');
  await page.locator('.pocket-future').click();
  await page.locator('.future-welcome a').waitFor();
  await shot('letter-guest');
  await checkLayout('letter-guest');
  await page.locator('.future-welcome a').click();
  await page.locator('.rd-form').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('next'), '/tools/future-letter');
  await page.goto('/tools/focus');
  await page.locator('.focus-toggle').waitFor();
  assert.equal(await page.locator('.focus-time').innerText(), '25:00');
  await shot('focus');
  await checkLayout('focus');
  await page.locator('.focus-radio').click();
  await page.locator('#radio-panel').waitFor();
  const volume = page.locator('.radio-volume');
  if (await volume.isVisible()) {
    await volume.press('ArrowRight');
    const level = await volume.inputValue();
    const fill = () => volume.evaluate(el => el.style.getPropertyValue('--range-fill'));
    assert.equal(await fill(), level + '%');
    await page.locator('.radio-mute').click();
    assert.equal(await fill(), '0%');
    await page.locator('.radio-mute').click();
    assert.equal(await fill(), level + '%');
  }
  await page.locator('.radio-close').click();
  await page.locator('.focus-settings').click();
  await checkLayout('focus-options');
  const duration = page.locator('#focus-options [name=focus]');
  const stepper = page.locator('.focus-stepper').first();
  await duration.fill('89');
  await stepper.locator('button').last().click();
  assert.equal(await duration.inputValue(), '90');
  assert.ok(await stepper.locator('button').last().isDisabled());
  await page.locator('.focus-defaults').click();
  assert.equal(await duration.inputValue(), '25');
  await duration.fill('2');
  await stepper.locator('button').first().click();
  assert.equal(await duration.inputValue(), '1');
  assert.ok(await stepper.locator('button').first().isDisabled());
  await page.locator('.focus-save').click();
  await page.locator('.focus-toggle').click();
  await page.waitForFunction(() => document.querySelector('.focus-time').textContent.startsWith('00:'));
  await page.locator('.focus-toggle').click();
  await page.getByRole('button', { name: '继续', exact: true }).waitFor();
  const paused = await page.locator('.focus-time').innerText();
  await page.reload();
  await page.getByRole('button', { name: '继续' }).waitFor();
  assert.equal(await page.locator('.focus-time').innerText(), paused);
  await page.locator('.focus-toggle').click();
  await page.locator('.site-nav a[href="/"]').click();
  await page.locator('#focus-indicator a').waitFor();
  await page.locator('.season-choice').filter({ hasText: '雪天' }).click();
  await page.locator('.time-train .train-ticket').waitFor();
  await shot('snow', true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#focus-indicator a').click();
  await page.getByRole('button', { name: '暂停', exact: true }).waitFor();
  await shot('focus-running', true);
  const second = await context.newPage();
  await second.goto('/tools/focus/');
  await second.getByRole('button', { name: '暂停', exact: true }).waitFor();
  console.log('真实计时中，暂停刷新、首页返回、跨标签继续', paused);
  if (process.env.WAIT_FOCUS === 'yes') {
    for (const tab of [page, second]) {
      await tab.locator('.focus-count:text-is("1")').waitFor({ timeout: 70000 });
      assert.equal(await tab.locator('.focus-minutes').innerText(), '1');
      assert.equal(await tab.locator('[data-mode=short]').getAttribute('aria-pressed'), 'true');
    }
    console.log('双标签真实完成 1 轮、1 分钟，进入短休息');
    await shot('focus-complete', true);
  }
  await second.close();
  await page.locator('.focus-reset').click();
  await page.locator('[data-mode=long]').click();
  await page.locator('.focus-time:text-is("15:00")').waitFor();
  assert.equal(await page.locator('.focus-time').innerText(), '15:00');
  const mobile = await browser.newPage({ baseURL, isMobile: true, hasTouch: true, viewport: { width: 360, height: 800 }, locale: 'zh-CN' });
  await mobile.goto('/');
  await mobile.locator('.season-choice').filter({ hasText: '雪天' }).tap();
  await mobile.locator('.stamp-button').tap();
  await mobile.locator('.stamp-open').tap();
  await mobile.locator('.stamp-days [aria-current=date][data-stamp]').waitFor();
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 360);
  await mobile.locator('.stamp-close').tap();
  await mobile.locator('.pocket-focus').tap();
  await mobile.locator('.focus-toggle').tap();
  await mobile.getByRole('button', { name: '暂停', exact: true }).tap();
  await mobile.getByRole('button', { name: '继续', exact: true }).waitFor();
  await mobile.locator('.focus-reset').tap();
  console.log('360px 触屏雪天盖戳、专注、暂停和重置通过');
  console.log('宽度检查', widths, '异常', errors);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  service.kill();
}
