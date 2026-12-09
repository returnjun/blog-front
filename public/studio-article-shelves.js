export const articleShelfTitles = { drafts: '草稿箱', finished: '已成稿文章', trash: '文章回收站' };
export const articleTypes = { TECH: '技术', LIFE: '生活', DIARY: '日记', PAGE: '独立页面' };
export const articleVisibility = { PRIVATE: '私密', PUBLIC: '公开' };

export function articleShelf(article) {
  if (article.deletedAt) return 'trash';
  if (article.status === 'DRAFT') return 'drafts';
  if (article.status === 'PUBLISHED' || article.status === 'OFFLINE') return 'finished';
  throw new Error('无法识别文章的发布状态，请重新读取。');
}

export function readArticleFilters(values) {
  const type = values.get('type');
  const visibility = values.get('visibility');
  return {
    q: (values.get('q') || '').trim(),
    type: Object.hasOwn(articleTypes, type) ? type : '',
    visibility: Object.hasOwn(articleVisibility, visibility) ? visibility : ''
  };
}

function appendFilters(params, filters) {
  for (const key of ['q', 'type', 'visibility']) if (filters[key]) params.set(key, filters[key]);
}

function addQuery(path, params) {
  return path + (params.size ? '?' + params : '');
}

export function articleListUrl(shelf, page = 1, filters = {}) {
  const params = new URLSearchParams();
  if (shelf === 'trash') params.set('inTrash', 'true');
  if (page > 1) params.set('page', String(page));
  appendFilters(params, filters);
  return addQuery(shelf === 'drafts' ? '/admin/drafts' : '/admin/articles', params);
}

export function articleEditorUrl(id, shelf, page, filters) {
  const params = new URLSearchParams();
  if (page > 1) params.set('page', String(page));
  appendFilters(params, filters);
  if (params.size) params.set('from', shelf);
  return addQuery('/admin/articles/' + id, params);
}

export function readArticleShelf(api, signal, shelf, page, size, filters = {}) {
  const params = new URLSearchParams({ shelf, page, size });
  appendFilters(params, filters);
  return api('/admin/articles?' + params, { signal });
}
