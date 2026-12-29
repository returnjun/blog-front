import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  STUDIO_EDITOR_ISOLATED, BLOG_QA_LOCAL_SMTP, BLOG_QA_MAILDIR, BLOG_QA_PYTHON,
  PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, QA_OUT } = process.env;
if (base !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password ||
    STUDIO_EDITOR_ISOLATED !== 'yes' || BLOG_QA_LOCAL_SMTP !== '1' || !BLOG_QA_MAILDIR)
  throw Error('仅允许在独立验收站点和回环 SMTP 信箱中验证找回流程');
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const email = 'recovery-' + Date.now() + '@example.test';
const next = randomUUID();
const headers = { 'X-Blog-Request': '1' };
const admin = '/api/v1/admin';
const session = admin + '/session';
const binding = admin + '/recovery-email';
const recovery = admin + '/password-recovery';
const login = (ctx, value) => ctx.request.post(session, { data: { username, password: value }, headers });
const errors = [];
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
let changed = false;
function mail(purpose) {
  const reader = fileURLToPath(new URL('./read-local-code.py', import.meta.url));
  const pin = execFileSync(BLOG_QA_PYTHON || 'python', [reader, email, purpose], { encoding: 'utf8' }).trim();
  assert.match(pin, /^[0-9]{6}$/);
  return pin;
}
async function capture(page, name) {
  const fits = await page.evaluate(() => {
    const dialog = document.querySelector('dialog[open]');
    return document.documentElement.scrollWidth <= innerWidth + 1 &&
      (!dialog || (dialog.clientWidth >= dialog.scrollWidth - 1 &&
        dialog.getBoundingClientRect().bottom <= innerHeight + 1));
  });
  assert(fits, name + ' 页面溢出');
  if (QA_OUT) await page.screenshot({ path: join(QA_OUT, name + '.png'), animations: 'disabled' });
}
async function submit(page, url, method, expected = 200) {
  const [res] = await Promise.all([
    page.waitForResponse(r => r.request().method() === method && new URL(r.url()).pathname === url),
    page.locator('#recovery-submit').click()
  ]);
  if (url === recovery && res.ok()) changed = true;
  const result = await res.json();
  assert.equal(res.status(), expected, result.info);
  if (expected === 200) assert.equal(result.code, '0000');
  console.log(method, url, res.status(), result.code);
  return result.data;
}
try {
  const ctx = await browser.newContext({ baseURL: base, locale: 'zh-CN', viewport: { width: 1280, height: 840 } });
  const guest = await browser.newContext({ baseURL: base, locale: 'zh-CN', viewport: { width: 390, height: 820 } });
  const page = await ctx.newPage();
  const reset = await guest.newPage();
  for (const p of [page, reset]) {
    p.setDefaultTimeout(13000);
    p.on('pageerror', err => errors.push(err.message));
  }
  assert.equal((await login(ctx, password)).status(), 200);
  assert.equal((await guest.request.get(binding)).status(), 401);
  await page.goto('/admin/');
  await page.locator('#change-password').click();
  await page.locator('#recovery-email-summary').filter({ hasText: /尚未绑定|已绑定/ }).waitFor();
  await capture(page, 'owner');
  await page.locator('#manage-recovery-email').click();
  await page.locator('#recovery-email').fill(email);
  await page.locator('#recovery-current').fill('incorrect');
  await submit(page, binding + '/code', 'POST', 400);
  await page.locator('#recovery-error').filter({ hasText: '当前密码' }).waitFor();
  await page.locator('#recovery-current').fill(password);
  await submit(page, binding + '/code', 'POST');
  await page.locator('#recovery-code').waitFor();
  assert(await page.locator('#recovery-resend').isDisabled());
  await page.keyboard.press('Escape');
  await page.goto('/admin/settings');
  await page.locator('#settings-recovery-email').click();
  await page.locator('#recovery-email').fill(email);
  assert.equal(await page.locator('#recovery-current').inputValue(), '');
  await capture(page, 'bind');
  await page.locator('#recovery-existing').click();
  await page.locator('#recovery-code').fill(mail('bind'));
  const status = await submit(page, binding, 'PUT');
  assert(status.bound && status.maskedEmail.includes('*') && !status.maskedEmail.includes(email));
  await page.locator('#recovery-dialog').waitFor({ state: 'hidden' });
  assert.equal((await ctx.request.get(session)).status(), 200);
  await page.locator('#change-password').click();
  await page.locator('#recovery-email-summary').filter({ hasText: status.maskedEmail }).waitFor();
  await capture(page, 'bound');

  await reset.goto('/admin/');
  await reset.getByRole('radio', { name: '雪天', exact: true }).check();
  await reset.locator('#signin').waitFor();
  for (const width of [320, 390]) {
    await reset.setViewportSize({ width, height: 820 });
    assert(await reset.locator('#signin').evaluate(card => {
      const box = card.getBoundingClientRect();
      const form = card.querySelector('form').getBoundingClientRect();
      return form.left > box.left && form.right < box.right && card.scrollWidth <= card.clientWidth + 1;
    }), '登录卡片裁切表单');
  }
  await reset.locator('#sign-in-form [name=username]').fill(username);
  await capture(reset, 'login');
  await reset.locator('#forgot-password').click();
  assert.equal(await reset.locator('#recovery-account').inputValue(), username);
  await reset.locator('#recovery-email').fill(email);
  await capture(reset, 'forgot');
  await submit(reset, recovery + '/code', 'POST');
  await reset.locator('#recovery-code').waitFor();
  assert(await reset.locator('#recovery-resend').isDisabled());
  const pin = mail('reset');
  await capture(reset, 'verify-mobile');
  await reset.setViewportSize({ width: 1280, height: 850 });
  await capture(reset, 'verify');
  await reset.locator('#recovery-code').fill((pin[0] === '0' ? '1' : '0') + pin.slice(1));
  await reset.locator('#recovery-new').fill(next);
  await reset.locator('#recovery-confirm').fill('different');
  await reset.locator('#recovery-submit').click();
  await reset.locator('#recovery-error').filter({ hasText: '不一致' }).waitFor();
  await reset.locator('#recovery-confirm').fill(next);
  await submit(reset, recovery, 'POST', 400);
  await reset.locator('#recovery-error').filter({ hasText: '验证码' }).waitFor();
  await reset.locator('#recovery-code').fill(pin);
  await submit(reset, recovery, 'POST');
  await reset.locator('#auth-feedback').filter({ hasText: '密码已重置' }).waitFor();
  await capture(reset, 'success');
  assert.equal((await ctx.request.get(session)).status(), 401);
  assert.equal((await login(ctx, password)).status(), 401);
  await reset.locator('#signin-password').fill(next);
  await reset.getByRole('button', { name: '登录写作台' }).click();
  await reset.locator('#change-password').waitFor();
  assert.equal((await guest.request.get(session)).status(), 200);
  assert.deepEqual(errors, []);
  console.log('已验证重新打开绑定、实际收件、脱敏显示、旧会话与旧密码 401、新密码登录 200。');
} finally {
  try {
    if (changed) {
      const restore = await browser.newContext({ baseURL: base });
      assert.equal((await login(restore, next)).status(), 200);
      const res = await restore.request.put(admin + '/password', {
        headers, data: { currentPassword: next, newPassword: password }
      });
      assert.equal(res.status(), 200);
      console.log('隔离测试站主密码已恢复。');
    }
  } finally { await browser.close(); }
}
