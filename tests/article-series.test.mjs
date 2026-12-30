import test from 'node:test';
import assert from 'node:assert/strict';
import { articleSeries, pageUrl, seriesChoices } from '../public/catalog-elements.js';
import { pageHead } from '../public/seo-meta.js';

test('归属链接只携带专栏 ID，未设置专栏的文章和独立页面没有链接', () => {
  const item = { articleType: 'TECH', seriesId: 9, seriesName: '实习 & 面试' };
  assert.deepEqual(articleSeries(item), { label: '专栏 · 实习 & 面试', href: '/articles?seriesId=9' });
  assert.equal(articleSeries({ articleType: 'LIFE' }), null);
  assert.equal(articleSeries({ ...item, seriesId: null, seriesName: null }), null);
  assert.equal(articleSeries({ ...item, articleType: 'PAGE' }), null);
});

test('专栏可叠加类型、搜索、标签和日期，切换或清空专栏时回到第一页', () => {
  const params = new URLSearchParams('page=3&seriesId=9&type=TECH&tag=c%2B%2B&keyword=java&publishedDate=2026-11-12');
  const suffix = '&keyword=java&tag=c%2B%2B&publishedDate=2026-11-12';
  const list = seriesChoices([{ id: 9, name: '实习面试', articleCount: 4 }, { id: 7, name: '笔记', articleCount: 1 }], params);
  assert.deepEqual(list.map(row => row.current), [false, true, false]);
  assert.equal(list[1].articleCount, 4);
  assert.equal(list[2].href, '/articles?type=TECH&seriesId=7' + suffix);
  assert.equal(list[0].href, '/articles?type=TECH' + suffix);
  assert.equal(pageUrl('articles', params, { page: 4 }), '/articles?type=TECH&seriesId=9' + suffix + '&page=4');
  assert.equal(pageUrl('articles', params, { type: 'DIARY' }), '/articles?type=DIARY&seriesId=9' + suffix);
  assert.equal(pageUrl('articles', params, { type: 'PAGE' }), '/articles?type=PAGE' + suffix);
  assert.equal(pageUrl('articles', new URLSearchParams('type=PAGE'), { seriesId: 9 }), '/articles?seriesId=9');
});

test('没有公开专栏时不显示空入口，失效的专栏链接仍可清除，其他目录不传专栏参数', () => {
  assert.deepEqual(seriesChoices([], new URLSearchParams()), []);
  const params = new URLSearchParams('seriesId=7');
  assert.equal(seriesChoices([], params)[0].href, '/articles');
  assert.equal(pageUrl('projects', params), '/projects');
  const { html, noIndex } = pageHead(new URL('https://blog.example.test/articles?seriesId=7&page=2'));
  assert.equal(noIndex, true);
  assert.match(html, /rel="canonical" href="https:\/\/blog\.example\.test\/articles"/);
});
