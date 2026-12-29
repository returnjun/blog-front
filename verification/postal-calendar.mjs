import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const { QA_OUT, PLAYWRIGHT_PATH, BROWSER_EXECUTABLE } = process.env;
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const baseURL = process.env.BLOG_PREVIEW_URL || 'http://127.0.0.1:5173';
const backend = process.env.BACKEND_ORIGIN || 'http://127.0.0.1:8091';
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const errors = [];
const evidence = [];
try {
  for (const [width, height, touch] of [[1440, 950, false], [390, 844, true], [280, 640, true], [740, 320, true], [510, 300, false]]) {
    const page = await browser.newPage({ baseURL, locale: 'zh-CN', hasTouch: touch, isMobile: touch, viewport: { width, height } });
    page.setDefaultTimeout(9000);
    page.on('pageerror', error => errors.push(error.message));
    const field = page.locator('.dc-time-head .dc-date-input');
    const dialog = page.locator('.postal-calendar[open]');
    const press = control => touch ? control.tap() : control.click();
    const shot = async name => {
      if (QA_OUT) await page.screenshot({ path: join(QA_OUT, name + '.jpg'), quality: 94 });
    };
    await page.goto('/decisions?date=2026-12-26');
    await field.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await press(field);
    await dialog.waitFor();
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.offsetHeight < innerHeight));
    assert.equal(await dialog.locator('.pc-grid [aria-pressed=true]').getAttribute('data-date'), '2026-12-26');
    await shot('calendar-' + width);
    if (width === 1440 && QA_OUT) await dialog.screenshot({ path: join(QA_OUT, 'calendar.png') });
    if (!touch) {
      await page.keyboard.press('ArrowDown');
      assert.equal(await page.locator(':focus').getAttribute('data-date'), '2027-01-02');
      await page.waitForFunction(() => {
        const r = document.activeElement.getBoundingClientRect();
        return r.top > 0 && r.bottom < innerHeight;
      });
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await field.inputValue(), '2026-12-26');
      assert.ok(await field.evaluate(el => el === document.activeElement));
      await field.press('Alt+ArrowDown');
    }
    await press(dialog.locator('.pc-heading'));
    await dialog.locator('.pc-year').fill('2028');
    await press(dialog.locator('.pc-months button').nth(1));
    const date = '2028-02-29';
    const response = page.waitForResponse(r => r.url().includes('/api/v1/decisions?') && new URL(r.url()).searchParams.get('date') === date);
    await press(dialog.locator('[data-date="' + date + '"]'));
    const proxy = await response;
    const url = new URL(proxy.url());
    const api = await page.request.get(new URL(url.pathname + url.search, backend).href);
    const [direct, via] = await Promise.all([api.json(), proxy.json()]);
    for (const [request, result] of [[api, direct], [proxy, via]]) {
      assert.equal(request.status(), 200);
      assert.equal(result.code, '0000');
    }
    assert.equal(via.data.total, direct.data.total);
    await page.locator('.dc-day[data-date="' + date + '"][aria-pressed=true]').waitFor();
    const displayed = await page.locator('.dc-total').textContent();
    assert.equal(displayed, '共 ' + direct.data.total + ' 条');
    evidence.push({ width, height, query: url.search, direct: api.status(), proxy: proxy.status(), code: direct.code, total: direct.data.total, displayed });
    if (width === 1440) {
      await page.goto('/decisions');
      const today = await field.inputValue();
      await press(field);
      await press(dialog.locator('.pc-today'));
      await page.locator('.dc-day[aria-pressed=true]').waitFor();
      assert.equal(new URL(page.url()).searchParams.get('date'), today);
      await page.getByRole('radio', { name: '雪天', exact: true }).check();
      await press(field);
      await dialog.waitFor();
      if (QA_OUT) await dialog.screenshot({ path: join(QA_OUT, 'snow.png') });
      await page.goBack();
      await dialog.waitFor({ state: 'detached' });
    }
    await page.close();
    console.log(width, height, '日期筛选通过', date, displayed);
  }
  assert.deepEqual(errors, []);
  if (QA_OUT) await writeFile(join(QA_OUT, 'decisions.json'), JSON.stringify(evidence, null, 2));
} finally { await browser.close(); }
