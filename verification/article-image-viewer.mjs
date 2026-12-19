import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Runs against the actual site and its media endpoints. Set ARTICLE_SLUG to an article with a photo.
const base = process.env.BLOG_PREVIEW_URL || 'http://127.0.0.1:5173';
const backend = process.env.BACKEND_ORIGIN || 'http://127.0.0.1:8091';
const evidence = process.env.IMAGE_VIEWER_EVIDENCE;
const checkFixture = process.env.IMAGE_VIEWER_CHECK_FIXTURE === '1';
const slug = process.env.ARTICLE_SLUG;
if (!slug) throw new Error('请设置用于验证的公开文章 ARTICLE_SLUG。');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const articlePath = '/articles/' + encodeURIComponent(slug);
const sha = bytes => createHash('sha256').update(Buffer.from(bytes)).digest('hex');
const proof = {};

async function get(url) {
  const response = await fetch(url);
  assert.equal(response.status, 200, String(url));
  return response;
}

async function frame(page, element) {
  const dimensions = await element.evaluate(img => {
    const box = img.getBoundingClientRect();
    const caption = img.closest('figure').querySelector('figcaption:not([hidden])')?.getBoundingClientRect();
    return { shownWidth: box.width, shownHeight: box.height, originalWidth: img.naturalWidth, originalHeight: img.naturalHeight,
      viewportWidth: innerWidth, viewportHeight: innerHeight, inside: box.top >= 0 && box.left >= 0 &&
        box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1, captionGap: caption ? caption.top - box.bottom : null };
  });
  assert.ok(dimensions.inside);
  if (dimensions.captionGap != null) assert.ok(dimensions.captionGap >= 0 && dimensions.captionGap < 14, '图注应紧挨图片');
  const shape = dimensions.originalWidth / dimensions.originalHeight;
  assert.ok(Math.abs(dimensions.shownWidth / dimensions.shownHeight / shape - 1) < 0.02, '图片比例应保留');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  return dimensions;
}

async function screenshot(page, filename) {
  if (evidence) await page.screenshot({ path: join(evidence, filename), animations: 'disabled' });
}

async function checkPublic(browser, item) {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  try {
    const page = await desktop.newPage();
    await page.goto(new URL(articlePath, base).href);
    assert.equal(await page.getByRole('heading', { level: 1 }).first().textContent(), item.title);
    const trigger = page.locator('.cat-markdown .image-viewer-trigger').first();
    const thumbnail = trigger.locator('img');
    await thumbnail.waitFor();
    const initial = await thumbnail.boundingBox();
    const source = await thumbnail.evaluate(img => img.currentSrc || img.src);
    const mediaPath = new URL(source);
    assert.equal(mediaPath.origin, new URL(base).origin);
    const originals = await Promise.all([get(mediaPath), get(new URL(mediaPath.pathname, backend))]);
    assert.equal(sha(await originals[0].arrayBuffer()), sha(await originals[1].arrayBuffer()));
    const viewer = page.getByRole('dialog', { name: '图片预览' });
    const photo = viewer.locator('img');
    const close = viewer.getByRole('button', { name: '关闭图片预览' });
    await trigger.press('Enter');
    await photo.waitFor();
    assert.equal(await photo.getAttribute('src'), source);
    assert.equal(await close.evaluate(el => el === document.activeElement), true);
    const displayed = await frame(page, photo);
    assert.equal(new URL(page.url()).pathname, articlePath);
    if (checkFixture) {
      assert.ok(displayed.shownWidth * displayed.shownHeight > initial.width * initial.height, '打开后实际显示面积应增大');
      assert.equal(await viewer.locator('figcaption').textContent(), '保留原有图注');
    }
    await screenshot(page, 'desktop.png');
    await page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'hidden' });
    assert.equal(await trigger.evaluate(el => el === document.activeElement), true);

    if (checkFixture) {
      await page.getByRole('button', { name: '放大图片 封面', exact: true }).click();
      await photo.waitFor();
      assert.equal(await photo.getAttribute('src'), source);
      await close.click();
      await viewer.waitFor({ state: 'hidden' });
      const linkedPhoto = page.getByRole('link', { name: '放大图片 检索流程', exact: true });
      await linkedPhoto.click();
      await photo.waitFor();
      assert.notEqual(await photo.getAttribute('src'), source);
      await photo.click();
      assert.equal(await viewer.isVisible(), true);
      await page.mouse.click(3, 100);
      await viewer.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: '放大图片 暂缺配图', exact: true }).click();
      await viewer.getByText('图片暂时无法加载。', { exact: true }).waitFor();
      await close.click();
      await viewer.waitFor({ state: 'hidden' });
      const navigation = page.getByRole('link', { name: '链接到目录', exact: true });
      assert.equal(await navigation.getAttribute('aria-haspopup'), null);
      await navigation.click();
      await page.waitForURL(new URL('/articles', base).href);
    }
    proof.public = { id: item.id, source: mediaPath.pathname, before: initial, displayed, closeAndFocus: true, realMediaHTTP: 200 };
  } finally {
    await desktop.close();
  }

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, locale: 'zh-CN'
  });
  try {
    const page = await mobile.newPage();
    await page.goto(new URL(articlePath, base).href);
    await page.locator('.cat-markdown .image-viewer-trigger').first().tap();
    const viewer = page.getByRole('dialog', { name: '图片预览' });
    const photo = viewer.locator('img');
    await photo.waitFor();
    const displayed = await frame(page, photo);
    await screenshot(page, 'mobile.png');
    await viewer.getByRole('button', { name: '关闭图片预览' }).tap();
    await viewer.waitFor({ state: 'hidden' });
    proof.mobile = { displayed, touchOpenAndClose: true };
  } finally {
    await mobile.close();
  }
}

async function checkEditor(browser, media, username, password) {
  assert.match(media, /^\/media\/[1-9]\d*$/);
  assert.equal((await fetch(new URL(media, base))).status, 404);
  const session = await browser.newContext({ viewport: { width: 1200, height: 800 }, locale: 'zh-CN' });
  try {
    const login = await session.request.post(new URL('/api/v1/admin/session', base).href, {
      headers: { Origin: base, 'X-Blog-Request': '1' }, data: { username, password }
    });
    assert.equal(login.status(), 200);
    const page = await session.newPage();
    await page.goto(new URL('/admin/articles/new', base).href);
    const writes = [];
    page.on('request', request => {
      if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') writes.push(request.method());
    });
    await page.locator('#sc-title').fill('图片预览验证');
    await page.getByRole('button', { name: 'Markdown 源码', exact: true }).click();
    const markdown = '![编辑台私密图](' + media + '#image)';
    await page.locator('#sc-bodyMarkdown').fill(markdown);
    await page.getByRole('button', { name: '预览整篇', exact: true }).click();
    const preview = page.locator('dialog.sc-article-preview[open]');
    await preview.getByRole('button', { name: '放大图片 编辑台私密图', exact: true }).click();
    const viewer = page.getByRole('dialog', { name: '图片预览' });
    await viewer.locator('img').waitFor();
    await page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'hidden' });
    assert.equal(await preview.isVisible(), true);
    await page.keyboard.press('Escape');
    await preview.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#sc-bodyMarkdown').inputValue(), markdown);
    assert.deepEqual(writes, []);
    proof.editor = { anonymousPrivateMediaHTTP: 404, nestedEscape: true, writes: writes.length };
  } finally {
    await session.close();
  }
}

if (evidence) await mkdir(evidence, { recursive: true });
const detail = await get(new URL('/api/v1' + articlePath, base));
const item = (await detail.json()).data;
assert.equal(item.slug, slug);
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
try {
  await checkPublic(browser, item);
  const { IMAGE_VIEWER_PRIVATE_MEDIA: media, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password } = process.env;
  if (media) await checkEditor(browser, media, username, password);
  if (evidence) await writeFile(join(evidence, 'browser.json'), JSON.stringify(proof, null, 2));
  console.log(JSON.stringify(proof, null, 2));
} finally {
  await browser.close();
}
