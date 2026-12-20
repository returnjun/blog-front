import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';

const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password,
  PLAYWRIGHT_PATH, BROWSER_EXECUTABLE, STUDIO_EDITOR_ISOLATED, QA_OUT } = process.env;
if (base !== 'http://127.0.0.1:15173' || username !== 'editor-qa' || !password || STUDIO_EDITOR_ISOLATED !== 'yes') {
  throw Error('相册验收只能在隔离环境中运行');
}
if (QA_OUT) await mkdir(QA_OUT, { recursive: true });
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: BROWSER_EXECUTABLE });
const desktop = { width: 1440, height: 1050 };
const options = { baseURL: base, locale: 'zh-CN', viewport: desktop };
const headers = { 'X-Blog-Request': '1' };
const owner = await browser.newContext(options);
const guest = await browser.newContext(options);
const page = await owner.newPage();
const reader = await guest.newPage();
const errors = [];
for (const tab of [page, reader]) {
  tab.setDefaultTimeout(18000);
  tab.on('pageerror', error => errors.push(error.message));
}
const photos = ['kasukabe.webp', 'kasukabe-snow.webp'].map(name =>
  fileURLToPath(new URL('../public/assets/' + name, import.meta.url)));
const admin = '/api/v1/admin/albums';
const front = '/api/v1/albums';
const title = '晴天和雪天的春日部';
const captions = ['沿着开满花的小路，寄出春天的第一封信。', '雪落在红邮筒上，远处的小火车刚刚进站。'];
const button = name => page.getByRole('button', { name, exact: true });
const editor = page.locator('.sa-studio');
const tiles = editor.locator('.sa-photo');
const media = new Set();
let albumId;
let removed = false;
async function read(response) {
  const body = await response.json();
  assert.equal(response.status(), 200, body.info);
  assert.equal(body.code, '0000', body.info);
  return body.data;
}
const capture = async (tab, label) => {
  if (QA_OUT) await tab.screenshot({ path: join(QA_OUT, 'albums-' + label + '.png'), animations: 'disabled' });
};
function waitWrite(method, path) {
  return page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === method);
}
async function save(publish = false) {
  const method = albumId ? 'PUT' : 'POST';
  const path = albumId ? admin + '/' + albumId : admin;
  const [response] = await Promise.all([
    waitWrite(method, path),
    (async () => {
      await button('保存相册').click();
      if (publish) {
        const dialog = page.locator('dialog.sf-dialog[open]');
        await dialog.locator('.sf-files li').nth(1).waitFor();
        assert.equal(await dialog.locator('.sf-files li').count(), 2);
        await button('公开并保存').click();
      }
    })()
  ]);
  const result = await read(response);
  albumId ??= result.id;
  assert.equal(result.id, albumId);
  assert.equal(result.title, title);
  assert.equal(result.photoCount, 2);
  assert.equal(result.visibility, publish ? 'PUBLIC' : 'PRIVATE');
  assert.equal(result.coverMediaId, result.photos[1].mediaId);
  assert.deepEqual(result.photos.map(photo => photo.caption), captions);
  assert.deepEqual(new Set(result.photos.map(photo => photo.mediaId)), media);
  await editor.locator('.sa-note').filter({ hasText: '已保存' }).waitFor();
  console.log(method, path, 200, '相册', result.id, result.visibility, '版本', result.version, '封面', result.coverMediaId);
  return result;
}
const photoUrl = id => front + '/' + albumId + '/photos/' + id;
async function checkHidden() {
  const list = await read(await guest.request.get(front));
  assert(!list.some(a => a.id === albumId));
  assert.equal((await guest.request.get(front + '/' + albumId)).status(), 404);
  for (const id of media) assert.equal((await guest.request.get(photoUrl(id))).status(), 404);
  console.log('访客列表无此相册，详情与两张照片均返回 404');
}
async function waitImage(image) {
  await image.scrollIntoViewIfNeeded();
  await image.evaluate(async element => {
    await element.decode();
    if (!element.naturalWidth) throw Error('照片未成功解码');
  });
}
try {
  const session = await read(await owner.request.post('/api/v1/admin/session', { headers, data: { username, password } }));
  assert.equal(session.username, username);
  assert.equal((await guest.request.get(admin)).status(), 401);
  await page.goto('/admin/albums');
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  await button('新建相册').click();
  await editor.locator('[name=title]').fill(title);
  await editor.locator('[name=description]').fill('同一个红邮筒，收藏了两个季节。');
  const visible = editor.locator('[name=visibility]');
  assert.equal(await visible.inputValue(), 'PRIVATE');
  await editor.locator('input[type=file]').setInputFiles(photos);
  await tiles.nth(1).waitFor();
  assert.equal(await tiles.count(), 2);
  for (const [index, text] of captions.entries()) {
    const tile = tiles.nth(index);
    const id = Number(await tile.getAttribute('data-media-id'));
    assert(Number.isSafeInteger(id) && id > 0);
    media.add(id);
    await tile.getByPlaceholder('添加照片说明').fill(text);
    await waitImage(tile.locator('img'));
  }
  assert.equal(media.size, 2);
  await tiles.nth(1).getByRole('button', { name: '设为封面' }).click();
  await capture(page, 'editor');
  const saved = await save();
  await checkHidden();

  await visible.selectOption('PUBLIC');
  const published = await save(true);
  await button('返回相册列表').click();
  const card = page.locator('.sa-card').filter({ has: page.locator('img[src="/media/' + saved.coverMediaId + '"]') });
  await waitImage(card.locator('img'));
  assert((await card.innerText()).includes('公开'));
  await capture(page, 'admin');
  await card.click();
  await editor.locator('input[name=title]').waitFor();
  assert.equal(await visible.inputValue(), 'PUBLIC');
  assert.equal(await tiles.nth(1).locator('input').inputValue(), captions[1]);

  const live = await read(await guest.request.get(front + '/' + albumId));
  assert.deepEqual(live.photos, published.photos);
  for (const id of media) {
    const photo = await guest.request.get(photoUrl(id));
    assert.equal(photo.status(), 200);
    assert.match(photo.headers()['content-type'], /^image\/webp/);
    assert.match(photo.headers()['cache-control'], /no-store/);
    assert([401, 403, 404].includes((await guest.request.get('/media/' + id)).status()));
  }
  await reader.goto('/albums');
  await reader.getByRole('radio', { name: '雪天', exact: true }).check();
  const link = reader.locator('.album-card[href="/albums/' + albumId + '"]');
  await link.waitFor();
  assert((await link.innerText()).includes(title));
  await waitImage(link.locator('img').first());
  await capture(reader, 'list');
  await link.click();
  await reader.waitForURL('**/albums/' + albumId);
  const images = reader.locator('.album-photo');
  await images.nth(1).waitFor();
  assert.equal(await images.count(), 2);
  for (const i of [0, 1]) await waitImage(images.nth(i).locator('img'));
  await capture(reader, 'detail');
  await images.first().click();
  const dialog = reader.locator('dialog.album-viewer[open]');
  const shown = index => dialog.locator('img[src$="/photos/' + live.photos[index].mediaId + '"]:visible');
  await waitImage(shown(0));
  await reader.keyboard.press('ArrowRight');
  await waitImage(shown(1));
  await capture(reader, 'viewer');
  await reader.keyboard.press('ArrowLeft');
  await waitImage(shown(0));
  await reader.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  console.log('公开相册读取成功，已核验原图权限与大图键盘翻页');
  for (const target of [reader, page]) {
    await target.setViewportSize({ width: 390, height: 844 });
    assert(await target.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
      '手机页面存在横向溢出');
    await capture(target, target === reader ? 'mobile' : 'editor-mobile');
  }

  await page.setViewportSize(desktop);
  await reader.setViewportSize(desktop);
  await reader.locator('.site-nav a[href="/"]').click();
  const preview = reader.locator('.album-previews a[href="/albums/' + albumId + '"]');
  await preview.waitFor();
  assert((await preview.innerText()).includes(title));
  const prints = reader.locator('.preview-prints .album-photo');
  const visibleAlbums = (await read(await guest.request.get(front))).filter(item => item.coverMediaId);
  if (visibleAlbums.length === 1) {
    assert.equal(await prints.count(), 2);
    const cover = prints.first().locator('img');
    await waitImage(cover);
    assert.equal(await cover.getAttribute('src'), photoUrl(saved.coverMediaId));
    assert.equal(await prints.last().locator('img').getAttribute('src'), photoUrl(live.photos[0].mediaId));
    await prints.first().click();
    await waitImage(shown(1));
    await reader.keyboard.press('ArrowLeft');
    await waitImage(shown(0));
    await reader.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert(await prints.first().evaluate(el => el === document.activeElement));
  } else {
    const cover = preview.locator('img');
    await waitImage(cover);
    assert.equal(await cover.getAttribute('src'), photoUrl(saved.coverMediaId));
  }
  await capture(reader, 'home');
  for (const width of [320, 390, 575, 700, 850, 999, 1000, 1050, 1140, 1141, 1142, 1180, 1290, 1440]) {
    await reader.setViewportSize({ width, height: 900 });
    const overflow = await reader.evaluate(() => ['html', '.topbar', '.site-nav', '.home-columns', '.album-previews']
      .filter(selector => {
        const el = document.querySelector(selector);
        return el.scrollWidth > el.clientWidth + 1;
      }));
    assert.deepEqual(overflow, [], width + 'px 宽度下有内容溢出 ' + overflow.join(' '));
  }
  await preview.click();
  await images.first().waitFor();
  await visible.selectOption('PRIVATE');
  await save();
  await checkHidden();
  await button('删除相册').click();
  const [deletion] = await Promise.all([waitWrite('DELETE', admin + '/' + albumId), button('确认删除').click()]);
  await read(deletion);
  removed = true;
  await button('新建相册').waitFor();
  assert.equal((await owner.request.get(admin + '/' + albumId)).status(), 404);
  for (const id of media) assert.equal((await owner.request.get('/media/' + id)).status(), 200);
  assert.deepEqual(errors, []);
  console.log('已移除本次验收相册，原文件仍在媒体库');
} catch (error) {
  await capture(page, 'failed-admin').catch(() => {});
  await capture(reader, 'failed-front').catch(() => {});
  if (errors.length) console.error('页面异常', errors);
  throw error;
} finally {
  try {
    if (albumId && !removed) {
      const response = await owner.request.get(admin + '/' + albumId);
      if (response.ok()) {
        const item = await read(response);
        if (item.id === albumId && item.title === title && item.photos.every(p => media.has(p.mediaId))) {
          await read(await owner.request.delete(admin + '/' + albumId + '?version=' + item.version, { headers }));
        }
      }
    }
    for (const id of media) await read(await owner.request.delete('/api/v1/admin/media/' + id, { headers }));
  } finally { await browser.close(); }
}
