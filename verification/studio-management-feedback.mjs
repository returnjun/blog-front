import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, QA_OUT, STUDIO_EDITOR_ISOLATED } = process.env;
if (base !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password || STUDIO_EDITOR_ISOLATED !== 'yes') {
  throw Error('仅允许在独立验收环境操作设置、媒体和歌单');
}
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
try {
  const desktop = { width: 1440, height: 900 };
  const ctx = await browser.newContext({ baseURL: base, locale: 'zh-CN', viewport: desktop });
  const guest = await browser.newContext({ baseURL: base });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const errors = [], writes = [];
  const prefix = '/api/v1/admin';
  const path = r => new URL(r.url()).pathname;
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { errors.push('原生弹窗 ' + d.type()); return d.dismiss(); });
  page.on('request', r => {
    const { pathname, searchParams } = new URL(r.url());
    if (pathname === '/api/v1/categories' || pathname === prefix + '/categories' ||
      (pathname === '/api/v1/articles' && searchParams.has('categoryId'))) errors.push('旧分类请求 ' + r.url());
    if (path(r).startsWith(prefix + '/') && r.method() !== 'GET') writes.push(r.method() + ' ' + path(r).slice(prefix.length));
  });
  const read = async response => {
    const body = await response.json();
    assert.equal(response.status(), 200, body.info);
    assert.equal(body.code, '0000', body.info);
    return body.data;
  };
  const admin = async url => read(await ctx.request.get(prefix + url));
  const request = async (method, url, trigger) => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === method && path(r) === prefix + url), trigger()
    ]);
    return response;
  };
  const put = async (url, button) => read(await request('PUT', url, () => button.click()));
  const capture = async name => {
    if (QA_OUT) await page.screenshot({ path: join(QA_OUT, 'feedback-' + name + '.png'), animations: 'disabled' });
  };
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const dialog = page.locator('dialog.sf-dialog[open]');
  const accept = dialog.locator('.sf-confirm');
  const toast = (text, tone = 'success') => page.locator('.sf-toast[data-tone=' + tone + ']').filter({ hasText: text }).waitFor();
  const checkDialog = async (label, name) => {
    await dialog.waitFor();
    assert.equal(await accept.innerText(), label);
    assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    for (const control of [accept, dialog.locator('.sf-cancel')]) {
      const box = await control.boundingBox();
      assert(box && box.x >= 0 && box.x + box.width <= page.viewportSize().width && box.y >= 0 && box.y + box.height <= page.viewportSize().height);
    }
    if (name) await capture(name);
  };
  const cancel = async () => {
    await dialog.locator('.sf-cancel').click();
    await dialog.waitFor({ state: 'hidden' });
  };
  const guestStatus = async id => (await guest.request.get('/media/' + id)).status();
  const login = await ctx.request.post(prefix + '/session', { headers: { 'X-Blog-Request': '1' }, data: { username, password } });
  assert.equal((await read(login)).username, username);

  const key = randomUUID().slice(0, 8);
  await page.goto('/articles?categoryId=1&type=TECH');
  await page.locator('.cat-choices [aria-current="true"]').filter({ hasText: '技术' }).waitFor();
  await page.locator('.cat-query [name=tag]').waitFor();
  await page.locator('.cat-count, .cat-status').first().waitFor();
  assert.equal(await page.locator('[name=categoryId]').count(), 0);
  await page.goto('/admin/articles/new');
  await page.locator('#sc-articleType').waitFor();
  await page.locator('#sc-tags').waitFor();
  assert.equal(await page.locator('[name=categoryId]').count(), 0);
  assert.equal(await page.locator('#studio-nav a[href="/admin/categories"]').count(), 0);
  assert.deepEqual(errors, []);

  await page.goto('/admin/settings');
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  await page.locator('.mg-setting').first().waitFor();
  assert.equal(writes.length, 0);
  const settings = await admin('/settings');
  const zone = page.locator('.mg-setting [name=site_timezone]');
  const description = page.locator('.mg-setting [name=site_description]');
  const pending = '收集路上的明信片 ' + key;
  await description.fill(pending);
  await zone.fill('Invalid/PostalZone');
  const error = await request('PUT', '/settings/site_timezone', () => button('保存站点时区').click());
  assert(error.status() >= 400 && error.status() < 500);
  await toast('时区', 'error');
  await capture('settings-error');
  assert.equal((await admin('/settings')).site_timezone, settings.site_timezone);
  await zone.fill(String(settings.site_timezone ?? ''));
  await button('保存站点时区').click();
  await toast('没有变化', 'info');
  assert.equal(await page.locator('.mg-notice').textContent(), '');
  const leave = page.locator('#studio-nav a[data-section=media]');
  await leave.click();
  await checkDialog('放弃并离开', 'settings-leave');
  await cancel();
  assert.equal(await description.inputValue(), pending);
  await leave.click();
  await accept.click();
  await page.locator('.mg-upload').waitFor();
  assert.equal((await admin('/settings')).site_description, settings.site_description);
  assert.deepEqual(writes.filter(w => w.includes('/settings/')), ['PUT /settings/site_timezone']);
  console.log('站点时区无效返回', error.status(), '离开取消保留本地输入，放弃离开未写入简介');

  const image = await ctx.request.get('/assets/stamps.webp');
  assert.equal(image.status(), 200);
  const file = '冬日邮票-' + key + '.webp';
  await page.locator('.mg-upload input[type=file]').setInputFiles({ name: file, mimeType: 'image/webp', buffer: await image.body() });
  const media = await read(await request('POST', '/media', () => button('上传文件').click()));
  const item = page.locator('.mg-media-row').filter({ hasText: file });
  const visibility = '/media/' + media.id + '/visibility';
  assert.equal(await guestStatus(media.id), 404);
  await page.setViewportSize({ width: 390, height: 844 });
  await button('设为公开', item).click();
  await checkDialog('确认公开', 'library-public-mobile');
  await cancel();
  assert.equal(await guestStatus(media.id), 404);
  assert(!writes.includes('PUT ' + visibility));
  await button('设为公开', item).click();
  assert.equal((await put(visibility, accept)).visibility, 'PUBLIC');
  await toast('已设为公开');
  assert.equal(await guestStatus(media.id), 200);
  await button('设为私密', item).click();
  await checkDialog('设为私密');
  assert.equal((await put(visibility, accept)).visibility, 'PRIVATE');
  assert.equal(await guestStatus(media.id), 404);
  await button('删除', item).click();
  await checkDialog('永久删除', 'library-delete-mobile');
  await read(await request('DELETE', '/media/' + media.id, () => accept.click()));
  await toast('已删除');
  await item.waitFor({ state: 'hidden' });
  assert.equal(writes.filter(w => w === 'PUT ' + visibility).length, 2);
  console.log('媒体', media.id, '取消公开、公开、私密，访客分别 404、200、404，随后删除 HTTP 200');

  await page.setViewportSize(desktop);
  await page.goto('/admin/music');
  const playlist = await admin('/music');
  const audio = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5', '-f', 'wav', 'pipe:1']);
  const title = '风铃-' + key;
  const song = await read(await request('POST', '/music/upload', () => page.locator('.sm-drop input[type=file]').setInputFiles({
    name: title + '.wav', mimeType: 'audio/wav', buffer: audio
  })));
  const save = button('保存歌单');
  const songs = () => writes.filter(w => w === 'PUT /music').length;
  await save.click();
  await checkDialog('确认并保存', 'playlist-permissions');
  assert((await dialog.innerText()).includes(title));
  await cancel();
  assert.equal(songs(), 0);
  assert.equal(await guestStatus(song.id), 404);
  assert.equal((await admin('/music')).version, playlist.version);
  await save.click();
  const saved = await put('/music', accept);
  await toast('歌单已保存');
  assert.equal(saved.version, playlist.version + 1);
  assert.equal(await guestStatus(song.id), 200);
  const renamed = title + ' 变奏';
  const track = page.locator('.sm-track').last();
  await track.getByRole('textbox', { name: '曲名' }).fill(renamed);
  const edited = await put('/music', save);
  assert.equal(edited.tracks.find(t => t.mediaId === song.id).title, renamed);
  assert.equal(await dialog.count(), 0);
  await track.getByRole('checkbox').uncheck();
  await save.click();
  await checkDialog('确认并保存');
  assert((await dialog.innerText()).includes('设为私密'));
  assert.equal((await put('/music', accept)).version, playlist.version + 3);
  assert.equal(await guestStatus(song.id), 404);
  assert.equal(songs(), 3);
  assert.deepEqual(errors, []);
  console.log('歌单', song.id, '取消后访客 404，确认后 200，仅修改曲名直接保存，设为私密后 404，合计三次 PUT');
} finally { await browser.close(); }
