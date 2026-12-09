import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Reads the running studio with a real test account. No dashboard data is created or edited.
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const { BLOG_PREVIEW_URL: base, STUDIO_QA_USERNAME: username, STUDIO_QA_PASSWORD: password } = process.env;
if (!base || !username || !password) throw new Error('请配置测试写作台地址和测试站主账号。');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  const errors = [], writes = [];
  const replies = new Map();
  page.on('pageerror', error => errors.push(error.name));
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/') && pathname !== '/api/v1/admin/session' && request.method() !== 'GET') writes.push(pathname);
  });
  page.on('response', response => {
    const { pathname, searchParams } = new URL(response.url());
    const collection = /^\/api\/v1\/admin\/(articles|projects|tools)$/.exec(pathname)?.[1];
    if (collection && response.request().method() === 'GET') {
      const key = collection === 'articles' ? searchParams.get('shelf') : collection;
      replies.set(key, response);
    }
  });
  await page.goto(new URL('/admin/', base).href);
  await page.getByLabel('站主账号').fill(username);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录写作台' }).click();
  await page.getByRole('heading', { name: '邮局工作台', exact: true }).waitFor();
  await page.waitForFunction(() => {
    const values = [...document.querySelectorAll('.st-count strong')];
    return values.length === 4 && values.every(el => /^\d+$/.test(el.textContent.trim()));
  });
  const destinations = { drafts: '/admin/drafts', finished: '/admin/articles', projects: '/admin/projects', tools: '/admin/tools' };
  for (const [shelf, href] of Object.entries(destinations)) {
    const response = replies.get(shelf);
    assert.equal(response?.status(), 200, shelf);
    const { data, code } = await response.json();
    assert.equal(code, '0000');
    const card = page.locator('.st-count[href="' + href + '"]');
    assert.equal(await card.locator('strong').innerText(), String(data.total));
    if (shelf === 'drafts' || shelf === 'finished') {
      const links = page.locator('[aria-labelledby="recent-' + shelf + '"] .st-recent-row');
      assert.deepEqual(await links.evaluateAll(rows => rows.map(row => row.getAttribute('href'))),
        data.items.slice(0, 5).map(item => '/admin/articles/' + item.id));
    }
    console.log(shelf, 'HTTP', response.status(), 'count', data.total);
  }
  await page.getByRole('radio', { name: '雪天', exact: true }).check();
  const stamps = await page.locator('.st-count-stamp').evaluateAll(elements => elements.map(el => {
    const style = getComputedStyle(el);
    return {
      image: style.backgroundImage, x: style.backgroundPositionX, size: style.backgroundSize,
      icon: el.querySelector('use')?.getAttribute('href') ?? null
    };
  }));
  assert.equal(stamps.length, 4);
  assert.match(stamps[0].image, /repeating-linear-gradient/);
  assert.equal(stamps[0].icon, '/icons.svg#pen');
  assert.deepEqual(stamps.slice(1).map(stamp => stamp.x), ['0%', '50%', '100%']);
  for (const stamp of stamps.slice(1)) {
    assert.equal(stamp.icon, null);
    assert.equal(stamp.size, '300% 100%');
    assert.equal(stamp.image, 'url("' + new URL('/assets/stamps.webp', base).href + '")');
  }
  const decoded = await page.evaluate(async url => {
    const image = new Image();
    image.src = url;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  }, new URL('/assets/stamps.webp', base).href);
  assert.ok(decoded[1] > 0 && decoded[0] === 3 * decoded[1]);
  for (const width of [320, 390, 700, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: width <= 700 ? 844 : 900 });
    const layout = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.st-count')];
      const boxes = cards.map(el => el.getBoundingClientRect());
      return {
        width: document.documentElement.scrollWidth,
        heights: boxes.map(box => Math.round(box.height)),
        stamps: cards.map(el => el.querySelector('.st-count-stamp')).filter(el => el.offsetWidth)
          .map(el => [el.offsetWidth, el.offsetHeight]),
        recentTop: Math.round(document.querySelector('.st-recent-panels').getBoundingClientRect().top + scrollY)
      };
    });
    assert.ok(layout.width <= width + 1, '横向溢出：' + width);
    assert.ok(Math.max(...layout.heights) - Math.min(...layout.heights) <= 2, '统计卡高度不一致：' + width);
    assert.equal(layout.stamps.length, 4);
    for (const [w, h] of layout.stamps) {
      assert.ok(w === h && w >= 32 && w <= 53, '邮票尺寸失真：' + width + ', ' + w + '×' + h);
    }
    assert.ok(Math.max(...layout.heights) <= (width <= 390 ? 72 : 85), '统计卡占用了过多高度：' + width);
    console.log(width, 'card heights', layout.heights.join('/'), 'stamp sizes', JSON.stringify(layout.stamps), 'recent begins at', layout.recentTop);
  }
  const screenshot = (name, fullPage) => page.screenshot({
    path: fileURLToPath(new URL('./studio-dashboard-' + name + '.jpg', import.meta.url)),
    type: 'jpeg', quality: 92, fullPage
  });
  await screenshot('desktop', true);
  await page.getByRole('navigation', { name: '内容概览' }).screenshot({
    path: fileURLToPath(new URL('./studio-dashboard-stamps.jpg', import.meta.url)), type: 'jpeg', quality: 95
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('radio', { name: '晴天', exact: true }).check();
  const menu = page.getByRole('button', { name: /写作台导航/ });
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');
  await menu.click();
  assert.equal(await menu.getAttribute('aria-expanded'), 'true');
  const navigation = page.getByRole('navigation', { name: '写作台导航' });
  await navigation.getByRole('link', { name: '草稿箱', exact: true }).waitFor();
  await page.keyboard.press('Tab');
  assert.ok(await navigation.getByRole('link').first().evaluate(el => el === document.activeElement));
  await menu.click();
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');
  assert.ok(await navigation.isHidden());
  await page.keyboard.press('Tab');
  assert.ok(await page.getByRole('link', { name: '写一篇文章', exact: true }).evaluate(el => el === document.activeElement));
  await page.getByRole('heading', { name: '邮局工作台', exact: true }).click();
  await screenshot('mobile', true);

  await page.getByRole('link', { name: '写一篇文章', exact: true }).click();
  await page.locator('.sc-editor').waitFor();
  assert.equal(new URL(page.url()).pathname, '/admin/articles/new');
  await page.goBack();
  await page.getByRole('heading', { name: '邮局工作台', exact: true }).waitFor();
  for (const [shelf, href] of Object.entries(destinations)) {
    const title = { drafts: '草稿箱', finished: '已成稿文章', projects: '作品展柜', tools: '工具口袋' }[shelf];
    await page.locator('.st-count[href="' + href + '"]').click();
    await page.getByRole('heading', { name: title, level: 1, exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, href);
    await page.goBack();
    await page.getByRole('heading', { name: '邮局工作台', exact: true }).waitFor();
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log('真实计数与列表、晴雪两套外观、手机导航、新建入口及返回均通过。');
} finally {
  await browser.close();
}
