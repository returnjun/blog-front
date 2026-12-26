import { siteDateFormatter } from './dates.js';
import { articleMetadata } from './seo-meta.js';

export const sections = {
  articles: { name: '文章', title: '文章手记', fields: ['type', 'keyword', 'tag', 'publishedDate'], mark: 'book' },
  projects: { name: '作品', title: '作品展柜', fields: ['developmentStage', 'tech'], mark: 'case' },
  tools: { name: '工具', title: '工具口袋', fields: [], mark: 'grid' }
};
export const articleTypes = { TECH: '技术', LIFE: '生活', DIARY: '日记', PAGE: '独立页面' };
export const stages = { DEVELOPING: '开发中', COMPLETED: '已完成', MAINTAINING: '维护中', ARCHIVED: '已归档' };

// 首页和分类只取最近五篇，首屏快照与浏览器使用同一查询。
export function inboxPath(type = '') {
  const query = new URLSearchParams({ page: 1, size: 5 });
  if (type) query.set('type', type);
  return '/articles?' + query;
}

export function node(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value != null) element.textContent = value;
  return element;
}

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'cat-icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '/icons.svg#' + name);
  svg.append(use);
  return svg;
}

export function link(label, href, className) {
  const a = node('a', className, label);
  a.href = href;
  return a;
}

export function pageUrl(section, params, changes = {}) {
  const next = new URLSearchParams();
  for (const field of sections[section].fields) {
    const value = Object.hasOwn(changes, field) ? changes[field] : params.get(field);
    if (value) next.set(field, value);
  }
  if (changes.page > 1) next.set('page', changes.page);
  return '/' + section + (next.size ? '?' + next : '');
}

export function crumb(name, section) {
  const nav = node('nav', 'cat-crumb');
  nav.setAttribute('aria-label', '面包屑');
  nav.append(link('首页', '/'));
  if (section) nav.append(node('span', 'cat-sep', '/'), link(sections[section].title, '/' + section));
  const current = node('span', 'cat-current', name);
  current.setAttribute('aria-current', 'page');
  nav.append(node('span', 'cat-sep', '/'), current);
  return nav;
}

export function itemTitle(item) {
  return item.title || item.name;
}

export function actionUrl(raw, localAllowed = false) {
  if (typeof raw !== 'string' || raw.includes('\\') || /[\u0000-\u001f\u007f]/.test(raw)) return null;
  if (localAllowed && /^\/(?!\/)/.test(raw)) return raw;
  if (!/^https?:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function media(item, className) {
  const id = item.coverMediaId || item.iconMediaId;
  if (!/^\d+$/.test(String(id))) return null;
  const img = node('img', className);
  img.alt = articleMetadata(item).coverAlt;
  img.loading = 'lazy';
  img.src = '/media/' + id;
  img.addEventListener('error', () => img.remove(), { once: true });
  return img;
}

export function itemMeta(item, dateFormat) {
  const meta = node('div', 'cat-meta');
  const label = articleTypes[item.articleType] || stages[item.developmentStage];
  if (label) meta.append(node('span', 'cat-type', label));
  if (item.publishedAt) {
    const published = new Date(item.publishedAt);
    if (!Number.isNaN(published.valueOf())) {
      const time = node('time', '', dateFormat.format(published));
      time.dateTime = item.publishedAt;
      time.title = '首次发布';
      meta.append(time);
    }
  }
  return meta;
}

export function tags(item, section) {
  const row = node('div', 'cat-tags');
  const key = section === 'projects' ? 'tech' : 'tag';
  for (const value of (item.techStack || item.tags || [])) {
    row.append(link((key === 'tag' ? '# ' : '') + value, pageUrl(section, new URLSearchParams(), { [key]: value })));
  }
  return row;
}

export function formatFor(settings) {
  return siteDateFormatter('zh-CN', { dateStyle: 'medium' }, settings?.site_timezone);
}
