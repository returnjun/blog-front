import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { pageUrl } from '../public/catalog-elements.js';
import { renderCommentManagement, renderModeration } from '../public/studio-discussion.js';

test('已经打开的旧写作台与新入口共用评论管理页面', () => {
  assert.equal(typeof renderCommentManagement, 'function');
  assert.equal(renderModeration, renderCommentManagement);
});

const server = fileURLToPath(new URL('../server.mjs', import.meta.url));

test('文章目录忽略旧分类参数，保留类型、关键词、标签和投递日', () => {
  const params = new URLSearchParams('categoryId=1&type=TECH&keyword=SQL&tag=MySQL&publishedDate=2026-12-12');
  assert.equal(pageUrl('articles', params, { page: 2 }), '/articles?type=TECH&keyword=SQL&tag=MySQL&publishedDate=2026-12-12&page=2');
  assert.equal(pageUrl('articles', new URLSearchParams('categoryId=3')), '/articles');
});

test('后端不可用时访客页返回可重试的 503，写作台仍可打开，旧路径仍为 404', { timeout: 12000 }, async t => {
  const service = spawn(process.execPath, [server], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', PUBLIC_ORIGIN: '', BACKEND_ORIGIN: 'http://127.0.0.1:0' },
    windowsHide: true, stdio: ['ignore', 'pipe', 'inherit']
  });
  const exited = once(service, 'exit');
  t.after(async () => {
    if (service.exitCode === null && !service.signalCode) service.kill();
    await exited;
  });
  const lines = createInterface({ input: service.stdout });
  const [banner] = await Promise.race([
    once(lines, 'line'), exited.then(() => { throw new Error('前端未能监听测试端口'); })
  ]);
  lines.close();
  const address = banner.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
  assert.ok(address, banner);
  const studio = await readFile(new URL('../public/studio.html', import.meta.url), 'utf8');
  for (const route of ['/admin', '/admin/', '/admin/index.html', '/admin/articles/new',
    '/admin/drafts', '/admin/drafts/?page=2', '/admin/articles?inTrash=true', '/admin/series', '/admin/series?id=18',
    '/admin/comments', '/admin/comments?page=2',
    '/admin/ai', '/admin/ai?conversation=18', '/admin/music', '/admin/friend-links', '/admin/friend-links/',
    '/admin/articles/18', '/admin/tools/2', '/admin/projects?page=2', '/admin/media', '/admin/settings']) {
    const response = await fetch(new URL(route, address));
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex', route);
    assert.equal(await response.text(), studio, route);
  }
  for (const file of ['studio-content.css', 'studio-series.css', 'studio-series.js']) {
    if (file.endsWith('.css')) assert.ok(studio.includes('href="/' + file + '"'), file);
    const response = await fetch(new URL(file, address));
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get('cache-control'), 'no-cache', file);
    assert.equal(await response.text(), await readFile(new URL('../public/' + file, import.meta.url), 'utf8'));
  }
  for (const route of ['/', '/decisions?date=2026-12-13', '/reader?next=/articles/example',
    '/tools', '/tools/focus/', '/tools/future-letter', '/catalog/tools/focus', '/articles?publishedDate=2026-12-20']) {
    const response = await fetch(new URL(route, address));
    assert.equal(response.status, 503, route);
    assert.equal(response.headers.get('retry-after'), '60', route);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex', route);
    const html = await response.text();
    assert.match(html, /<h1>暂时无法读取<\/h1>/);
    assert.doesNotMatch(html, /public-snapshot|rel="canonical"/);
  }
  assert.equal((await fetch(new URL('/sitemap.xml', address))).status, 503);
  for (const route of ['/tools/unknown', '/tools/focus/other', '/admin/admin.js', '/admin/admin.css', '/admin/unknown', '/admin/categories', '/admin/categories/', '/admin/drafts/18', '/missing-asset.css']) {
    const response = await fetch(new URL(route, address));
    assert.equal(response.status, 404, route);
    assert.equal((await response.json()).detail, '找不到这个页面或文件。');
  }
  const write = await fetch(new URL('/admin/', address), { method: 'POST' });
  assert.equal(write.status, 405);
  assert.equal(write.headers.get('allow'), 'GET, HEAD');
});
