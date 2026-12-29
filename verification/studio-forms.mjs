// 在现有独立验收站检查表单。登录后只浏览、输入并取消，不保存设置和内容。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const { BLOG_PREVIEW_URL: baseURL, PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, QA_OUT,
  STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password, STUDIO_EDITOR_ISOLATED } = process.env;
if (baseURL !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password || STUDIO_EDITOR_ISOLATED !== 'yes') {
  throw Error('请使用独立写作台验收实例');
}
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const errors = [], writes = [], read = new Map();
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });
try {
  const ctx = await browser.newContext({ baseURL, locale: 'zh-CN', viewport: { width: 1440, height: 940 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.type() === 'beforeunload' ? d.accept() : d.dismiss());
  page.on('response', r => {
    const { pathname } = new URL(r.url());
    if (!pathname.startsWith('/api/v1/admin/')) return;
    if (r.request().method() !== 'GET') writes.push(pathname);
    else read.set(pathname, r.status());
  });
  const $ = s => page.locator(s);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const escape = async () => {
    await page.keyboard.press('Escape');
    await $('dialog[open]').waitFor({ state: 'detached' });
  };
  async function capture(name, selector, width, height = 844) {
    await page.setViewportSize({ width, height });
    const box = $(selector).first();
    await box.waitFor();
    const modal = await box.evaluate(el => el.matches('dialog'));
    await page.evaluate(() => document.fonts.ready);
    await box.evaluate(async el => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await Promise.all(el.getAnimations().map(a => a.finished.catch(() => {})));
    });
    const bounds = await box.evaluate(el => {
      const r = el.getBoundingClientRect();
      return [document.documentElement.scrollWidth - innerWidth, el.scrollWidth - el.clientWidth,
        Math.round(r.left), Math.round(innerWidth - r.right), Math.round(r.top), Math.round(innerHeight - r.bottom)];
    });
    if (QA_OUT && [390, 1440].includes(width)) {
      const screenshot = modal ? box : page;
      await screenshot.screenshot({ path: join(QA_OUT, name + '-' + width + '.png'), animations: 'disabled' });
    }
    console.log(name, width, bounds.slice(0, 2));
    assert.ok(bounds[0] <= 1 && bounds[1] <= 1 && bounds[2] >= -1 && bounds[3] >= -1, name + ' ' + width + ' ' + bounds);
    if (modal) assert.ok(bounds[4] >= -1 && bounds[5] >= -1, '弹窗超出视口 ' + name);
  }
  async function check(name, selector) {
    await capture(name, selector, 1440, 940);
    await capture(name, selector, 390);
    await capture(name, selector, 320, 685);
    if (await $(selector).first().evaluate(el => el.matches('dialog'))) await capture(name, selector, 720, 360);
    await page.setViewportSize({ width: 1440, height: 940 });
  }
  const goto = path => page.goto('/admin/' + path);
  await goto('');
  await check('login', '.st-login');
  await click('忘记密码？');
  assert.equal(await $('.st-recovery-steps [aria-current=step]').innerText(), '核对信息');
  await check('recovery', '#recovery-dialog');
  await escape();
  // 不提交找回表单，走已有验证码入口检查触摸屏、雪天主题和返回动作。
  const phone = await browser.newPage({ baseURL, locale: 'zh-CN', hasTouch: true, isMobile: true,
    reducedMotion: 'reduce', viewport: { width: 375, height: 667 } });
  phone.setDefaultTimeout(8000);
  phone.on('pageerror', error => errors.push(error.message));
  phone.on('request', r => {
    if (r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/api/v1/admin/')) writes.push(r.url());
  });
  await phone.goto('/admin/');
  await phone.getByRole('radio', { name: '雪天', exact: true }).tap();
  await phone.getByRole('button', { name: '忘记密码？' }).tap();
  await phone.locator('#recovery-account').fill(username);
  await phone.locator('#recovery-email').fill('studio-forms@example.test');
  await phone.locator('#recovery-existing').tap();
  const steps = phone.locator('.st-recovery-steps [aria-current=step]');
  assert.equal(await steps.innerText(), '邮箱验证');
  const verify = phone.locator('#recovery-dialog');
  assert.ok(await verify.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight));
  if (QA_OUT) await verify.screenshot({ path: join(QA_OUT, 'verify-snow-375.png') });
  await phone.locator('#recovery-back').tap();
  assert.equal(await steps.innerText(), '核对信息');
  await phone.locator('#recovery-back').tap();
  assert.ok(await verify.isHidden());
  await phone.close();
  console.log('雪天触屏 375，验证码页往返、取消通过');
  const auth = await ctx.request.post('/api/v1/admin/session', { headers: { 'X-Blog-Request': '1' }, data: { username, password } });
  assert.equal(auth.status(), 200);
  assert.equal((await auth.json()).code, '0000');
  await goto('articles/new');
  await $('#sc-title').waitFor();
  await click('修改密码');
  await check('password', '#password-dialog');
  await escape();
  const title = $('#sc-title');
  const count = $('label[for=sc-title] .st-field-count');
  await title.fill('春日部的冬天 📮');
  assert.equal(await count.innerText(), '8 / 200');
  await check('article', '.sc-editor');
  await title.fill('🌿'.repeat(201));
  assert.equal(await count.innerText(), '超出 1 字');
  assert.equal(await title.getAttribute('aria-invalid'), 'true');
  await title.fill('');
  await click('插入媒体');
  await $('.sc-dialog .sc-media-row, .sc-dialog .sc-empty strong').first().waitFor();
  const rows = $('.sc-dialog .sc-media-row');
  if (await rows.count()) {
    const search = $('.sc-picker-filter input');
    await search.fill('这个文件名不存在-qa');
    assert.equal(await $('.sc-media-row:visible').count(), 0);
    await click('清除筛选');
    await search.fill(await rows.first().locator('strong').innerText());
    await search.press('ArrowDown');
    assert.ok(await $('.sc-media-row button:focus').count());
    await page.keyboard.press('ArrowUp');
    assert.ok(await search.evaluate(el => el === document.activeElement));
    await search.fill('');
    if (await $('.sc-media-thumb img').count()) {
      await $('.sc-media-thumb img').first().evaluate(img => img.decode());
    }
  }
  await check('media', '.sc-dialog');
  await escape();
  await $('.sc-cover-field .sc-media-button').click();
  await $('.sc-dialog .sc-media-row, .sc-dialog .sc-empty strong').first().waitFor();
  const images = $('.sc-dialog .sc-media-row:has(.sc-media-thumb img)');
  if (await images.count()) {
    const image = images.first();
    const path = await image.locator('img').getAttribute('src');
    await image.locator('button').click();
    assert.equal(await $('#sc-coverMediaId').inputValue(), path.split('/').pop());
    await $('.sc-cover-preview').evaluate(img => img.decode());
    assert.equal(await $('.sc-cover-preview').getAttribute('src'), path);
    await $('#sc-coverMediaId').fill('');
    assert.ok(await $('.sc-cover-preview').isHidden());
    console.log('封面选择、回显和清除', path);
  } else await escape();
  const articles = await ctx.request.get('/api/v1/articles?page=1&size=5');
  assert.equal(articles.status(), 200);
  const published = (await articles.json()).data.items[0];
  if (published) {
    await goto('articles/' + published.id);
    await $('#sc-publicationTime').fill('2099-05-07T12:18:30');
    await click('定时发布');
    const receipt = await $('.sf-dialog .sc-delivery').innerText();
    assert.ok(receipt.includes(published.title) && receipt.includes('2099') && receipt.includes('公开'));
    console.log('公开文章', published.id, receipt);
    await check('schedule', '.sf-dialog');
    await click('继续编辑');
    assert.equal(await $('#sc-publicationTime').inputValue(), '2099-05-07T12:18:30');
  }
  await goto('albums');
  await click('新建相册');
  await $('.sa-fields input[name=title]').fill('寄自春日部');
  assert.equal(await $('.sa-fields .st-field-count').first().innerText(), '5 / 80');
  await check('album', '.sa-fields');
  await click('从媒体库选择');
  await $('.sa-choice, .sa-browser-empty').first().waitFor();
  const confirm = $('.sf-dialog .sf-confirm');
  assert.ok(await confirm.isDisabled());
  const tiles = $('.sa-choice:enabled');
  if (await tiles.count()) {
    await tiles.first().click();
    assert.equal(await tiles.first().getAttribute('data-order'), '1');
    assert.ok(await confirm.isEnabled());
    if (await tiles.count() > 1) {
      await tiles.nth(1).click();
      assert.equal(await tiles.nth(1).getAttribute('data-order'), '2');
      await tiles.first().click();
      assert.equal(await tiles.nth(1).getAttribute('data-order'), '1');
      await tiles.first().click();
      assert.equal(await tiles.first().getAttribute('data-order'), '2');
      console.log('照片多选、反选后顺序重排通过');
    }
  }
  await check('album-choose', '.sf-dialog');
  if (await tiles.count()) {
    await click('清空选择');
    assert.ok(await confirm.isDisabled());
    assert.equal(await $('.sa-choice[aria-pressed=true]').count(), 0);
  }
  await escape();
  await goto('ai');
  await click('模型设置');
  await $('.ai-gateway[aria-busy=false]').waitFor();
  await check('gateway', '.ai-gateway');
  const follow = $('.ai-gateway input[name=followLast]');
  const wasChecked = await follow.isChecked();
  await follow.click();
  assert.notEqual(await follow.isChecked(), wasChecked);
  await $('.ai-gateway input[name=endpoint]').fill('https://example.test/');
  await $('#ai-gateway-target-hint.ai-gateway-warning').waitFor();
  await escape();
  await goto('settings');
  const desc = $('#mg-site_description');
  const saved = await desc.inputValue();
  await desc.fill(saved + '。');
  assert.equal(await $('.mg-pending').innerText(), '1 项待保存');
  await check('settings', '.mg-view');
  await click('还原网站简介');
  assert.equal(await desc.inputValue(), saved);
  assert.equal(await $('.mg-pending').innerText(), '逐项保存');
  await goto('media');
  const file = $('.mg-upload input[type=file]');
  await file.setInputFiles(fileURLToPath(new URL('../public/assets/stamps.webp', import.meta.url)));
  assert.equal(await $('.mg-file-name').innerText(), 'stamps.webp');
  assert.match(await $('.mg-file-status').innerText(), /待上传/);
  await check('upload', '.mg-upload');
  await click('清除选择');
  assert.equal(await file.evaluate(el => el.files.length), 0);
  await goto('friend-links');
  await click('添加友链');
  await $('.mg-friend-form [name=name]').fill('春日部邮局');
  await $('.mg-friend-form [name=description]').fill('记录沿途的风景和小日子');
  assert.match(await $('.mg-friend-preview').innerText(), /春日部邮局[\s\S]*沿途的风景/);
  await check('friend', '.mg-friend-form');
  await $('.mg-friend-show input').uncheck();
  assert.match(await $('.mg-friend-preview').innerText(), /首页隐藏/);
  await $('.mg-friend-form [name=description]').fill('友'.repeat(161));
  assert.equal(await $('.mg-friend-form .st-field-count').last().innerText(), '超出 1 字');
  assert.ok(await $('.mg-friend-form [name=description]').evaluate(el => !el.validity.valid));
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  console.log('表单检查通过，未提交改动', Object.fromEntries(read));
} finally { await browser.close(); }
