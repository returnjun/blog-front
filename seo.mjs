import { readFile } from 'node:fs/promises';
import { renderArticleMarkdown } from './public/article-markdown.js';
import { articleMetadata, articlePath, escapeHtml as esc, pageHead, pageNumber, scriptJson, seoSiteName } from './public/seo-meta.js';
import { sections, pageUrl, articleSeries, seriesChoices, actionUrl, formatFor, inboxPath } from './public/catalog-elements.js';
import { homeToolsPath, toolDestination } from './public/pocket.js';
import { isFriendUrl } from './public/friend-links.js';
import { dayAtSite, weekDays, validDate, boardPath } from './public/decision-calendar.js';

// 站主和读者均使用匿名公开接口生成同一份 HTML，绝不转发登录凭据，也不提交浏览事件。
function publicReader(backend) {
  return async path => {
    const response = await fetch(new URL('/api/v1' + path, backend), {
      headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(9000)
    });
    const result = await response.json();
    if (!response.ok || result.code !== '0000') {
      throw Object.assign(new Error('公开内容读取失败'), { status: response.status });
    }
    return result.data;
  };
}

function send(req, res, status, type, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body), 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(req.method === 'HEAD' ? undefined : body);
}

function detailPath(section, item) {
  if (section === 'articles') return articlePath(item.slug);
  if (section === 'albums') return '/albums/' + item.id;
  if (section === 'tools') return toolDestination(item).path;
  return '/projects/' + encodeURIComponent(item.slug);
}

async function sitemap(origin, read) {
  const entries = new Map(['/', '/articles', '/projects', '/tools', '/albums', '/decisions']
    .map(key => [key, null]));
  const settings = await read('/settings');
  const pageSize = Number(settings.page_size) || 20;
  async function addPages(section, independent = false) {
    for (let page = 1; ; page++) {
      const data = await read('/' + section + '?size=100&page=' + page + (independent ? '&type=PAGE' : ''));
      if (page === 1 && !independent) {
        for (let i = 2; i <= Math.ceil(data.total / pageSize); i++) entries.set('/' + section + '?page=' + i, null);
      }
      for (const item of data.items) {
        const path = detailPath(section, item);
        if (!item.seo?.noIndex && path !== '/tools/future-letter') entries.set(path, item.updatedAt);
      }
      if (page * 100 >= data.total || !data.items.length) return;
    }
  }
  await Promise.all([addPages('articles'), addPages('articles', true), addPages('projects'), addPages('tools')]);
  for (const album of await read('/albums')) entries.set(detailPath('albums', album), album.updatedAt);
  const urls = [...entries].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([path, date]) =>
    '<url><loc>' + esc(origin + path) + '</loc>' + (date ? '<lastmod>' + esc(date) + '</lastmod>' : '') + '</url>');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + urls.join('\n') + '\n</urlset>\n';
}

function cover(item) {
  const media = item.coverMediaId || item.iconMediaId;
  if (!media) return '';
  const src = item.photoCount != null ? '/api/v1/albums/' + item.id + '/photos/' + media : '/media/' + media;
  return '<img class="cat-cover" loading="lazy" src="' + esc(src) + '" alt="' + esc(articleMetadata(item).coverAlt) + '">';
}

const paragraph = value => value ? '<p>' + esc(value) + '</p>' : '';
const link = (href, text) => '<a href="' + esc(href) + '">' + esc(text) + '</a>';
const panel = (title, body) => '<div class="wrap cat-page"><section class="cat-letter"><h1>' + esc(title) +
  '</h1>' + body + '</section></div>';

function seriesLink(item) {
  const series = articleSeries(item);
  return series ? '<div class="cat-meta">' + link(series.href, series.label) + '</div>' : '';
}

function seriesNav(series, params) {
  const choices = seriesChoices(series, params);
  if (!choices.length) return '';
  return '<nav class="cat-choices cat-series-choices" aria-label="文章专栏">' +
    choices.map(({ href, name, current, articleCount }) => '<a class="cat-choice" href="' + esc(href) + '"' +
      (current ? ' aria-current="true"' : '') + '>' + esc(name) +
      (articleCount == null ? '' : '<small>' + esc(articleCount) + ' 篇</small>') + '</a>').join('') + '</nav>';
}

function publishedDate(item, settings) {
  return item.publishedAt ? '<time datetime="' + esc(item.publishedAt) + '">' +
    esc(formatFor(settings).format(new Date(item.publishedAt))) + '</time>' : '';
}

function cards(section, items, settings) {
  return items.map(item => '<article><h2>' + link(detailPath(section, item), item.title || item.name)
    + '</h2>' + seriesLink(item) + (settings ? publishedDate(item, settings) : '')
    + paragraph(item.summary || item.description) + '</article>').join('\n');
}

function article(item, section, settings) {
  const title = item.title || item.name;
  const date = publishedDate(item, settings);
  const body = renderArticleMarkdown(item.bodyMarkdown || item.description || '', section === 'articles', title);
  const actions = [[actionUrl(item.repositoryUrl), '查看源码'], [actionUrl(item.demoUrl), '打开演示'],
    [actionUrl(item.entryUrl, true), '进入工具']].filter(([url]) => url).map(([url, label]) => link(url, label)).join(' ');
  return '<div class="wrap cat-page reading-page"><article class="cat-letter reading-letter">' +
    '<header class="cat-letter-head">' + link('/' + section, sections[section].title) +
    '<h1>' + esc(title) + '</h1>' + seriesLink(item) + date + paragraph(item.summary) + '</header>' + cover(item) +
    '<div class="cat-markdown">' + body + '</div>' + actions + '</article></div>';
}

function pager(page, last, href) {
  return '<nav class="cat-pager">' + (page > 1 ? link(href(page - 1), '上一页') : '') +
    (page < last ? link(href(page + 1), '下一页') : '') + '</nav>';
}

function missing() { throw Object.assign(new Error('页面不存在'), { status: 404 }); }

async function renderContent(url, settings, read, initial) {
  const path = url.pathname;
  const page = pageNumber(url);
  const size = Number(settings.page_size) || 20;
  const params = url.searchParams;
  const first = async key => {
    const result = await read(key);
    initial[key] = result;
    return result;
  };
  if (path === '/') {
    const [recent, friends, tools] = await Promise.all([first(inboxPath()),
      first('/friend-links').catch(() => []), first(homeToolsPath).catch(() => null)]);
    const links = friends.filter(friend => isFriendUrl(friend.url)).map(friend => link(friend.url, friend.name)).join(' · ');
    return { body: panel(seoSiteName(settings), paragraph(settings.site_description) +
      cards('articles', recent.items) + link('/articles', '全部文章') +
      (tools?.items.length ? '<h2>工具口袋</h2>' + cards('tools', tools.items, settings) : '') +
      (links ? '<h2>友情链接</h2>' + links : '')) };
  }
  if (path === '/reader' || path === '/tools/future-letter') return { body: '' };
  if (path === '/tools/focus') return { body: panel('番茄专注钟', '<p>设置专注时长、短休息和长休息，按自己的节奏开始计时。</p>') };
  if (path === '/decisions') {
    if (params.get('mine') === 'true' || params.has('as')) return { body: '' };
    const day = [params.get('date'), params.get('from')].find(validDate) || dayAtSite(Date.now(), settings.site_timezone);
    const query = new URLSearchParams({ from: weekDays(day)[0], page, pageSize: 12 });
    if (validDate(params.get('date'))) query.set('date', params.get('date'));
    // 决定页的交互身份只在浏览器读取，不能用匿名快照替代。
    const board = await read('/decisions?' + query);
    const lines = board.items.map(item => '<article><h2>' + esc(item.title) + '</h2>' + paragraph(item.detail) + '</article>');
    if (page > 1 && !lines.length) missing();
    return { body: panel('做个大决定', lines.join('') + pager(page, Math.ceil(board.total / 12),
      n => boardPath({ date: params.get('date'), from: params.get('from'), page: n }))) };
  }
  if (path === '/albums') return { body: panel('光影相册', cards('albums', await first('/albums'))) };
  if (path.startsWith('/albums/')) {
    const item = await first(path);
    const photos = item.photos.map((photo, i) => '<figure><img class="cat-cover" loading="lazy" src="/api/v1/albums/'
      + item.id + '/photos/' + photo.mediaId + '" alt="' + esc(photo.caption || item.title + ' · 第 ' + (i + 1) + ' 张') +
      '">' + (photo.caption ? '<figcaption>' + esc(photo.caption) + '</figcaption>' : '') + '</figure>');
    return { item, body: panel(item.title, paragraph(item.description) + photos.join('')) };
  }
  const section = path === '/about' ? 'articles' : path.startsWith('/catalog/tools/') ? 'tools' : path.split('/')[1];
  if (!Object.hasOwn(sections, section)) missing();
  if (path === '/' + section) {
    const args = new URL(pageUrl(section, params), url).searchParams;
    args.set('page', page);
    args.set('size', size);
    const [data, series] = await Promise.all([
      first(path + '?' + args),
      section === 'articles' ? first('/series').catch(() => null) : null
    ]);
    const last = Math.max(1, Math.ceil(data.total / size));
    if (page > last) missing();
    const nav = pager(page, last, n => pageUrl(section, params, { page: n }));
    return { body: panel(sections[section].title, (series ? seriesNav(series, params) : '') +
      cards(section, data.items, settings) + nav) };
  }
  const slug = path === '/about' ? 'about' : path.split('/').at(-1);
  if (slug.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) missing();
  try {
    const item = await first('/' + section + '/' + slug);
    return { item, body: article(item, section, settings) };
  } catch (error) {
    if (section !== 'articles' || error.status !== 404) throw error;
    const target = await read('/seo/redirects/' + slug);
    if (target.slug === slug) missing();
    return { redirect: articlePath(target.slug) };
  }
}

export async function servePublic(req, res, pathname, origin, backend) {
  const read = publicReader(backend);
  if (pathname === '/robots.txt') {
    return send(req, res, 200, 'text/plain', 'User-agent: *\nAllow: /\nDisallow: /api/v1/admin/\nSitemap: ' +
      origin + '/sitemap.xml\n');
  }
  if (pathname === '/sitemap.xml') {
    try {
      return send(req, res, 200, 'application/xml', await sitemap(origin, read));
    } catch {
      return send(req, res, 503, 'text/plain', '站点地图暂时不可用', { 'Retry-After': '60' });
    }
  }
  const url = new URL(req.url, origin);
  const path = pathname.replace(/\/+$/, '') || '/';
  const normalized = path === '/index.html' ? '/' : path === '/articles/about' ? '/about' : path;
  const redirect = target => send(req, res, 301, 'text/plain', '', { Location: target + url.search });
  if (url.pathname !== normalized && /^\/[a-z0-9/-]*$/.test(normalized)) return redirect(normalized);
  const template = await readFile(new URL('./public/index.html', import.meta.url), 'utf8');
  let settings, item, body, status = 200;
  const initial = {};
  try {
    settings = await read('/settings');
    initial['/settings'] = settings;
    const result = await renderContent(url, settings, read, initial);
    if (result.redirect) return redirect(result.redirect);
    ({ item, body } = result);
  } catch (error) {
    status = [400, 404].includes(error.status) ? 404 : 503;
    body = panel(status === 404 ? '页面不存在' : '暂时无法读取', link('/', '返回首页'));
  }
  const { noIndex, html } = pageHead(url, settings, item, status);
  const headers = noIndex ? { 'X-Robots-Tag': 'noindex' } : {};
  if (status === 503) headers['Retry-After'] = '60';
  const state = status === 200 ? '<script type="application/json" id="public-snapshot">' +
    scriptJson(initial) + '</script>' : '';
  const document = template.replace(/<meta name="description"[^>]*>\s*<title>[^<]*<\/title>/, () => html)
    .replace('<main id="main" tabindex="-1"></main>', () => '<main id="main" tabindex="-1">' + body + '</main>' + state);
  send(req, res, status, 'text/html', document, headers);
}
