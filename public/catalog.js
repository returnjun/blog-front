import { api } from './api.js';
import { applyPageHead, articlePath } from './seo-meta.js';
import { siteDateFormatter } from './dates.js';
import {
  sections, articleTypes, stages, node, icon, link, pageUrl, articleSeries, seriesChoices, crumb,
  itemTitle, media, itemMeta, tags, formatFor
} from './catalog-elements.js';
import { trackPublicPage } from './analytics.js';
import { mountReadingTools } from './article-reading-tools.js';

function stamp(mark) {
  const box = node('span', 'cat-stamp');
  box.setAttribute('aria-hidden', 'true');
  box.append(icon(mark));
  return box;
}

function banner(section) {
  const { title, mark } = sections[section];
  const header = node('header', 'cat-banner');
  const heading = node('div');
  heading.append(crumb(title), node('h1', '', title));
  header.append(heading, stamp(mark));
  return header;
}

function articleHeading(types, settings) {
  const header = node('header', 'article-index-head');
  const title = node('div', 'article-index-title');
  const count = node('span', 'cat-count');
  count.setAttribute('role', 'status');
  const heading = node('h1', '', sections.articles.title);
  if (settings?.site_description) heading.title = settings.site_description;
  const letter = node('span', 'article-index-mail');
  letter.append(icon('mail'));
  title.append(letter, heading, count);
  header.append(title, types);
  return header;
}

function articleDateFormat(settings) {
  const format = siteDateFormatter('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }, settings?.site_timezone);
  return { format: date => format.format(date).replaceAll('/', '.') };
}

async function mountSeries(form, params, signal, navigate) {
  const nav = node('nav', 'cat-choices cat-series-choices');
  nav.setAttribute('aria-label', '文章专栏');
  try {
    const series = await api('/series', { signal });
    if (signal.aborted) return;
    const choices = seriesChoices(series, params);
    if (!choices.length) return;
    for (const { name, href, articleCount, current } of choices) {
      const a = link(name, href, 'cat-choice');
      if (articleCount != null) a.append(node('small', '', articleCount + ' 篇'));
      if (current) a.setAttribute('aria-current', 'true');
      nav.append(a);
    }
    if (!choices.some(choice => choice.current)) nav.append(node('span', '', '所选专栏暂无公开文章'));
  } catch {
    if (signal.aborted) return;
    nav.append('暂时无法读取专栏', retryButton(navigate));
  }
  form.before(nav);
}

function filters(section, params, navigate, signal, settings) {
  const box = node('section', 'cat-filters');
  box.setAttribute('aria-label', '筛选' + sections[section].name);
  const article = section === 'articles';
  const typeKey = article ? 'type' : 'developmentStage';
  const choices = article ? articleTypes : stages;
  const choicesNav = node('nav', 'cat-choices');
  choicesNav.setAttribute('aria-label', article ? '文章类型' : '开发阶段');
  for (const [key, name] of [['', '全部'], ...Object.entries(choices)]) {
    const a = link(name, pageUrl(section, params, { [typeKey]: key }), 'cat-choice');
    if ((params.get(typeKey) || '') === key) a.setAttribute('aria-current', 'true');
    choicesNav.append(a);
  }
  const form = node('form', 'cat-query');
  form.method = 'get';
  form.action = '/' + section;
  form.setAttribute('aria-label', '查询' + sections[section].name);
  for (const field of article ? [typeKey, 'seriesId', 'publishedDate'] : [typeKey]) {
    if (!params.get(field)) continue;
    const hidden = node('input');
    hidden.type = 'hidden';
    hidden.name = field;
    hidden.value = params.get(field);
    form.append(hidden);
  }
  const search = node('label', 'cat-query-text');
  const input = node('input');
  input.type = 'search';
  input.name = article ? 'keyword' : 'tech';
  input.placeholder = article ? '关键词' : '输入完整技术栈名称';
  input.setAttribute('aria-label', article ? '搜索标题、摘要或正文' : input.placeholder);
  if (article) input.title = '搜索标题、摘要或正文';
  input.value = params.get(input.name) || '';
  search.append(icon('search'), input);
  form.append(search);
  if (article) {
    if (params.get('publishedDate')) {
      choicesNav.append(link('投递日 ' + params.get('publishedDate') + ' ×', pageUrl(section, params, { publishedDate: '' }), 'cat-choice pocket-date'));
    }
    const tag = node('input', 'cat-tag-query');
    tag.type = 'search';
    tag.name = 'tag';
    tag.placeholder = '精确标签';
    tag.setAttribute('aria-label', '按完整标签名称筛选');
    tag.value = params.get('tag') || '';
    form.append(tag);
  }
  const submit = node('button', 'cat-submit', '查找');
  submit.type = 'submit';
  form.append(submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const submitted = new URLSearchParams();
    for (const [field, value] of new FormData(form)) submitted.set(field, value.trim());
    navigate(pageUrl(section, submitted));
  });
  if (sections[section].fields.some(field => params.get(field))) {
    form.append(link('清除筛选', '/' + section, 'cat-reset'));
  }
  if (article) {
    const tools = node('div', 'article-index-tools');
    tools.append(form);
    box.append(articleHeading(choicesNav, settings), tools);
    mountSeries(form, params, signal, navigate);
  } else {
    box.append(choicesNav, form);
  }
  return box;
}

function retryButton(navigate) {
  const retry = node('button', 'cat-reset', '重新加载');
  retry.type = 'button';
  retry.addEventListener('click', () => navigate(location.href, false));
  return retry;
}

function itemCard(item, section, dateFormat) {
  const article = section === 'articles';
  const card = node('article', article ? 'cat-card article-row' : 'cat-card cat-tile');
  const path = (section === 'tools' ? '/catalog/tools/' : '/' + section + '/') + encodeURIComponent(item.slug);
  const thumbnail = media(item, 'cat-thumb');
  const copy = node('div', 'cat-card-copy');
  const meta = itemMeta(item, dateFormat, { shortSeries: article });
  if (meta.childElementCount) copy.append(meta);
  const h2 = node('h2');
  h2.append(link(itemTitle(item), path, 'cat-title-link'));
  copy.append(h2);
  if (item.summary) copy.append(node('p', 'cat-summary', item.summary));
  if (article) {
    card.append(copy);
    if (thumbnail) card.append(thumbnail);
    return card;
  }
  if (thumbnail) card.append(thumbnail);
  const itemTags = tags(item, section);
  if (itemTags.childElementCount) copy.append(itemTags);
  const arrow = node('span', 'cat-card-arrow');
  arrow.setAttribute('aria-hidden', 'true');
  arrow.append(icon('arrow'));
  card.append(copy, arrow);
  return card;
}

function statusPanel(heading, message, action, mark = 'mail') {
  const panel = node('div', 'cat-status');
  const messageBox = node('div');
  messageBox.append(node('h2', '', heading));
  if (message) messageBox.append(node('p', '', message));
  panel.append(stamp(mark), messageBox);
  if (action) panel.append(action);
  return panel;
}

function errorPanel(error, section, navigate) {
  if (error.status === 404) {
    return statusPanel('内容暂不可见', '这封来信尚未公开，或地址已经变更。', link('返回' + sections[section].title, '/' + section, 'cat-button'));
  }
  return statusPanel('暂时无法读取', error.message || '请稍后再试。', retryButton(navigate));
}

function pager(section, params, page, last) {
  const nav = node('nav', 'cat-pager');
  nav.setAttribute('aria-label', '分页');
  if (page > 1) nav.append(link('← 上一页', pageUrl(section, params, { page: page - 1 })));
  nav.append(node('span', '', '第 ' + page + ' 页，共 ' + last + ' 页'));
  if (page < last) nav.append(link('下一页 →', pageUrl(section, params, { page: page + 1 })));
  return nav;
}

async function list(view, section, url, settings, signal, navigate) {
  const params = url.searchParams;
  const args = new URL(pageUrl(section, params), url).searchParams;
  const requested = Number(params.get('page'));
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
  const size = settings?.page_size || 20;
  args.set('page', page);
  args.set('size', size);
  const loading = view.querySelector('.cat-loading');
  if (section !== 'tools') loading.before(filters(section, params, navigate, signal, settings));
  let result;
  try {
    result = await api('/' + section + '?' + args, { signal });
  } catch (error) {
    if (!signal?.aborted) {
      applyPageHead(settings, null, error.status === 400 ? 404 : 503);
      loading.replaceWith(errorPanel(error, section, navigate));
    }
    return;
  }
  if (signal?.aborted) return;
  loading.remove();
  const { items, total } = result;
  const article = section === 'articles';
  if (article) view.querySelector('.cat-count').textContent = '共 ' + total + ' 篇文章';
  const name = sections[section].name;
  const last = Math.max(1, Math.ceil(total / size));
  applyPageHead(settings, null, page > last ? 404 : 200);
  if (items.length) {
    if (!article) {
      view.append(node('p', 'cat-count', section === 'tools' ? '更多工具 · ' + total + ' 项' : '共 ' + total + ' 项' + name));
    }
    const entries = node('div', article ? 'article-list' : 'cat-grid');
    const dateFormat = article ? articleDateFormat(settings) : formatFor(settings);
    for (const item of items) entries.append(itemCard(item, section, dateFormat));
    view.append(entries);
  } else if (page > last) {
    view.append(statusPanel('这一页没有内容', '', link('返回第一页', pageUrl(section, params), 'cat-button')));
  } else if (sections[section].fields.some(field => params.get(field))) {
    view.append(statusPanel('没有找到匹配的' + name, '可以调整上方筛选条件，或查看全部' + name + '。', link('查看全部' + name, '/' + section, 'cat-button')));
  } else if (section !== 'tools') {
    view.append(statusPanel('暂无公开' + name, null, link('回到首页', '/', 'cat-button'), sections[section].mark));
  }
  if (last > 1 && page <= last) view.append(pager(section, params, page, last));
  if (page <= last) trackPublicPage(signal);
}

async function mountSeriesReading(article, item, signal) {
  const series = articleSeries(item);
  if (!series) return;
  // 多取一条，以便排除正在阅读的文章。推荐列表不阻塞正文和评论。
  const result = await api(series.href + '&page=1&size=4', { signal }).catch(() => null);
  if (!result || signal.aborted) return;
  const others = result.items.filter(row => row.seriesId === item.seriesId && row.id !== item.id).slice(0, 3);
  if (!others.length) return;
  const nav = node('nav', 'reading-series');
  nav.setAttribute('aria-label', '同专栏文章');
  const heading = node('div');
  const all = link('查看专栏', series.href);
  all.append(icon('arrow'));
  heading.append(node('strong', '', '同专栏文章'), all);
  const list = node('ul');
  for (const row of others) {
    const li = node('li');
    li.append(link(row.title, articlePath(row.slug)));
    list.append(li);
  }
  nav.append(heading, list);
  article.append(nav);
}

async function detail(root, view, section, slug, about, settings, signal, navigate) {
  const [item, { renderArticleLetter }] = await Promise.all([
    api('/' + section + '/' + encodeURIComponent(slug), { signal }),
    import('./article-presentation.js')
  ]);
  if (signal?.aborted) return;
  about = section === 'articles' && (about || item.slug === 'about');
  const articleStats = section === 'articles' && !about && item.articleType !== 'PAGE' ? node('span', 'cat-readership') : null;
  if (articleStats) {
    articleStats.hidden = true;
    articleStats.title = '按站点时区统计，同一浏览器每天阅读本文只计 1 次。本文在线为最近 90 秒的活跃访客。';
  }
  const article = renderArticleLetter(item, { section, about, settings, readership: articleStats });
  // 首次直达时，在交互正文准备好之前保留服务端返回的文章，避免先清空再显示。
  root.replaceChildren(view);
  if (article.classList.contains('reading-letter')) {
    view.classList.add('reading-page');
    const layout = node('div', 'reading-layout');
    layout.append(article);
    view.replaceChildren(layout);
    mountReadingTools(view, layout, article, signal);
    mountSeriesReading(article, item, signal);
  } else {
    view.replaceChildren(article);
  }
  trackPublicPage(signal, articleStats ? { slug: item.slug, articleStats } : undefined);
  applyPageHead(settings, item);
  try {
    await extras(view, section, about, item, signal, navigate);
  } catch {
    if (!signal.aborted) view.append(node('p', 'cat-status', about ? '暂时无法读取创作足迹。' : '评论暂时无法加载。'));
  }
}

async function extras(view, section, about, item, signal, navigate) {
  if (about) {
    view.dataset.section = 'about';
    const { mountPublicActivity, albumInvitation } = await import('./postcards.js');
    if (signal.aborted) return;
    const side = node('aside', 'author-side');
    const calendar = node('section', 'public-activity paper-panel');
    calendar.setAttribute('aria-label', '创作足迹');
    side.append(calendar, albumInvitation());
    view.append(side);
    mountPublicActivity(calendar, signal);
  } else if (section === 'articles') {
    const { renderDiscussion } = await import('./discussion.js');
    if (!signal.aborted) await renderDiscussion(view, item, signal, navigate);
  }
}

export async function renderCatalog(root, { url, settings, signal, navigate }) {
  const pathname = url.pathname.replace(/\/+$/, '');
  const about = pathname === '/about';
  const match = pathname.match(/^\/(articles|projects)(?:\/([^/]+))?$|^\/(tools)$|^\/catalog\/(tools)\/([^/]+)$/);
  const view = node('div', 'wrap cat-page');
  if (!match && !about) {
    root.replaceChildren(view);
    applyPageHead(settings, null, 404);
    view.append(statusPanel('找不到这个页面', '', link('返回首页', '/', 'cat-button')));
    return;
  }
  const section = about ? 'articles' : (match[1] || match[3] || match[4]);
  const slug = about ? 'about' : (match[2] || match[5]);
  const hasArticle = slug && root.querySelector('article.cat-letter');
  if (!hasArticle) root.replaceChildren(view);
  view.dataset.section = about ? 'about' : section;
  const label = about ? '关于我' : sections[section].title;
  const loading = node('p', 'cat-loading', '正在读取' + label + '…');
  loading.setAttribute('role', 'status');
  if (!slug && section === 'articles') view.classList.add('article-index');
  else if (!slug) view.append(banner(section));
  if (!slug && section === 'tools') view.append(document.querySelector('#pocket-template').content.cloneNode(true));
  view.append(loading);
  try {
    if (slug) await detail(root, view, section, decodeURIComponent(slug), about, settings, signal, navigate);
    else await list(view, section, url, settings, signal, navigate);
  } catch (error) {
    if (signal.aborted) return;
    if (hasArticle && !error.status) {
      root.append(node('p', 'cat-status', '文章已载入，互动功能暂时无法使用。'));
      return;
    }
    if (section === 'articles' && slug && error.status === 404) {
      const target = await api('/seo/redirects/' + encodeURIComponent(slug), { signal }).catch(() => null);
      if (signal.aborted) return;
      if (target?.slug && target.slug !== slug) {
        const next = articlePath(target.slug) + url.search + url.hash;
        history.replaceState(null, '', next);
        return navigate(next, false);
      }
    }
    applyPageHead(settings, null, [400, 404].includes(error.status) ? 404 : 503);
    view.replaceChildren(crumb(label), errorPanel(error, section, navigate));
    root.replaceChildren(view);
  }
}
