// Requires the isolated blog QA service and its loopback SMTP mailbox. Never targets the development database.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as wait } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { inputDate } from '../public/future-letter.js';

const { PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, QA_OUT, FUTURE_MAIL_QA } = process.env;
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const qa = JSON.parse(await readFile(FUTURE_MAIL_QA, 'utf8'));
assert.equal(qa.BACKEND_ORIGIN, 'http://127.0.0.1:18091');
assert.equal(qa.smtp, '127.0.0.1:11025');
assert.match(qa.registration, /@example\.test/);
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });
const service = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
  stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
  env: { ...process.env, HOST: '127.0.0.1', PORT: '0', BACKEND_ORIGIN: qa.BACKEND_ORIGIN }
});
const marker = randomUUID().slice(0, 8);
const email = 'spring-' + marker + '@example.test';
const password = randomUUID();
const api = '/api/v1/reader/future-letters';
async function inbox() {
  const messages = [];
  for (const file of await readdir(qa.inbox)) {
    if (!file.endsWith('.eml')) continue;
    const mail = await readFile(join(qa.inbox, file), 'utf8');
    if (!mail.split(/\r?\n\r?\n/)[0].includes(email)) continue;
    const raw = mail.slice(mail.indexOf('\r\n\r\n') + 4);
    const message = /Content-Transfer-Encoding: base64/i.test(mail) ? Buffer.from(raw, 'base64').toString() : raw;
    messages.push(message.replace(/\r\n/g, '\n'));
  }
  return messages;
}
async function ok(response) {
  const result = await response.json();
  assert.equal(response.status(), 200, result.info);
  assert.equal(result.code, '0000', result.info);
  return result.data;
}
let browser;
try {
  const [banner] = await once(createInterface({ input: service.stdout }), 'line');
  const baseURL = banner.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
  const context = await browser.newContext({ locale: 'zh-CN', baseURL, viewport: { width: 1340, height: 960 } });
  let page = await context.newPage();
  const errors = [];
  context.on('page', tab => tab.on('pageerror', err => errors.push(err.message)));
  page.on('pageerror', err => errors.push(err.message));
  page.setDefaultTimeout(11000);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const fill = (name, value) => page.locator('[name="' + name + '"]').fill(value);
  const shot = async (name, fullPage = true) => {
    if (QA_OUT) await page.screenshot({ path: join(QA_OUT, name + '.jpg'), quality: 92, fullPage });
  };
  const response = (url, method) => page.waitForResponse(r => new URL(r.url()).pathname === url && r.request().method() === method);
  const withResponse = (url, method, button) => {
    const result = response(url, method);
    return Promise.all([result, click(button)]).then(([res]) => ok(res));
  };
  const form = page.locator('.future-form');
  await page.goto('/tools/future-letter');
  await page.locator('.future-welcome a').click();
  await click('注册账号');
  await fill('email', email);
  await withResponse('/api/v1/reader/registration', 'POST', '发送注册验证码');
  let code;
  for (let i = 0; i < 20 && !code; i++) {
    code = (await inbox())[0]?.match(/^(\d{6})$/m)?.[1];
    if (!code) await wait(500);
  }
  assert.ok(code, '本机 SMTP 未收到注册信');
  await fill('code', code);
  await fill('nickname', '春日部寄信人');
  await fill('password', password);
  await withResponse('/api/v1/reader/verification', 'POST', '完成注册');
  await fill('password', password);
  const reader = await withResponse('/api/v1/reader/session', 'POST', '登录');
  await form.waitFor();
  assert.equal(new URL(page.url()).pathname, '/tools/future-letter');
  assert.equal(await page.locator('.future-to strong').innerText(), email);
  console.log('隔离注册、登录和回跳通过', reader.id);
  const board = await context.newPage();
  await board.goto('/decisions');
  await board.locator('.dc-actions .primary').click();
  const decision = board.locator('.dc-form input[type=date]');
  await decision.click();
  const nested = board.locator('.postal-calendar[open]');
  await nested.waitFor();
  await board.keyboard.press('Escape');
  await nested.waitFor({ state: 'detached' });
  assert.ok(await board.locator('.dc-compose').isVisible());
  await decision.click();
  const target = nested.locator('.pc-grid button:not([aria-pressed=true]):enabled').first();
  const selectedDay = await target.getAttribute('data-date');
  await target.click();
  assert.equal(await decision.inputValue(), selectedDay);
  await board.close();
  console.log('写决定时选择日期、分层退出通过，未提交决定');
  const wrong = await context.request.get(api, { headers: { 'X-Blog-Expected-Author': 'READER:0' } });
  assert.equal(wrong.status(), 409, '后端应拒绝读者身份错位请求');
  await fill('subject', '想给未来的我一点时间');
  await fill('body', '亲爱的我，\n窗台上的小番茄开花了吗？');
  await click('一年后');
  const delivery = form.locator('input[name=deliverAt]');
  const preset = await delivery.inputValue();
  const picker = page.locator('.postal-calendar[open]');
  await delivery.click();
  assert.equal(await picker.locator('.pc-grid [aria-pressed=true]').getAttribute('data-date'), preset.slice(0, 10));
  await picker.locator('.pc-prev').click();
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'detached' });
  assert.equal(await delivery.inputValue(), preset);
  await delivery.click();
  await picker.locator('.pc-clock select').first().selectOption('10');
  await picker.locator('.pc-clock select').last().selectOption('37');
  await picker.locator('.pc-done').click();
  const picked = preset.slice(0, 10) + 'T10:37';
  assert.equal(await delivery.inputValue(), picked);
  await page.locator('.site-nav a[href="/tools"]').click();
  await page.locator('.pocket-future').click();
  // 未完成读者身份核对时，页面模板内有隐藏的空表单。
  await form.waitFor({ state: 'visible' });
  assert.equal(await delivery.inputValue(), picked);
  assert.equal(await form.locator('textarea').inputValue(), '亲爱的我，\n窗台上的小番茄开花了吗？');
  const widths = [280, 320, 360, 390, 460, 600, 768, 801, 960, 1280];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, String(width));
    if ([280, 390, 1280].includes(width)) {
      await delivery.click();
      assert.ok(await picker.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
      assert.ok(await picker.locator('.pc-clock select').evaluateAll(fields =>
        fields.length === 2 && fields.every(field => field.clientHeight < 48 && field.scrollWidth <= field.clientWidth)));
      assert.equal(await picker.locator('.pc-grid [aria-pressed=true]').getAttribute('data-date'), picked.slice(0, 10));
      if (QA_OUT) await picker.screenshot({ path: join(QA_OUT, 'calendar-' + width + '.png') });
      await page.keyboard.press('Escape');
      await picker.waitFor({ state: 'detached' });
    }
    if (width === 390) await shot('letter-mobile');
  }
  await shot('letter');
  await page.setViewportSize({ width: 390, height: 844 });
  await click('封好这封信');
  await shot('confirm-mobile', false);
  await click('返回');
  await click('封好这封信');
  const cancelled = await withResponse(api, 'POST', '确认封信');
  assert.equal(cancelled.status, 'PENDING');
  assert.equal(Date.parse(cancelled.deliverAt), Date.parse(picked));
  console.log('本地时间选择、草稿恢复与预约一致', picked, cancelled.deliverAt);
  await click('撤回');
  await withResponse(api + '/' + cancelled.id, 'DELETE', '确认撤回');
  await page.locator('.future-empty').waitFor();
  assert.equal((await context.request.get(api + '/' + cancelled.id)).status(), 404);
  console.log('撤回验证', cancelled.id, '详情 404，列表已清空');
  const body = '亲爱的我，\n抬头看看今天的云。' + marker + '\n<春日部邮局> & 一封未来信';
  await fill('subject', '来自今天的信');
  await fill('body', body);
  await fill('deliverAt', inputDate(new Date(Date.now() - 60000)));
  await click('封好这封信');
  await page.locator('.future-message.future-error').waitFor();
  const time = new Date(Math.ceil((Date.now() + 74000) / 60000) * 60000);
  await fill('deliverAt', inputDate(time));
  await click('封好这封信');
  const created = await withResponse(api, 'POST', '确认封信');
  assert.equal(created.status, 'PENDING');
  assert.equal(Date.parse(created.deliverAt), +time);
  assert.ok(!Object.hasOwn(created, 'body'));
  await page.locator('.future-state[data-state=PENDING]').waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot('letter-scheduled');
  assert.equal((await context.request.get(api + '/' + created.id)).status(), 409);
  const summary = await ok(await context.request.get(api));
  assert.equal(summary.total, 1);
  assert.ok(!Object.hasOwn(summary.items[0], 'body'));
  console.log('预约成功', created.id, created.status, created.deliverAt, '提前拆信 409，列表仅摘要，身份冲突响应', wrong.status());
  await page.close();
  await wait(Math.max(0, +time - Date.now() + 1000));
  page = await context.newPage();
  await page.goto('/tools/future-letter');
  await page.locator('.future-state[data-state=SENT]').waitFor({ timeout: 90000 });
  await click('拆信');
  await page.locator('.future-body').waitFor();
  assert.equal(await page.locator('.future-body').textContent(), body);
  await shot('letter-open', false);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('letter-open-mobile', false);
  const sent = await ok(await context.request.get(api + '/' + created.id));
  assert.equal(sent.status, 'SENT');
  assert.equal(sent.body, body);
  const received = await inbox();
  assert.equal(received.filter(message => message.includes(body)).length, 1);
  console.log('关页投递后重新进入，详情和邮件正文一致，SMTP 收到 1 封未来信', sent.id, sent.status, sent.sentAt);
  const account = await context.newPage();
  await account.goto('/reader');
  await account.getByRole('button', { name: '退出读者账户' }).click();
  await page.locator('.future-welcome a').waitFor();
  assert.equal(await page.locator('.future-body').count(), 0);
  assert.equal((await context.request.get(api)).status(), 401);
  console.log('跨标签退出，已关闭信件，匿名列表 401', '屏宽', widths, '页面异常', errors);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  service.kill();
}
