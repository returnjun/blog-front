import { api } from './api.js';
import {
  sections, articleTypes, stages, node, icon, link, pageUrl, crumb,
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

function banner(section, settings) {
  const { title, mark } = sections[section];
  const header = node('header', 'cat-banner');
  const heading = node('div');
  heading.append(crumb(title), node('h1', '', title));
  if (section === 'articles' && settings?.site_description) {
    heading.append(node('p', 'cat-site-description', settings.site_description));
  }
  header.append(heading, stamp(mark));
  return header;
}

function filters(section, params, categories, categoryError, navigate) {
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
  if (params.get(typeKey)) {
    const type = node('input');
    type.type = 'hidden';
    type.name = typeKey;
    type.value = params.get(typeKey);
    form.append(type);
  }
  const search = node('label', 'cat-query-text');
  const input = node('input');
  input.type = 'search';
  input.name = article ? 'keyword' : 'tech';
  input.placeholder = article ? '搜索标题、摘要或正文' : '输入完整技术栈名称';
  input.setAttribute('aria-label', input.placeholder);
  input.value = params.get(input.name) || '';
  search.append(icon('search'), input);
  form.append(search);
  if (article) {
    const select = node('select');
    select.name = 'categoryId';
    select.setAttribute('aria-label', '文章分类');
    select.append(new Option('所有分类', ''));
    for (const c of categories) select.append(new Option(c.name, String(c.id)));
    const current = params.get('categoryId');
    if (current && !Array.from(select.options).some(option => option.value === current)) {
      select.append(new Option('分类 ' + current, current));
    }
    select.value = current || '';
    form.append(select);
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
  box.append(choicesNav, form);
  if (categoryError) {
    const note = node('p', 'cat-warning', '分类列表暂时无法读取。');
    note.append(retryButton(navigate));
    box.append(note);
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
  const card = node('article', 'cat-card');
  const path = (section === 'tools' ? '/catalog/tools/' : '/' + section + '/') + encodeURIComponent(item.slug);
  const thumbnail = media(item, 'cat-thumb');
  if (thumbnail) card.append(thumbnail);
  const copy = node('div', 'cat-card-copy');
  const meta = itemMeta(item, dateFormat);
  if (meta.childElementCount) copy.append(meta);
  const h2 = node('h2');
  h2.append(link(itemTitle(item), path, 'cat-title-link'));
  copy.append(h2);
  if (item.summary) copy.append(node('p', 'cat-summary', item.summary));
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
  const [result, categories] = await Promise.allSettled([
    api('/' + section + '?' + args, { signal }),
    section === 'articles' ? api('/categories', { signal }) : Promise.resolve([])
  ]);
  if (signal?.aborted) return;
  view.replaceChildren(banner(section, settings));
  if (section !== 'tools') view.append(filters(section, params, categories.value || [], categories.status === 'rejected', navigate));
  if (result.status === 'rejected') {
    view.append(errorPanel(result.reason, section, navigate));
    return;
  }
  const { items, total } = result.value;
  const name = sections[section].name;
  const last = Math.max(1, Math.ceil(total / size));
  if (items.length) {
    const count = node('p', 'cat-count', '共 ' + total + ' ' + (section === 'articles' ? '篇' : '项') + name);
    const grid = node('div', 'cat-grid');
    const dateFormat = formatFor(settings);
    for (const item of items) grid.append(itemCard(item, section, dateFormat));
    view.append(count, grid);
  } else if (page > last) {
    view.append(statusPanel('这一页没有内容', '', link('返回第一页', pageUrl(section, params), 'cat-button')));
  } else if (sections[section].fields.some(field => params.get(field))) {
    view.append(statusPanel('没有找到匹配的' + name, '可以调整上方筛选条件，或查看全部' + name + '。', link('查看全部' + name, '/' + section, 'cat-button')));
  } else {
    view.append(statusPanel('暂无公开' + name, null, link('回到首页', '/', 'cat-button'), sections[section].mark));
  }
  if (last > 1 && page <= last) view.append(pager(section, params, page, last));
  trackPublicPage(signal);
}

async function detail(view, section, slug, about, settings, signal, navigate) {
  const [item, { renderArticleLetter }] = await Promise.all([
    api('/' + section + '/' + encodeURIComponent(slug), { signal }),
    import('./article-presentation.js')
  ]);
  if (signal?.aborted) return;
  about = section === 'articles' && (about || item.slug === 'about');
  const articleStats = section === 'articles' && !about && item.articleType !== 'PAGE' ? node('span', 'cat-readership') : null;
  if (articleStats) {
    articleStats.hidden = true;
    articleStats.title = '阅读量按浏览器在 30 分钟内去重；本文在线为最近 90 秒的活跃访客';
  }
  const article = renderArticleLetter(item, { section, about, settings, readership: articleStats });
  if (article.classList.contains('reading-letter')) {
    view.classList.add('reading-page');
    const layout = node('div', 'reading-layout');
    layout.append(article);
    view.replaceChildren(layout);
    mountReadingTools(view, layout, article, signal);
  } else {
    view.replaceChildren(article);
  }
  trackPublicPage(signal, articleStats ? { slug: item.slug, articleStats } : undefined);
  document.title = itemTitle(item) + (settings?.site_name ? ' · ' + settings.site_name : '');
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
  root.replaceChildren(view);
  if (!match && !about) {
    view.append(statusPanel('找不到这个页面', '', link('返回首页', '/', 'cat-button')));
    return;
  }
  const section = about ? 'articles' : (match[1] || match[3] || match[4]);
  const slug = about ? 'about' : (match[2] || match[5]);
  view.dataset.section = about ? 'about' : section;
  const label = about ? '关于我' : sections[section].title;
  document.title = label + (settings?.site_name ? ' · ' + settings.site_name : '');
  const loading = node('p', 'cat-loading', '正在读取' + label + '…');
  loading.setAttribute('role', 'status');
  if (!slug) view.append(banner(section, settings));
  view.append(loading);
  try {
    if (slug) await detail(view, section, decodeURIComponent(slug), about, settings, signal, navigate);
    else await list(view, section, url, settings, signal, navigate);
  } catch (error) {
    if (!signal?.aborted) view.replaceChildren(crumb(label), errorPanel(error, section, navigate));
  }
}
