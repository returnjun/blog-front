import assert from 'node:assert/strict';
import test from 'node:test';
import { articleEditorUrl, articleListUrl, articleShelf, readArticleFilters } from '../public/studio-article-shelves.js';

const parse = path => new URL(path, 'http://127.0.0.1');

test('标题关键字和联合筛选在翻页及编辑返回之间完整保留', () => {
  const filters = { q: '北京的雪 %_ +', type: 'LIFE', visibility: 'PRIVATE' };
  const page = parse(articleListUrl('finished', 2, filters));
  assert.equal(page.pathname, '/admin/articles');
  const editor = parse(articleEditorUrl(25, 'finished', 2, readArticleFilters(page.searchParams)));
  assert.equal(editor.pathname, '/admin/articles/25');
  assert.equal(editor.searchParams.get('from'), 'finished');
  assert.deepEqual(readArticleFilters(editor.searchParams), filters);
  assert.equal(articleListUrl('finished', Number(editor.searchParams.get('page')), readArticleFilters(editor.searchParams)),
    page.pathname + page.search);
});

test('回收站和草稿箱各自保留筛选，清除链接只移除筛选和分页', () => {
  const filters = readArticleFilters(new URLSearchParams({ q: '  RAG  ', type: 'TECH', visibility: 'PRIVATE' }));
  assert.equal(filters.q, 'RAG');
  assert.equal(parse(articleListUrl('trash', 1, filters)).searchParams.get('inTrash'), 'true');
  assert.equal(parse(articleListUrl('drafts', 1, filters)).pathname, '/admin/drafts');
  assert.equal(articleListUrl('trash'), '/admin/articles?inTrash=true');
  assert.equal(articleListUrl('drafts'), '/admin/drafts');
  assert.equal(articleEditorUrl(25, 'finished', 1, filters).includes('from=finished'), true);
});

test('按状态返回所属列表，未知类型和可见性不进入列表筛选', () => {
  assert.equal(articleShelf({ status: 'PUBLISHED', visibility: 'PRIVATE' }), 'finished');
  assert.equal(articleShelf({ status: 'OFFLINE' }), 'finished');
  assert.equal(articleShelf({ status: 'DRAFT' }), 'drafts');
  assert.equal(articleShelf({ status: 'DRAFT', deletedAt: '2026-12-07' }), 'trash');
  assert.deepEqual(readArticleFilters(new URLSearchParams({type: 'invalid', visibility: 'invalid'})),
    { q: '', type: '', visibility: '' });
});
