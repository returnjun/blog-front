import assert from 'node:assert/strict';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

// 对独立验收文章实际计入一次阅读，全程走浏览器、前端和后端的正常入口。
if (!process.argv[2]) throw new Error('用法：node verification/analytics-multitab.mjs <公开测试文章的完整网址>');
const article = new URL(process.argv[2]);
const match = article.pathname.match(/^\/articles\/([a-z0-9-]+)\/?$/);
if (!match) throw new Error('请指定已发布的技术、生活或日记测试文章');
const snapshotUrl = new URL('/api/v1/analytics/articles/' + match[1], article);
const moduleName = process.env.BLOG_PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = await import(isAbsolute(moduleName) ? pathToFileURL(moduleName).href : moduleName);

async function snapshot() {
  const response = await fetch(snapshotUrl, { cache: 'no-store' });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.code, '0000');
  return result.data;
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.BLOG_CHROME_EXECUTABLE });
try {
  const before = await snapshot();
  const context = await browser.newContext();
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  const visitors = new Set();
  const visits = new Map();
  for (const page of pages) {
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/analytics/visit') {
        const body = request.postDataJSON();
        if (body.articleSlug === match[1]) {
          visitors.add(body.visitorId);
          visits.set(page, (visits.get(page) || 0) + 1);
        }
      }
    });
  }
  await Promise.all(pages.map(page => page.goto(article.href)));
  for (const page of pages) {
    await page.bringToFront();
    await page.locator('.cat-readership').waitFor({ state: 'visible' });
  }
  await pages[0].reload();
  await pages[0].bringToFront();
  await pages[0].locator('.cat-readership').waitFor({ state: 'visible' });
  assert.ok(visits.get(pages[0]) >= 2 && visits.get(pages[1]) >= 1, '两个标签和一次刷新均须实际发出阅读请求');
  assert.equal(visitors.size, 1, '两个标签页首次并发访问和刷新应使用同一访客标识');
  const after = await snapshot();
  assert.equal(after.viewCount, before.viewCount + 1);
  console.log('双标签和刷新通过，阅读次数从 %s 增至 %s。', before.viewCount, after.viewCount);
} finally {
  await browser.close();
}
