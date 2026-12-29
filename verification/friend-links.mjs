import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { join } from 'node:path';

// 本脚本实际新增、修改和删除友链。仅用于单独启动的空白验收站点。
const { BLOG_PREVIEW_URL: baseURL, QA_OUT, BLOG_PLAYWRIGHT_MODULE, BLOG_CHROME_EXECUTABLE,
  PERSONAL_SITE_ADMIN_USERNAME: user, PERSONAL_SITE_ADMIN_PASSWORD: password } = process.env;
if (!/^http:\/\/127\.0\.0\.1:15173\/?$/.test(baseURL) || !user || !password) {
  throw new Error('请指定隔离前端 15173 和专用测试站主');
}
const { chromium } = createRequire(import.meta.url)(BLOG_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: BLOG_CHROME_EXECUTABLE });
const errors = [];
try {
  const context = await browser.newContext({ baseURL, locale: 'zh-CN', viewport: { width: 1440, height: 900 } });
  context.setDefaultTimeout(10000);
  context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  const admin = await context.newPage();
  const home = await context.newPage();
  const card = home.locator('.home-friends');
  const rows = admin.locator('.mg-friend-row');
  const form = admin.locator('.mg-friend-form');
  const button = (name, root = admin) => root.getByRole('button', { name, exact: true }).click();
  async function snapshot(root, label) {
    if (QA_OUT) await root.screenshot({ path: join(QA_OUT, 'links-' + label + '.png'), animations: 'disabled' });
  }
  async function checkHome(names) {
    await home.goto('/');
    await card.locator('.friend-body:not([aria-busy])').waitFor({ state: 'attached' });
    const result = await context.request.get('/api/v1/friend-links');
    assert.equal(result.status(), 200);
    assert.deepEqual((await result.json()).data.map(item => item.name), names);
    assert.deepEqual(await card.locator('a strong').allTextContents(), names);
    assert.equal(await card.isVisible(), names.length > 0);
    if (!names.length) assert.equal(await card.boundingBox(), null);
    if (names.length > 1) {
      const [first, second] = await card.locator('.friend-site').evaluateAll(sites =>
        sites.map(site => site.getBoundingClientRect().toJSON()));
      if (home.viewportSize().width >= 1000) {
        assert.equal(second.top, first.top);
        assert.ok(second.left > first.right);
      } else {
        assert.equal(second.left, first.left);
        assert.ok(second.top > first.bottom);
      }
    }
    assert.equal(await home.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    console.log('公开列表和页面一致', names);
  }
  async function save(name, url, order, description = '') {
    await form.locator('[name=name]').fill(name);
    await form.locator('[name=url]').fill(url);
    await form.locator('[name=sortOrder]').fill(String(order));
    await form.locator('[name=description]').fill(description);
    await button('保存友链');
    await form.waitFor({ state: 'detached' });
  }
  async function remove(row) {
    await button('删除', row);
    await button('确认删除', admin.getByRole('dialog'));
    await row.waitFor({ state: 'detached' });
  }
  await admin.goto('/admin/friend-links');
  await admin.locator('[name=username]').fill(user);
  await admin.locator('[name=password]').fill(password);
  await button('登录写作台');
  await admin.getByText('还没有友链', { exact: true }).waitFor();
  await snapshot(admin.locator('.mg-view'), 'admin-empty');
  await checkHome([]);
  await home.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await snapshot(home, 'empty');
  await button('添加友链');
  await form.locator('[name=url]').fill('javascript:alert(1)');
  assert.equal(await form.locator('[name=url]').evaluate(el => el.validity.valid), false);
  await save('山间手记', 'https://example.org/journal', 10, '记录在山里走过的路');
  const mountain = rows.filter({ hasText: '山间手记' });
  await checkHome(['山间手记']);
  const first = card.locator('a');
  assert.equal(await first.getAttribute('href'), 'https://example.org/journal');
  assert.equal(await first.getAttribute('target'), '_blank');
  assert.match(await first.getAttribute('rel'), /noopener/);
  await button('添加友链');
  await save('海边邮局', 'https://example.org/sea', 2);
  await checkHome(['海边邮局', '山间手记']);
  await snapshot(card, 'filled');
  await home.getByRole('radio', { name: '雪天', exact: true }).check();
  await home.setViewportSize({ width: 320, height: 720 });
  await checkHome(['海边邮局', '山间手记']);
  await snapshot(card, 'mobile');
  await button('隐藏', mountain);
  await mountain.getByText('已隐藏').waitFor();
  await checkHome(['海边邮局']);
  await button('编辑', mountain);
  assert.equal(await form.locator('[name=visible]').isChecked(), false);
  await save('林间小路', 'https://example.org/forest', 0, '周末去散步');
  const forest = rows.filter({ hasText: '林间小路' });
  await checkHome(['海边邮局']);
  await button('显示', forest);
  await forest.getByText('首页展示').waitFor();
  await admin.reload();
  await forest.waitFor();
  await checkHome(['林间小路', '海边邮局']);
  await admin.setViewportSize({ width: 360, height: 760 });
  assert.equal(await admin.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await snapshot(admin.locator('.mg-view'), 'admin-mobile');
  await remove(forest);
  await remove(rows.filter({ hasText: '海边邮局' }));
  await admin.getByText('还没有友链', { exact: true }).waitFor();
  await checkHome([]);
  await home.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await snapshot(home, 'empty-snow');
  assert.deepEqual(errors, []);
  console.log('写作台与首页友链实际增删、修改、排序、隐藏、显示和刷新通过。');
} finally {
  await browser.close();
}
