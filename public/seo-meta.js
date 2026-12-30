// 搜索预览、首屏 HTML 与站内导航共用。仅使用当前已公开的字段，所有标签值在输出时转义。
const clean = value => String(value ?? '').replace(/\s+/gu, ' ').trim();

export function seoSiteName(settings) {
  const name = clean(settings?.site_name);
  return !name || name === '我的个人网站' ? '春日部邮局' : name;
}

function excerpt(text) {
  const plain = clean(String(text ?? '').slice(0, 8000)
    .replace(/^ {0,3}(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1\s*$|(?![\s\S]))/gm, ' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ').replace(/\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-+*]\s+)/gm, '').replace(/[*_~\x60|]/g, ''));
  const chars = [...plain];
  return chars.length > 150 ? chars.slice(0, 149).join('').trimEnd() + '…' : plain;
}

export function articleMetadata(item, siteName) {
  const original = clean(item.title || item.name);
  const seo = item.seo || {};
  return {
    title: clean(seo.title) || original || siteName,
    description: clean(seo.description) || excerpt(item.summary) || excerpt(item.description) ||
      excerpt(item.bodyMarkdown) || original || siteName,
    coverAlt: clean(seo.coverAlt) || (original ? original + (item.iconMediaId ? '图标' : '封面') : ''),
    noIndex: seo.noIndex === true
  };
}

const pages = {
  '/': ['首页', '春日部邮局，把技术、生活与沿途的风景装进信封。'],
  '/articles': ['文章手记', '浏览技术笔记、生活随笔和日记，按专栏、日期与标签查找文章。'],
  '/projects': ['作品展柜', '浏览作品、项目介绍、技术栈与演示。'],
  '/tools': ['工具口袋', '探索实用工具和专注计时器。'],
  '/tools/focus': ['番茄专注钟', '用专注与休息交替的计时器安排工作和学习。'],
  '/tools/future-letter': ['未来的一封信', '写给未来的自己。'],
  '/albums': ['光影相册', '把走过的路、遇见的人和舍不得忘的瞬间，收在这里。'],
  '/decisions': ['做个大决定', '记下拿定主意的那一天，也给别人的决定留句话。'],
  '/reader': ['读者账户', '读者账户管理']
};

export function articlePath(slug) {
  return slug === 'about' ? '/about' : '/articles/' + encodeURIComponent(slug);
}

export function pageNumber(url) {
  const page = Number(url.searchParams.get('page'));
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function scriptJson(data) {
  return JSON.stringify(data).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026');
}

export function pageHead(url, settings, item, status = 200) {
  const site = seoSiteName(settings);
  let path = url.pathname.replace(/\/+$/, '') || '/';
  if (path === '/index.html') path = '/';
  if (path === '/articles/about') path = '/about';
  if (item?.articleType) path = articlePath(item.slug);
  const list = ['/articles', '/projects', '/tools', '/decisions'].includes(path);
  const page = list ? pageNumber(url) : 1;
  const filtered = list && ['keyword','tag','publishedDate','type','seriesId','tech','developmentStage','date','from','mine','as']
    .some(key => url.searchParams.get(key));
  const privatePage = path === '/reader' || path === '/tools/future-letter';
  const article = item?.articleType && item.articleType !== 'PAGE';
  const custom = item && articleMetadata(item, site);
  const noIndex = status !== 200 || privatePage || filtered || custom?.noIndex === true;
  const [label, intro] = pages[path] || ['页面', ''];
  const title = status !== 200 ? (status === 404 ? '页面不存在' : '暂时无法读取') :
    custom?.title || label + (page > 1 ? ' · 第 ' + page + ' 页' : '');
  const fullTitle = title === site ? site : title + ' · ' + site;
  const description = status !== 200 ? title : custom?.description ||
    (path === '/' && clean(settings?.site_description)) || intro || title;
  const meta = (field, key, value) => '<meta data-site-meta ' + field + '="' + key + '" content="' + escapeHtml(value) + '">';
  const name = (key, value) => meta('name', key, value);
  const og = (key, value) => meta('property', key, value);
  const tags = ['<title data-site-meta>' + escapeHtml(fullTitle) + '</title>', name('description', description)];
  if (noIndex) tags.push(name('robots', 'noindex'));
  if (status === 200 && !privatePage) {
    const canonical = url.origin + path + (!filtered && page > 1 ? '?page=' + page : '');
    const media = item?.coverMediaId || item?.iconMediaId;
    const imagePath = !media ? '/assets/kasukabe.webp' : path.startsWith('/albums/') ?
      '/api/v1/albums/' + item.id + '/photos/' + media : '/media/' + media;
    const image = url.origin + imagePath;
    const alt = media ? custom.coverAlt : '春日部邮局的田野与红邮筒';
    tags.push('<link data-site-meta rel="canonical" href="' + escapeHtml(canonical) + '">',
      og('og:locale', 'zh_CN'), og('og:type', article ? 'article' : 'website'),
      og('og:site_name', site), og('og:title', title), og('og:description', description),
      og('og:url', canonical), og('og:image', image), og('og:image:alt', alt),
      name('twitter:card', 'summary_large_image'), name('twitter:title', title),
      name('twitter:description', description), name('twitter:image', image), name('twitter:image:alt', alt));
    if (article) {
      if (item.publishedAt) tags.push(og('article:published_time', item.publishedAt));
      if (item.updatedAt) tags.push(og('article:modified_time', item.updatedAt));
      const data = {
        '@context': 'https://schema.org', '@type': 'BlogPosting',
        mainEntityOfPage: canonical, url: canonical, headline: item.title, description,
        image: [image], datePublished: item.publishedAt || undefined, dateModified: item.updatedAt || undefined,
        author: { '@type': 'Organization', name: site, url: url.origin + '/' },
        inLanguage: 'zh-CN', keywords: item.tags?.length ? item.tags.join(', ') : undefined
      };
      tags.push('<script data-site-meta type="application/ld+json">' + scriptJson(data) + '</script>');
    }
  }
  return { noIndex, html: tags.join('\n  ') };
}

// 站内跳转不重载 HTML，整组替换以免上一页的规范网址、收录设置和文章数据遗留。
export function applyPageHead(settings, item, status) {
  const template = document.createElement('template');
  template.innerHTML = pageHead(new URL(location.href), settings, item, status).html;
  document.head.querySelectorAll('[data-site-meta], title, meta[name="description"]').forEach(el => el.remove());
  document.head.append(template.content);
}
