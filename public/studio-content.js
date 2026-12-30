import { approvePublicArticleMedia, uploadArticleBodyMedia, uploadArticleImage } from './studio-article-media.js';
import { ask, flash } from './studio-feedback.js';
import { bindLengthCounter, validateLength } from './studio-text.js';
import { bindPostalCalendar } from './postal-calendar.js';
import { commentSetting } from './studio-discussion.js';
import { createInlineMediaEditor } from './inline-media-editor.js';
import { articlePreviewButton } from './studio-article-preview.js';
import { articleSeoEditor } from './studio-article-seo.js';
import { askSeriesName, seriesChanges } from './studio-series.js';
import { renderArticleMarkdown } from './article-markdown.js';
import { articleShelf, articleShelfTitles, articleTypes as types, articleVisibility as visibility,
  articleListUrl, articleEditorUrl, readArticleFilters, readArticleShelf } from './studio-article-shelves.js';

const stages = { DEVELOPING: '开发中', COMPLETED: '已完成', MAINTAINING: '维护中', ARCHIVED: '已归档' };
const statuses = { DRAFT: '草稿', PUBLISHED: '已发布', OFFLINE: '已下线' };
const sections = {
  articles: { name: '文章', heading: '文章手记', mark: 'book', title: 'title', body: 'bodyMarkdown',
    metadata: ['articleType', 'seriesId', 'visibility', 'slug', 'tags', 'contentDate', 'publicationTime', 'coverMediaId', 'featuredRank'] },
  projects: { name: '作品', heading: '作品展柜', mark: 'case', title: 'name', body: 'bodyMarkdown',
    metadata: ['slug', 'developmentStage', 'publicationTime', 'techStack', 'repositoryUrl', 'demoUrl', 'coverMediaId', 'featuredRank', 'sortOrder'] },
  tools: { name: '工具', heading: '工具口袋', mark: 'grid', title: 'name', body: 'description',
    metadata: ['slug', 'visibility', 'publicationTime', 'entryUrl', 'iconMediaId', 'sortOrder'] }
};
const fields = {
  title: ['文章标题', 'text'], name: ['名称', 'text'], summary: ['摘要', 'multiline'],
  bodyMarkdown: ['Markdown 正文', 'markdown'], description: ['Markdown 说明', 'markdown'],
  articleType: ['文章类型', types, 'TECH'], developmentStage: ['开发阶段', stages, 'DEVELOPING'],
  seriesId: ['所属专栏', { '': '不加入专栏' }],
  slug: ['网址标识', 'text'], visibility: ['可见性', visibility, 'PRIVATE'],
  tags: ['标签', 'list'], techStack: ['技术栈', 'list'], contentDate: ['记录日期', 'date'],
  publicationTime: ['发布时间', 'datetime-local'],
  coverMediaId: ['封面媒体 ID', 'media'], iconMediaId: ['图标媒体 ID', 'media'],
  featuredRank: ['精选排名', 'number'], sortOrder: ['展示顺序', 'number', 0],
  repositoryUrl: ['源码地址', 'url'], demoUrl: ['演示地址', 'url'], entryUrl: ['工具入口', 'text']
};
const pageSize = 12;
const editorLimits = {
  articles: { title: 200, summary: 500 },
  projects: { name: 200, summary: 500 },
  tools: { name: 100 }
};

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function deliverySummary(entries) {
  const receipt = el('dl', null, 'sc-delivery');
  for (const [label, value] of entries) {
    const detail = el('dd');
    detail.append(value);
    receipt.append(el('dt', label), detail);
  }
  return receipt;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  svg.setAttribute('class', 'sc-icon');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '/icons.svg#' + name);
  svg.append(use);
  return svg;
}

function link(text, href, className = 'st-btn') {
  const anchor = el('a', text, className);
  anchor.href = href;
  return anchor;
}

function button(text, handler, className = 'st-btn') {
  const control = el('button', text, className);
  control.type = 'button';
  control.addEventListener('click', handler);
  return control;
}

function statusOf(record) {
  if (record.deletedAt) return '回收站';
  if (record.scheduleFailed) return '定时发布失败';
  if (record.scheduledAt) return '已定时';
  if (record.status === 'PUBLISHED' && record.visibility === 'PRIVATE') return '已私密定稿';
  return statuses[record.status] || '草稿';
}

function listUrl(section, trash, page = 1) {
  const query = new URLSearchParams();
  if (trash) query.set('inTrash', 'true');
  if (page > 1) query.set('page', String(page));
  return '/admin/' + section + (query.size ? '?' + query : '');
}

function publicUrl(section, record) {
  if (!record.id || record.deletedAt || record.status !== 'PUBLISHED' || record.visibility === 'PRIVATE') return null;
  if (section === 'articles' && record.slug === 'about') return '/about';
  return (section === 'tools' ? '/catalog/tools/' : '/' + section + '/') + encodeURIComponent(record.slug);
}

function showcaseAssistant(section, item) {
  const key = section === 'projects' ? 'projectId' : 'toolId';
  const action = !item ? '用 AI 管理' : item.deletedAt ? '用 AI 恢复' : '用 AI 修改';
  const a = link(action, '/admin/ai?' + key + '=' + (item?.id || 'new'));
  if (item) a.setAttribute('aria-label', action + (item.name || '未命名' + sections[section].name));
  return a;
}

function pageCount(total) {
  return Math.max(1, Math.ceil(total / pageSize));
}

function listPage(query) {
  const requested = Number(query.get('page'));
  return Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
}

function articleFilterForm(shelf, filters, go) {
  const form = el('form', null, 'sc-list-filters');
  form.setAttribute('role', 'search');
  form.setAttribute('aria-label', '筛选文章');

  function field(key, label, control) {
    const wrap = el('div', null, 'sc-field');
    const name = el('label', label);
    name.htmlFor = control.id = 'sc-filter-' + key;
    control.name = key;
    control.value = filters[key];
    wrap.append(name, control);
    return wrap;
  }
  function select(options, all) {
    const control = el('select');
    control.add(new Option(all, ''));
    for (const [value, text] of Object.entries(options)) control.add(new Option(text, value));
    return control;
  }

  const title = el('input');
  title.type = 'search';
  title.placeholder = '输入部分标题';
  const search = field('q', '文章标题', title);
  const validateTitle = () => validateLength(title, '标题关键词', editorLimits.articles.title);
  validateTitle();
  title.addEventListener('input', validateTitle);
  search.classList.add('sc-filter-title');
  const actions = el('div', null, 'sc-filter-actions');
  const submit = el('button', '筛选', 'st-btn st-primary');
  submit.type = 'submit';
  actions.append(submit, link('清除筛选', articleListUrl(shelf), 'st-btn'));
  form.append(search, field('type', '文章类型', select(types, '全部类型')),
    field('visibility', '可见性', select(visibility, '全部可见性')), actions);
  form.addEventListener('submit', event => {
    event.preventDefault();
    void go(articleListUrl(shelf, 1, readArticleFilters(new FormData(form))));
  });
  return form;
}

async function renderList(root, { section, articleShelf: shelf, query, api, signal, go }) {
  const spec = sections[section];
  const articles = section === 'articles';
  const trash = articles ? shelf === 'trash' : query.get('inTrash') === 'true';
  const page = listPage(query);
  const filters = articles ? readArticleFilters(query) : {};
  const filtered = Object.values(filters).some(Boolean);
  const listPageUrl = number => articles ? articleListUrl(shelf, number, filters) : listUrl(section, trash, number);
  let items, total;
  if (articles) {
    ({ items, total } = await readArticleShelf(api, signal, shelf, page, pageSize, filters));
  } else {
    const params = new URLSearchParams({ inTrash: trash, page, size: pageSize });
    ({ items, total } = await api('/admin/' + section + '?' + params, { signal }));
  }
  if (signal.aborted) return;

  const panel = el('section', null, 'sc-list st-panel');
  const bar = el('header', null, 'sc-heading');
  const heading = el('div', null, 'sc-heading-name');
  heading.append(icon(articles && shelf === 'drafts' ? 'pen' : spec.mark), el('h1', articles ? articleShelfTitles[shelf] : spec.heading));
  const create = link(articles && shelf === 'drafts' ? '新建草稿' : '新建' + spec.name, '/admin/' + section + '/new', 'st-btn st-primary');
  create.prepend(icon('pen'));
  const commands = el('div', null, 'st-actions');
  if (!articles) commands.append(showcaseAssistant(section));
  commands.append(create);
  bar.append(heading, commands);
  const tabs = el('nav', null, 'sc-list-tabs');
  tabs.setAttribute('aria-label', '内容状态');
  if (articles) {
    tabs.setAttribute('aria-label', '文章位置');
    const count = el('span', (filtered ? '找到 ' : '共 ') + total + ' 篇', 'sc-row-meta');
    count.setAttribute('role', 'status');
    tabs.append(count, trash
      ? link('返回已成稿文章', articleListUrl('finished', 1, filters), 'sc-list-tab')
      : link('文章回收站', articleListUrl('trash', 1, filters), 'sc-list-tab'));
  } else {
    for (const [recycled, label] of [[false, '全部内容'], [true, '回收站']]) {
      const tab = link(label, listUrl(section, recycled), 'sc-list-tab');
      if (trash === recycled) {
        tab.setAttribute('aria-current', 'page');
        tab.append(el('small', total));
      }
      tabs.append(tab);
    }
  }
  panel.append(bar);
  if (articles) panel.append(articleFilterForm(shelf, filters, go));
  panel.append(tabs);
  for (const item of items) {
    const row = el('article', null, 'sc-row');
    const words = el('div');
    const href = articles ? articleEditorUrl(item.id, shelf, page, filters)
      : '/admin/' + section + '/' + item.id + new URL(listPageUrl(page), location.origin).search;
    const title = el('h2');
    title.append(link(item[spec.title] || '未命名草稿', href, 'sc-title-link'));
    const meta = el('div', null, 'sc-row-meta');
    const state = item.scheduleFailed ? 'schedule-error' : item.scheduledAt ? 'scheduled' : item.status.toLowerCase();
    meta.append(el('span', statusOf(item), 'sc-status sc-' + state));
    if (item.scheduledAt) meta.append(el('span', scheduleLabel(item.scheduledAt), 'sc-schedule-date'));
    const description = [types[item.articleType] || stages[item.developmentStage], visibility[item.visibility], item.slug];
    meta.append(el('span', description.filter(Boolean).join(' · ')));
    if (item.seriesName) meta.append(el('span', '专栏 · ' + item.seriesName, 'sc-row-series'));
    if (!articles) {
      const instant = fieldValue(item, 'publicationTime');
      if (instant) {
        const time = el('time', (item.publishedAt ? '发布于 ' : '预设 ') + scheduleLabel(instant), 'sc-schedule-date');
        time.dateTime = instant;
        meta.append(time);
      }
      meta.append(el('span', '展示顺序 ' + item.sortOrder));
    }
    words.append(title, meta);
    const action = trash ? '查看' : articles && shelf === 'drafts' ? '继续写' : '编辑';
    const edit = link(action, href);
    edit.setAttribute('aria-label', action + (item[spec.title] || '未命名草稿'));
    const actions = el('div', null, 'sc-row-actions');
    if (!articles) actions.append(showcaseAssistant(section, item));
    if (articles && !trash) {
      const preview = articlePreviewButton({
        signal, fromList: true,
        readArticle: async signal => {
          const article = await api('/admin/articles/' + item.id, { signal });
          return { ...article, publishedAt: fieldValue(article, 'publicationTime') };
        },
        readSettings: signal => api('/settings', { signal })
      });
      preview.setAttribute('aria-label', '浏览' + (item.title || '未命名草稿'));
      actions.append(preview);
    }
    actions.append(edit);
    row.append(words, actions);
    panel.append(row);
  }
  const last = pageCount(total);
  if (!items.length) {
    const empty = el('div', null, 'sc-empty');
    const articleEmpty = { drafts: '草稿箱是空的', finished: '还没有已成稿的文章', trash: '文章回收站是空的' };
    const message = filtered ? '没有符合条件的文章' : articles ? articleEmpty[shelf] : trash ? '回收站是空的' : '还没有' + spec.name;
    empty.append(icon('mail'), el('h2', page > last ? '这一页没有内容' : message));
    if (page > last) empty.append(link('回到第一页', listPageUrl(1)));
    panel.append(empty);
  }
  if (last > 1 && page <= last) {
    const pager = el('nav', null, 'sc-pager');
    pager.setAttribute('aria-label', '分页');
    if (page > 1) pager.append(link('上一页', listPageUrl(page - 1)));
    pager.append(el('span', '第 ' + page + ' / ' + last + ' 页'));
    if (page < last) pager.append(link('下一页', listPageUrl(page + 1)));
    panel.append(pager);
  }
  root.replaceChildren(panel);
}

// datetime-local 没有时区。写作台明确使用北京时间，不能让浏览器所在地改变日历日。
function beijingInput(instant) {
  if (!instant) return '';
  return new Date(Date.parse(instant) + 8 * 3600000).toISOString().slice(0, 19).replace(/:00$/, '');
}

function fieldValue(record, key) {
  return key === 'publicationTime' ? record.scheduledAt ?? record.publishedAt ?? record.draftPublishedAt ?? null : record[key];
}

function scheduleLabel(instant) {
  return beijingInput(instant).replace('T', ' ') + '（北京时间）';
}

function publicationField(wrapper, label, input, section) {
  const article = section === 'articles';
  const row = el('div', null, 'sc-time-head');
  const hint = el('small', '', 'sc-time-help');
  const now = button('设为现在', () => {
    input.value = beijingInput(new Date().toISOString());
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, 'sc-time-now');
  input.step = '1';
  input.min = '1000-01-01T08:00';
  input.max = '9999-12-31T23:59:59';
  hint.id = 'sc-publication-help';
  input.setAttribute('aria-describedby', hint.id);
  row.append(label, el('span', '北京时间', 'sc-time-zone'), now);
  wrapper.prepend(row);
  wrapper.append(hint);
  return (record, planning, visibility) => {
    input.required = record.status !== 'DRAFT' || !!record.scheduledAt;
    now.hidden = !!record.scheduledAt;
    now.disabled = !!record.deletedAt;
    const future = Date.parse(input.value + '+08:00') > Date.now();
    const error = input.validity.badInput ? '请填写完整的日期和时间。'
      : input.validity.rangeOverflow || input.validity.rangeUnderflow ? '发布时间超出可保存范围。'
      : !article && future ? '发布时间不能晚于现在。'
      : planning && !future ? '预约时间已过，请选择新的时间。'
      : input.validity.valueMissing ? '已发表的' + sections[section].name + '需要保留发布时间。' : '';
    input.setCustomValidity(error);
    input.setAttribute('aria-invalid', String(!!error));
    if (!article) {
      hint.textContent = error || (input.required ? '可补录过去的时间，不影响展示顺序。' : '可预设过去的时间，留空则使用首次发布时的时间。');
      return error;
    }
    const target = visibility === 'PRIVATE' ? '私密定稿，仅自己可见' : '自动公开';
    const confirm = record.scheduledAt ? '更新定时' : '定时发布';
    hint.textContent = error || (planning ? '点击「' + confirm + '」保存安排，到时' + target + '。'
      : input.required ? '修改后会更新文章排序，选未来时间可定时发布。' : '留空时使用点击发布的时间，选未来时间可定时发布。');
    return error;
  };
}

function seriesField(wrapper, control, record, { api, signal, isSessionLocked }, create) {
  const options = new Map();
  wrapper.classList.add('sc-series-field');
  const header = el('div', null, 'st-count-label sc-series-head');
  const caption = el('div', null, 'st-actions');
  caption.append(wrapper.querySelector('label'), el('small', '选填', 'st-status'));
  const actions = el('div', null, 'st-actions');
  const add = button('新建专栏', create);
  add.setAttribute('aria-haspopup', 'dialog');
  const manage = link('', '/admin/series');
  manage.target = '_blank';
  manage.rel = 'noopener';
  manage.title = '在新标签页管理专栏';
  manage.setAttribute('aria-label', manage.title);
  manage.append(icon('settings'), el('span', '管理'));
  actions.append(add, manage);
  header.append(caption, actions);
  const retry = el('div', null, 'st-count-label sc-series-retry');
  retry.append(el('small', '暂时无法读取专栏', 'st-error'), button('重试', load));
  retry.hidden = true;
  const hint = el('small', null, 'sc-series-hint');
  hint.setAttribute('role', 'status');
  wrapper.prepend(header);
  wrapper.append(retry, hint);

  function include(id, name) {
    if (!id) return;
    let option = options.get(id);
    if (!option) {
      option = new Option(name || '专栏 #' + id, id);
      options.set(id, option);
      control.add(option);
    } else if (name && option.textContent !== name) {
      option.textContent = name;
    }
  }
  // 先用文章自身的归属回填，列表迟到或失败都不能让保存操作清空原专栏。
  include(record.seriesId, record.seriesName);
  fillControl(control, record.seriesId);
  function syncLink() {
    manage.href = '/admin/series' + (control.value ? '?id=' + control.value : '');
  }
  control.addEventListener('input', () => {
    hint.textContent = '';
    syncLink();
  });
  // 在另一标签页改名或删除后只同步选项，保留本地未保存的正文和版本。
  function refreshOptions() {
    if (!wrapper.hidden && !actions.hidden && !isSessionLocked?.()) void load();
  }
  const notifyChange = seriesChanges(signal, refreshOptions);
  window.addEventListener('focus', refreshOptions, { signal });
  let generation = 0;
  async function load() {
    const current = ++generation;
    const previous = new Set(options.keys());
    retry.hidden = true;
    control.setAttribute('aria-busy', 'true');
    try {
      const list = await api('/admin/series', { signal });
      if (signal.aborted || current !== generation) return;
      for (const { id, name } of list) {
        include(id, name);
        previous.delete(id);
      }
      // 只移除发起读取前已有的选项，避免误删请求期间刚创建的专栏。
      if (previous.has(Number(control.value))) {
        control.value = '';
        hint.textContent = '所选专栏已删除，已切换为「不加入专栏」。';
        syncLink();
      }
      for (const id of previous) {
        options.get(id).remove();
        options.delete(id);
      }
    } catch {
      if (!signal.aborted && current === generation) retry.hidden = false;
    } finally {
      if (current === generation) control.removeAttribute('aria-busy');
    }
  }
  return {
    include, load, notifyChange,
    name: id => options.get(id)?.textContent ?? null,
    refresh(page, deleted) {
      const wasHidden = wrapper.hidden || actions.hidden;
      wrapper.hidden = page;
      actions.hidden = !!deleted;
      syncLink();
      if (!page && !deleted && (!generation || wasHidden)) void load();
    }
  };
}

function createField(key, record, section) {
  const [caption, type, initial] = fields[key];
  const labelText = key === 'name' ? sections[section].name + '名称' : caption;
  const wrapper = el('div', null, 'sc-field');
  const label = el('label', labelText);
  let control;
  if (typeof type === 'object') {
    control = el('select');
    for (const [value, title] of Object.entries(type)) control.add(new Option(title, value));
  } else if (['markdown', 'multiline', 'list'].includes(type)) {
    control = el('textarea');
    control.rows = type === 'markdown' ? 15 : 2;
    if (type === 'list') control.placeholder = '每行一个';
  } else {
    control = el('input');
    control.type = type === 'media' ? 'number' : type;
    if (control.type === 'number') {
      control.min = type === 'media' ? '1' : '0';
      control.step = '1';
      if (type !== 'media') control.max = '2147483647';
    }
  }
  if (['name', 'title'].includes(key)) {
    control.placeholder = '写下' + labelText;
    control.classList.add('sc-title-field');
  }
  if (key === 'slug') {
    control.required = !!record.id || section !== 'articles';
    control.pattern = '[a-z0-9]+(?:-[a-z0-9]+)*';
    control.maxLength = 160;
    control.placeholder = section === 'articles' && !record.id ? '留空可自动生成' : '例如 spring-letter';
    control.title = '使用小写英文字母、数字，用单个短横线分隔词段';
  }
  if (key === 'contentDate') {
    control.min = '1000-01-01';
    control.max = '9999-12-31';
  }
  if (key === 'summary') control.placeholder = section === 'projects' ? '用几句话介绍这件作品' : '用几句话概括这篇文章';
  if (key === 'entryUrl') control.placeholder = '站内路径或 https://…';
  control.name = key;
  fillControl(control, fieldValue(record, key) ?? initial);
  control.id = 'sc-' + key;
  if (type === 'date' || type === 'datetime-local') {
    bindPostalCalendar(control, {
      title: labelText, zone: '北京时间',
      clock: () => {
        const now = beijingInput(new Date().toISOString());
        return section === 'articles' ? { now } : { now, max: now.slice(0, 10) };
      }
    });
  }
  label.htmlFor = control.id;
  wrapper.append(label, control);
  return { wrapper, control };
}

function displayValue(key, value, series) {
  if (key === 'publicationTime') return value ? scheduleLabel(value) : '发布时自动填写';
  if (key === 'seriesId') return series.name(value) || '不加入专栏';
  const type = fields[key][1];
  if (typeof type === 'object') return type[value] || value || '（空）';
  if (Array.isArray(value)) return value.join('\n') || '（空）';
  return value == null || value === '' ? '（空）' : String(value);
}

function readValue(key, control, record) {
  const type = fields[key][1];
  const raw = control.value;
  if (key === 'publicationTime') {
    const original = fieldValue(record, key);
    // 只改其他字段时保留后端保存的微秒精度。
    if (raw === beijingInput(original)) return original;
    if (!raw || !control.validity.valid) return null;
    return new Date(raw + '+08:00').toISOString();
  }
  if (key === 'seriesId' || ['number', 'media'].includes(type)) return raw === '' ? null : Number(raw);
  if (type === 'list') {
    const original = record[key] || [];
    return raw === original.join('\n') ? original : raw.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  }
  if (type === 'markdown') {
    // textarea 会统一换行符；仅改标题或封面时，保留老文章原封不动的 Markdown。
    const original = record[key] ?? '';
    if (raw === original.replace(/\r\n?/g, '\n')) return original;
    return original.includes('\r\n') && !original.replace(/\r\n/g, '').includes('\n')
      ? raw.replace(/\n/g, '\r\n') : raw;
  }
  return raw.trim() || null;
}

function fillControl(control, value) {
  if (control.name === 'publicationTime') value = beijingInput(value);
  const text = Array.isArray(value) ? value.join('\n') : String(value ?? '');
  const target = control instanceof HTMLTextAreaElement ? text.replace(/\r\n?/g, '\n') : text;
  if (control.value !== target) control.value = target;
}

function pickerRow(media, imagesOnly, select) {
  const row = el('div', null, 'sc-media-row');
  const ready = media.status === 'READY';
  const image = media.mime?.startsWith('image/');
  const thumb = el('span', null, 'sc-media-thumb');
  const type = media.mime?.split('/')[0];
  thumb.append(icon({ image: 'image', audio: 'music', video: 'play' }[type] || 'link'));
  if (ready && ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(media.mime)) {
    const preview = el('img');
    preview.alt = '';
    preview.loading = 'lazy';
    preview.addEventListener('error', () => preview.remove(), { once: true });
    preview.src = '/media/' + media.id;
    thumb.append(preview);
  }
  const info = el('div');
  const access = el('span', visibility[media.visibility], 'sc-media-access');
  if (media.visibility === 'PRIVATE') access.prepend(icon('lock'));
  const meta = el('small');
  meta.append(access, '#' + media.id + ' · ' + (media.mime || '文件'));
  info.append(el('strong', media.name), meta);
  let reason = '';
  if (!ready) reason = { UPLOADING: '上传中', DELETING: '删除中' }[media.status] || '暂不可用';
  else if (imagesOnly && !image) reason = '仅限图片';
  const pick = button(reason || '选择', () => select(media));
  pick.setAttribute('aria-label', (reason || '选择') + ' ' + media.name);
  pick.disabled = !!reason;
  row.append(thumb, info, pick);
  return row;
}

function showMediaPicker(root, { api, signal }, mode, onPick) {
  const dialog = el('dialog', null, 'sc-dialog st-panel');
  const head = el('div', null, 'sc-heading');
  const title = el('h2', mode === 'body' ? '插入媒体' : '选择图片');
  title.prepend(icon('image'));
  title.id = 'sc-picker-title';
  dialog.setAttribute('aria-labelledby', title.id);
  const close = button(null, () => dialog.close(), 'dialog-close');
  close.setAttribute('aria-label', '关闭');
  close.append(icon('close'));
  head.append(title, close);
  const filter = el('label', null, 'sc-picker-filter');
  const search = el('input');
  search.type = 'search';
  search.placeholder = '按文件名或 ID 筛选本页';
  search.setAttribute('aria-label', search.placeholder);
  filter.append(icon('search'), search);
  const content = el('div', null, 'sc-picker-content');
  const count = el('small', '', 'sc-picker-count');
  count.setAttribute('role', 'status');
  const pager = el('div', null, 'sc-pager');
  const footer = el('div', null, 'sc-picker-footer');
  footer.append(count, pager);
  dialog.append(head, filter, content, footer);
  root.append(dialog);
  const loading = new AbortController();
  const dispose = () => {
    loading.abort();
    dialog.remove();
    signal.removeEventListener('abort', dispose);
  };
  signal.addEventListener('abort', dispose, { once: true });
  dialog.addEventListener('close', dispose, { once: true });
  dialog.showModal();
  dialog.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
        !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    if (event.target !== search && !content.contains(event.target)) return;
    const picks = [...content.querySelectorAll('.sc-media-row:not([hidden]) button:enabled')];
    if (!picks.length) return;
    event.preventDefault();
    const index = picks.indexOf(event.target);
    if (event.key === 'ArrowDown') picks[Math.min(index + 1, picks.length - 1)].focus();
    else if (index < 0) picks.at(-1).focus();
    else (picks[index - 1] || search).focus();
  });
  function select(media) {
    onPick(media);
    dialog.close();
  }
  async function load(page) {
    filter.hidden = footer.hidden = true;
    search.value = '';
    content.replaceChildren(el('p', '正在读取媒体…', 'sc-empty'));
    close.focus({ preventScroll: true });
    try {
      const { items, total } = await api('/admin/media?page=' + page + '&size=' + pageSize, { signal: loading.signal });
      if (loading.signal.aborted) return;
      const last = pageCount(total);
      if (!items.length && page > last) return load(last);
      const empty = el('div', null, 'sc-empty');
      empty.append(icon('image'), el('strong', items.length ? '本页没有匹配的文件' : '媒体库里还没有文件。'));
      if (!items.length) {
        empty.append(el('small', '上传到媒体库后，文件会出现在这里。'));
        content.replaceChildren(empty);
        return;
      }
      empty.append(button('清除筛选', () => {
        search.value = '';
        applyFilter();
        search.focus();
      }));
      const rows = items.map(media => pickerRow(media, mode !== 'body', select));
      content.replaceChildren(...rows, empty);
      function applyFilter() {
        const query = search.value.trim().toLowerCase();
        let matches = 0;
        rows.forEach((row, i) => {
          const media = items[i];
          row.hidden = !media.name.toLowerCase().includes(query) && !('#' + media.id).includes(query);
          if (!row.hidden) matches++;
        });
        count.textContent = query ? '本页匹配 ' + matches + ' 项' : '共 ' + total + ' 个文件';
        empty.hidden = matches > 0;
        content.scrollTop = 0;
      }
      search.oninput = applyFilter;
      filter.hidden = footer.hidden = false;
      applyFilter();
      pager.replaceChildren();
      if (last > 1) {
        if (page > 1) pager.append(button('上一页', () => load(page - 1)));
        pager.append(el('span', page + ' / ' + last));
        if (page < last) pager.append(button('下一页', () => load(page + 1)));
      }
    } catch (error) {
      if (loading.signal.aborted) return;
      const problem = el('div', null, 'sc-empty');
      problem.append(el('span', error.message, 'st-error'), button('重试', () => load(page)));
      content.replaceChildren(problem);
    }
  }
  load(1);
}

// 封面选文件和拖文件共用同一个入口；正文编辑器只接收自己区域内的拖放。
function addCoverDrop(wrapper, control, onFile) {
  const chooser = el('input');
  chooser.type = 'file';
  chooser.accept = 'image/jpeg,image/png,image/gif,image/webp,.jpg,.jpeg,.png,.gif,.webp';
  chooser.hidden = true;
  const zone = button(null, () => chooser.click(), 'sc-cover-drop');
  zone.id = 'sc-cover-drop';
  zone.setAttribute('aria-label', '上传封面');
  const label = wrapper.querySelector('label');
  label.textContent = '文章封面';
  label.htmlFor = zone.id;
  control.setAttribute('aria-label', '封面媒体 ID');
  control.placeholder = '封面媒体 ID';
  const image = el('img', null, 'sc-cover-preview');
  image.alt = '文章封面预览';
  image.draggable = false;
  const hint = el('span');
  const guide = el('small', 'JPG、PNG、GIF、WebP · 最大 25 MB');
  const upload = icon('upload');
  const feedback = el('p', '', 'sc-cover-feedback');
  feedback.setAttribute('role', 'status');
  zone.append(upload, image, hint, guide);
  wrapper.append(chooser, zone, feedback);
  let previewUrl = '';
  function refresh() {
    const saved = /^[1-9]\d*$/.test(control.value) ? '/media/' + control.value : '';
    const src = previewUrl || saved;
    if (src && image.getAttribute('src') !== src) image.src = src;
    if (!src) image.removeAttribute('src');
    const unavailable = src && image.complete && !image.naturalWidth;
    image.hidden = !src || unavailable;
    upload.toggleAttribute('hidden', !image.hidden);
    guide.hidden = !!src;
    if (unavailable) hint.textContent = '无法预览图片，点击更换封面';
    else hint.textContent = previewUrl ? '正在上传封面…' : saved ? '拖入新图或点击更换封面' : '拖入封面图片，或点击选择';
  }
  image.addEventListener('error', refresh);
  image.addEventListener('load', refresh);
  function receive(files) {
    if (!files?.length || zone.matches(':disabled')) return;
    if (files.length !== 1) {
      feedback.textContent = '封面一次只能选一张图片，请重新拖入。';
      return;
    }
    feedback.textContent = '';
    onFile(files[0]);
  }
  chooser.addEventListener('change', () => {
    receive(chooser.files);
    chooser.value = '';
  });
  wrapper.addEventListener('dragover', event => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    const enabled = !zone.matches(':disabled');
    event.dataTransfer.dropEffect = enabled ? 'copy' : 'none';
    zone.classList.toggle('sc-cover-dragging', enabled);
  });
  wrapper.addEventListener('dragleave', event => {
    if (!wrapper.contains(event.relatedTarget)) zone.classList.remove('sc-cover-dragging');
  });
  wrapper.addEventListener('drop', event => {
    zone.classList.remove('sc-cover-dragging');
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    event.stopPropagation();
    receive(event.dataTransfer.files);
  });
  control.addEventListener('input', () => { feedback.textContent = ''; refresh(); });
  refresh();
  return {
    zone, refresh, feedback,
    preview(file) {
      // 先解码本地文件再显示；保存的媒体 ID 只由上传成功的响应更新。
      const url = URL.createObjectURL(file);
      const probe = new Image();
      probe.onload = () => { previewUrl = url; refresh(); };
      probe.src = url;
      return () => {
        probe.onload = null;
        previewUrl = '';
        refresh();
        URL.revokeObjectURL(url);
      };
    }
  };
}

function addMarkdownPreview(wrapper, control, insertMedia, surface) {
  const tabs = el('div', null, 'sc-edit-tabs');
  const preview = el('div', null, 'sc-preview');
  let mode = 'write';
  function renderPreview() {
    if (!control.value.trim()) { preview.textContent = '写下正文后即可预览。'; return; }
    preview.innerHTML = renderArticleMarkdown(control.value, !!surface);
    for (const anchor of preview.querySelectorAll('a[href]')) {
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
    }
  }
  function switchTo(next, focus = true) {
    mode = next;
    write.setAttribute('aria-pressed', String(mode === 'write'));
    view.setAttribute('aria-pressed', String(mode === 'preview'));
    if (source) source.setAttribute('aria-pressed', String(mode === 'source'));
    control.hidden = surface ? mode !== 'source' : mode !== 'write';
    preview.hidden = mode !== 'preview';
    insert.hidden = mode !== 'write';
    if (surface) {
      surface.element.hidden = mode !== 'write';
      upload.hidden = mode !== 'write';
    }
    if (mode === 'preview') renderPreview();
    else if (mode === 'write' && surface) {
      surface.sync();
      if (focus) surface.focus();
    } else if (focus) control.focus();
  }
  const write = button('写作', () => switchTo('write'), 'sc-edit-tab');
  const view = button(surface ? '正文预览' : '预览', () => switchTo('preview'), 'sc-edit-tab');
  const source = surface ? button('Markdown 源码', () => switchTo('source'), 'sc-edit-tab') : null;
  const insert = button('插入媒体', insertMedia, 'sc-media-button');
  insert.setAttribute('aria-haspopup', 'dialog');
  tabs.append(write);
  if (source) tabs.append(source);
  tabs.append(view);
  let upload;
  if (surface) {
    const chooser = el('input');
    chooser.type = 'file';
    chooser.multiple = true;
    chooser.accept = 'image/png,image/jpeg,image/gif,image/webp,video/mp4,.jpg,.jpeg,.png,.gif,.webp,.mp4';
    chooser.hidden = true;
    chooser.addEventListener('change', () => {
      const files = Array.from(chooser.files);
      chooser.value = '';
      if (files.length) surface.insertFiles(files);
    });
    upload = button('上传图片或视频', () => chooser.click(), 'sc-media-button');
    tabs.append(upload, chooser);
    wrapper.insertBefore(surface.element, control);
    const label = wrapper.querySelector('label');
    label.textContent = '文章正文';
    label.addEventListener('click', event => {
      if (mode === 'write') { event.preventDefault(); surface.focus(); }
    });
  }
  tabs.append(insert);
  wrapper.insertBefore(tabs, surface?.element || control);
  wrapper.append(preview);
  switchTo('write', false);
  return {
    sync() {
      if (mode === 'preview') renderPreview();
      if (surface && mode === 'write') surface.sync();
    },
    setUploading(active, readOnly) {
      // 正在上传的占位直接留在写作区，允许在图片后继续输入。
      if (source) source.disabled = active;
      view.disabled = active;
      insert.disabled = active || readOnly;
    }
  };
}

async function renderEditor(root, ctx) {
  const { section, id, query, signal, api, replace, onLeave, onDirty } = ctx;
  const spec = sections[section];
  const path = '/admin/' + section;
  let editorAddress = location.pathname + location.search;
  let record = id === 'new' ? { status: 'DRAFT' } : await api(path + '/' + id, { signal });
  if (signal.aborted) return;
  const about = section === 'articles' && (id === 'about' || record?.slug === 'about');
  if (about && !record) record = { title: '关于我', status: 'DRAFT', articleType: 'PAGE', visibility: 'PUBLIC', slug: 'about' };

  const form = el('form', null, 'sc-editor');
  let coverField;
  const header = el('header', null, 'sc-editor-head');
  if (section !== 'articles') header.classList.add('st-panel');
  const name = el('h1');
  const savedState = el('p', '', 'sc-saved-state');
  const plan = el('div', null, 'sc-plan');
  plan.hidden = true;
  plan.setAttribute('role', 'status');
  savedState.setAttribute('role', 'status');
  let returnPage = listPage(query);
  let previousShelf = query.get('from') || (query.get('inTrash') === 'true' ? 'trash' : null);
  const returnFilters = readArticleFilters(query);
  const back = link('← 返回' + spec.heading, listUrl(section, !!record.deletedAt || query.get('inTrash') === 'true', returnPage), 'sc-back');
  function syncArticleLocation() {
    if (id === 'about') {
      back.href = '/admin/';
      back.textContent = '← 返回工作台';
      return;
    }
    const shelf = articleShelf(record);
    if (previousShelf && previousShelf !== shelf) returnPage = 1;
    previousShelf = shelf;
    back.href = articleListUrl(shelf, returnPage, returnFilters);
    back.textContent = '← 返回' + articleShelfTitles[shelf];
    ctx.setArticleShelf(shelf);
    const address = articleEditorUrl(record.id || 'new', shelf, returnPage, returnFilters);
    // Back/Forward changes the URL before the old editor finishes its leave-time save.
    if (address !== editorAddress && location.pathname + location.search === editorAddress) {
      replace(address);
      editorAddress = address;
    }
  }
  if (section === 'articles') syncArticleLocation();
  const headerWords = el('div');
  headerWords.append(back, name);
  header.append(headerWords, savedState);
  const grid = el('div', null, 'sc-editor-grid');
  const page = el('fieldset', null, 'sc-writing st-panel');
  page.setAttribute('aria-label', '撰写' + spec.name);
  const settings = el('fieldset', null, 'sc-properties st-panel');
  settings.setAttribute('aria-label', '投递设置');
  const propertiesHeading = el('h2', about ? '页面设置' : '投递设置');
  propertiesHeading.prepend(icon('stamp'));
  settings.append(propertiesHeading);
  if (about) {
    const hint = el('p', '公开发布后，访客可从导航栏的「关于」读到这封信。此页不开放评论。', 'sc-about-hint');
    settings.append(hint);
  }
  const keys = [spec.title, ...(section === 'tools' ? [] : ['summary']), spec.body, ...spec.metadata];
  const controls = {};
  const counters = [];
  let bodyEditor, surface, refreshTime, series, bodyUploading = false;
  for (const key of keys) {
    const { wrapper, control } = createField(key, record, section);
    if (about && ['articleType', 'slug', 'tags', 'contentDate', 'featuredRank'].includes(key))
      wrapper.hidden = true;
    if (about && key === 'title') wrapper.querySelector('label').textContent = '页面标题';
    const limit = editorLimits[section][key];
    if (limit) {
      const caption = wrapper.querySelector('label');
      caption.classList.add('st-count-label');
      counters.push(bindLengthCounter(control, caption, limit));
    }
    controls[key] = control;
    const isMetadata = spec.metadata.includes(key);
    (isMetadata ? settings : page).append(wrapper);
    if (key === 'publicationTime') refreshTime = publicationField(wrapper, wrapper.querySelector('label'), control, section);
    if (key === 'visibility' && section === 'tools') wrapper.append(el('small',
      '私密或下线会隐藏首页和目录入口，工具本身的访问权限保持不变。', 'sc-time-help'));
    if (key === 'sortOrder') wrapper.append(el('small', section === 'tools'
      ? '数字越小越靠前，首页展示前两个公开工具。' : '数字越小越靠前，同序时先展示较晚创建的作品。', 'sc-time-help'));
    if (key === 'seriesId') series = seriesField(wrapper, control, record, ctx, createSeries);
    if (fields[key][1] === 'media') {
      const group = el('div', null, 'sc-media-field');
      const choose = media => {
        control.value = media.id;
        control.dispatchEvent(new Event('input', { bubbles: true }));
      };
      group.append(control);
      if (section === 'articles' && key === 'coverMediaId') {
        group.classList.add('sc-cover-field');
        coverField = addCoverDrop(wrapper, control, file => uploadCover(file, choose));
      }
      const browse = button('从媒体库选择', () => showMediaPicker(root, ctx, key, choose), 'sc-media-button');
      browse.prepend(icon('image'));
      browse.setAttribute('aria-haspopup', 'dialog');
      group.append(browse);
      wrapper.append(group);
    }
    if (key === spec.body) {
      if (section === 'articles') {
        surface = createInlineMediaEditor(control, {
          signal,
          uploadFile: file => uploadArticleBodyMedia(api, signal, file),
          onError: message => note(message, true),
          onBusyChange(active) {
            bodyUploading = active;
            if (signal.aborted) return;
            refreshActions();
            schedule();
          }
        });
        bodyEditor = addMarkdownPreview(wrapper, control,
          () => showMediaPicker(root, ctx, 'body', surface.captureInsert()), surface);
        continue;
      }
      // 作品和工具仍使用 Markdown 文本编辑，在打开媒体库前记住选区。
      function insertAtSelection() {
        const start = control.selectionStart, end = control.selectionEnd;
        return media => {
          const label = media.name.replace(/[\\\[\]]/g, '\\$&').replace(/[\r\n]+/g, ' ');
          const mark = (media.mime?.startsWith('image/') ? '!' : '') + '[' + label + '](/media/' + media.id + ')';
          control.setRangeText(mark, start, end, 'end');
          control.dispatchEvent(new Event('input', { bubbles: true }));
          return control;
        };
      }
      bodyEditor = addMarkdownPreview(wrapper, control,
        () => showMediaPicker(root, ctx, 'body', insertAtSelection()));
    }
  }
  const report = el('p', '', 'sc-report');
  const discussionSetting = section === 'articles' && !about ? commentSetting(settings, ctx) : null;
  report.setAttribute('role', 'status');
  const conflict = el('div', null, 'sc-conflict');
  conflict.hidden = true;
  const actions = el('div', null, 'sc-actions');
  const footer = el('section', null, 'sc-savebar st-panel');
  footer.append(report, conflict, actions);
  grid.append(page, settings);
  const seo = section === 'articles' ? articleSeoEditor({
    api, signal, record: () => record,
    article: () => ({
      title: controls.title.value, summary: controls.summary.value, slug: controls.slug.value.trim(),
      bodyMarkdown: controls.bodyMarkdown.value, coverMediaId: controls.coverMediaId.value
    }),
    onChange: () => { statusLine(); note(''); },
    onSave: () => perform('seo')
  }) : null;
  form.append(header, plan);
  if (seo) form.append(seo.panel);
  form.append(grid, footer);
  root.replaceChildren(form);
  let revision = 0, savedRevision = 0, pending, timer, locked = false, blocked = false, generatedSlug;
  let activeAction, dueTimer;
  // 时间经过时不把作者原本的预约操作悄悄变成即时发布。
  let futureSelected = false;
  function planning() { return !!record.scheduledAt || futureSelected; }
  function readTimeIntent() {
    futureSelected = section === 'articles' && Date.parse(controls.publicationTime.value + '+08:00') > Date.now();
  }
  let reading = false;
  const fullPreview = section === 'articles' ? articlePreviewButton({
    signal,
    readArticle: () => {
      const error = validateTime();
      if (error) throw new Error(error);
      const data = payload();
      return { ...record, ...data, seriesName: series.name(data.seriesId), publishedAt: data.publicationTime };
    },
    readSettings: previewSignal => api('/settings', { signal: previewSignal }),
    onOpenChange(open) {
      reading = open;
      if (open) clearTimeout(timer);
      else schedule();
    }
  }) : null;

  async function createSeries() {
    const name = await askSeriesName(signal);
    if (!name || locked || blocked || record.deletedAt) return;
    locked = true;
    clearTimeout(timer);
    refreshActions();
    try {
      if (pending && !await pending) return;
      if (signal.aborted) return;
      const item = await api('/admin/series', { method: 'POST', body: { name }, signal });
      if (signal.aborted) return;
      series.include(item.id, item.name);
      series.notifyChange();
      controls.seriesId.value = item.id;
      controls.seriesId.dispatchEvent(new Event('input', { bubbles: true }));
      flash('已创建并选中专栏', { detail: item.name, signal });
    } catch (error) {
      if (signal.aborted) return;
      // 另一页可能刚创建了同名专栏，刷新选项即可继续写作。
      if (error.status === 409) void series.load();
      warn(error.message);
    } finally {
      locked = false;
      if (!signal.aborted) {
        refreshActions();
        schedule();
      }
    }
  }
  async function uploadCover(file, apply) {
    if (!file || locked || blocked || bodyUploading || record.deletedAt) return;
    let endPreview;
    locked = true;
    clearTimeout(timer);
    refreshActions();
    try {
      if (pending && !await pending) return;
      if (signal.aborted) return;
      note('正在上传「' + file.name + '」…');
      const media = await uploadArticleImage(api, signal, file, () => { endPreview = coverField.preview(file); });
      if (signal.aborted) return;
      apply(media);
      note('已选用「' + media.name + '」作为封面。');
    } catch (error) {
      if (!signal.aborted) {
        coverField.feedback.textContent = error.message;
        note(error.message, true);
      }
    } finally {
      endPreview?.();
      locked = false;
      if (!signal.aborted) {
        refreshActions();
        schedule();
      }
    }
  }
  function payload() {
    const data = Object.fromEntries(keys.map(key => [key, readValue(key, controls[key], record)]));
    // 暂时切到独立页面时隐藏选项，只有实际保存为页面才会解除归属。
    if (data.articleType === 'PAGE') data.seriesId = null;
    return data;
  }
  function note(message, error = false) {
    report.textContent = message;
    delete report.dataset.tone;
    report.classList.toggle('sc-error', error);
  }
  function saved(message, automatic = false) {
    const now = new Date();
    const time = now.toLocaleTimeString('zh-CN', { hour12: false });
    note(message);
    report.dataset.tone = 'saved';
    const stamp = el('time', time, 'sc-saved-time');
    stamp.dateTime = now.toISOString();
    report.append(stamp);
    if (!automatic) flash(message.replace(/。$/, ''), { detail: '版本 ' + record.version + ' · ' + time, signal });
  }
  function warn(message) {
    note(message, true);
    flash(message, { tone: 'error', signal });
  }
  function dirty() { return revision !== savedRevision; }
  function anyChanges() { return dirty() || !!seo?.dirty(); }
  function validateTime() {
    return refreshTime(record, planning(), controls.visibility?.value);
  }
  function editorLengthError() {
    const errors = Object.entries(editorLimits[section]).map(([key, limit]) =>
      validateLength(controls[key], key === 'name' ? spec.name + '名称' : fields[key][0], limit));
    return errors.find(Boolean) || '';
  }
  function statusLine() {
    const state = [statusOf(record)];
    if (record.id) state.push('版本 ' + record.version);
    state.push(bodyUploading ? '媒体上传中…' : pending || locked ? '正在提交…' : anyChanges() ? '有未保存修改' : record.id ? '已保存' : '尚未保存');
    savedState.textContent = state.join(' · ');
  }
  function renderPlan() {
    clearTimeout(dueTimer);
    plan.hidden = !record.scheduledAt;
    if (plan.hidden) return;
    plan.classList.toggle('sc-plan-error', record.scheduleFailed);
    const title = record.scheduleFailed ? '定时发布未完成' : '已安排' + (record.visibility === 'PRIVATE' ? '私密定稿' : '公开发布');
    const help = record.scheduleFailed ? '请检查文章与配图权限，再选择新的时间。'
      : '关闭页面后仍会按时处理。修改内容或时间后，请点「更新定时」。';
    plan.replaceChildren(icon('stamp'), el('strong', title), el('time', scheduleLabel(record.scheduledAt)), el('small', help));
    if (record.scheduleFailed || locked || blocked) return;
    // 这里只刷新到期后的后台状态，真正的发布由服务器执行。
    const delay = Date.parse(record.scheduledAt) - Date.now();
    dueTimer = setTimeout(checkDue, Math.max(2000, Math.min(86400000, delay + 1200)));
  }
  async function checkDue() {
    const current = record;
    if (signal.aborted || !current.scheduledAt || locked || blocked) return;
    if (Date.parse(current.scheduledAt) > Date.now()) { renderPlan(); return; }
    try {
      const latest = await api(path + '/' + current.id, { signal });
      if (signal.aborted || current !== record || locked || blocked) return;
      if (latest.version !== current.version) {
        if (dirty()) {
          note('服务器上的文章状态已变化，本页修改仍保留。提交时将核对版本。', true);
          return;
        }
        accept(latest, null, revision);
        if (latest.scheduleFailed) warn('定时发布未完成，请检查文章与配图权限。');
        else if (latest.status === 'PUBLISHED') saved(latest.visibility === 'PRIVATE' ? '已按时私密定稿。' : '文章已按时发布。');
        return;
      }
    } catch {
      if (signal.aborted || current !== record) return;
    }
    dueTimer = setTimeout(checkDue, 5000);
  }
  function refreshActions() {
    // 保存、合并冲突和还原版本都会通过代码填回字段，不触发 input。
    for (const refresh of counters) refresh();
    editorLengthError();
    validateTime();
    discussionSetting?.show(record.id, !!record.deletedAt, record.status);
    series?.refresh(controls.articleType.value === 'PAGE', record.deletedAt);
    name.textContent = about ? '关于我' : (record.id ? '编辑' : '新建') + spec.name;
    coverField?.refresh();
    surface?.setReadOnly(!!record.deletedAt || locked || blocked);
    controls.slug.required = !!record.id || section !== 'articles';
    for (const field of Object.values(controls)) {
      if (field.matches('select')) field.disabled = !!record.deletedAt;
      else field.readOnly = !!record.deletedAt;
    }
    for (const picker of form.querySelectorAll('.sc-media-button')) picker.disabled = !!record.deletedAt;
    bodyEditor.setUploading(bodyUploading, !!record.deletedAt);
    if (coverField) coverField.zone.disabled = !!record.deletedAt || bodyUploading || locked || blocked;
    renderPlan();
    const actionsForState = record.deletedAt ? [['restore', '恢复']] : planning() ? [
      ['schedule', record.scheduledAt ? '更新定时' : '定时发布'],
      ...(record.scheduledAt ? [['cancel-schedule', '取消定时']] : []),
      ...(record.id ? [['trash', '移入回收站']] : [])
    ] : [
      ['save', record.id ? '保存修改' : '保存草稿'],
      record.status === 'PUBLISHED' ? ['offline', '下线'] : ['publish', record.status === 'OFFLINE' ? '重新发布' : '发布'],
      ...(record.id ? [['trash', '移入回收站']] : [])
    ];
    const focused = actions.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    actions.replaceChildren();
    if (fullPreview) {
      fullPreview.disabled = bodyUploading || locked;
      actions.append(fullPreview);
    }
    for (const [action, caption] of actionsForState) {
      const primary = action === 'save' || action === 'restore' || action === 'schedule';
      const control = button(caption, event => {
        if (event.detail < 2) perform(action);
      }, primary ? 'st-btn st-primary' : 'st-btn');
      control.dataset.action = action;
      if (activeAction === action) {
        control.setAttribute('aria-busy', 'true');
        control.textContent = { save: '保存中…', schedule: '预约中…', 'cancel-schedule': '取消中…',
          publish: '发布中…', offline: '下线中…', trash: '正在移入…', restore: '恢复中…' }[action];
      }
      if (action === 'trash') control.classList.add('sc-danger');
      control.disabled = locked || blocked || bodyUploading;
      actions.append(control);
      if (action === focused && !control.disabled) control.focus({ preventScroll: true });
    }
    if (section !== 'articles' && record.id) {
      const assistant = showcaseAssistant(section, record);
      assistant.title = '在新标签页管理已保存的内容';
      assistant.target = '_blank';
      assistant.rel = 'noopener';
      actions.append(assistant);
    }
    const href = publicUrl(section, record);
    if (href) {
      const read = link('查看公开页 ↗', href, 'sc-visit');
      read.target = '_blank'; read.rel = 'noopener noreferrer';
      actions.append(read);
    }
    page.disabled = settings.disabled = locked || blocked;
    seo?.refresh(locked || blocked || bodyUploading);
    statusLine();
  }
  function refreshAddress() {
    const params = query.toString();
    replace(path + '/' + record.id + (params ? '?' + params : ''));
  }
  function accept(updated, snapshot, generation) {
    const wasNew = !record.id;
    series?.include(updated.seriesId, updated.seriesName);
    for (const key of keys) {
      if (key === 'seriesId' && snapshot && controls.articleType.value !== snapshot.articleType) continue;
      if (!snapshot || controls[key].value === snapshot[key]) fillControl(controls[key], fieldValue(updated, key));
    }
    record = updated;
    readTimeIntent();
    savedRevision = generation;
    if (section === 'articles') syncArticleLocation();
    else if (wasNew) refreshAddress();
    bodyEditor.sync();
    refreshActions();
  }
  function normalized(value) { return JSON.stringify(value ?? null); }

  // Compare against the last acknowledged record so unrelated edits made elsewhere survive a merge.
  async function inspectConflict() {
    try {
      const latest = await api(path + '/' + record.id, { signal });
      if (signal.aborted) return;
      if (latest.version === record.version && !!latest.deletedAt === !!record.deletedAt && latest.status === record.status) {
        blocked = false;
        conflict.hidden = true;
        refreshActions();
        return;
      }
      const heading = el('h2', '核对服务器版本 ' + latest.version);
      series?.include(latest.seriesId, latest.seriesName);
      const compare = el('div', null, 'sc-differences');
      const choices = {};
      const reads = payload();
      for (const key of keys) {
        const mine = reads[key], remote = fieldValue(latest, key), base = fieldValue(record, key);
        if (normalized(mine) === normalized(remote)) continue;
        const row = el('div', null, 'sc-choice-row');
        const pick = el('select');
        pick.setAttribute('aria-label', '选择' + fields[key][0] + '的版本');
        pick.add(new Option('保留本地', 'local')); pick.add(new Option('采用服务器', 'remote'));
        pick.value = normalized(mine) === normalized(base) ? 'remote' : 'local';
        choices[key] = pick;
        row.append(el('strong', fields[key][0]), pick);
        const detail = el('details');
        detail.append(el('summary', '对比内容'), el('small', '本地'), el('pre', displayValue(key, mine, series)),
          el('small', '服务器'), el('pre', displayValue(key, remote, series)));
        row.append(detail);
        compare.append(row);
      }
      const adopt = button(latest.deletedAt ? '载入已回收的版本' : '应用选择，继续编辑', async () => {
        if (latest.deletedAt && anyChanges() && !await ask({
          title: '载入回收站中的版本？', message: '这' + (section === 'articles' ? '篇文章' : '项内容') + '已被回收。载入后，本页未保存的修改会丢失。',
          confirmLabel: '舍弃并载入', cancelLabel: '保留修改', tone: 'danger', signal
        })) return;
        const local = payload();
        const chosen = key => !latest.deletedAt && choices[key]?.value === 'local' ? local[key] : fieldValue(latest, key);
        if (section === 'articles' && chosen('articleType') === 'PAGE' && chosen('seriesId')) {
          warn('独立页面不能加入专栏，请重新选择文章类型或所属专栏的版本。');
          return;
        }
        let retained = false;
        for (const key of keys) {
          const value = chosen(key);
          fillControl(controls[key], value);
          retained ||= normalized(value) !== normalized(fieldValue(latest, key));
        }
        record = latest; readTimeIntent(); revision++; savedRevision = retained ? revision - 1 : revision;
        if (section === 'articles') syncArticleLocation();
        blocked = false; conflict.hidden = true;
        bodyEditor.sync(); refreshActions();
        note(retained ? '合并内容已保留，请保存修改。' : '已读取服务器版本。');
      });
      conflict.replaceChildren(heading, compare, adopt);
    } catch (error) {
      if (signal.aborted) return;
      conflict.replaceChildren(el('p', error.message), button('重新核对服务器版本', inspectConflict));
    }
  }
  async function failed(error) {
    if (signal.aborted) return;
    warn(error.message);
    if (controls.seriesId?.value && error.status === 404) void series.load();
    if (record.id && error.status === 409) {
      blocked = true; conflict.hidden = false;
      conflict.textContent = '正在核对服务器版本…';
      refreshActions();
      await inspectConflict();
      if (blocked && !signal.aborted) conflict.scrollIntoView({ block: 'nearest' });
    }
  }
  function ensureSlug(data) {
    if (record.id || section !== 'articles' || data.slug) return;
    // 重试新建请求时仍使用原来的地址，防止重复建稿。
    generatedSlug ??= 'draft-' + Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, '0')).join('');
    data.slug = generatedSlug;
  }
  function save(automatic, publicMedia = []) {
    if (pending) return pending;
    if (signal.aborted || ctx.isSessionLocked?.() || blocked || bodyUploading || record.deletedAt) return Promise.resolve(false);
    if (record.id && !dirty()) return Promise.resolve(true);
    const lengthError = editorLengthError() || validateTime();
    if (lengthError) {
      note(lengthError, true);
      return Promise.resolve(false);
    }
    if (!(automatic ? form.checkValidity() : form.reportValidity())) {
      note('请检查投递设置中的字段格式。', true);
      return Promise.resolve(false);
    }
    const snapshot = Object.fromEntries(keys.map(key => [key, controls[key].value]));
    const generation = revision;
    const data = payload();
    if (data.publicationTime === fieldValue(record, 'publicationTime')) delete data.publicationTime;
    else if (data.publicationTime === null) data.publicationTime = '';
    const method = record.id ? 'PUT' : 'POST';
    const endpoint = record.id ? path + '/' + record.id + (automatic ? '/autosave' : '') : path;
    if (record.id) data.version = record.version;
    if (publicMedia.length) data.publicMedia = publicMedia;
    ensureSlug(data);
    pending = (async () => {
      try {
        const updated = await api(endpoint, { method, body: data, signal });
        if (signal.aborted) return false;
        accept(updated, snapshot, generation);
        if (automatic && !dirty()) saved(seo?.dirty() ? '正文已自动保存，SEO 待手动保存。' : '草稿已自动保存。', true);
        return true;
      } catch (error) {
        await failed(error);
        return false;
      } finally {
        pending = null;
        if (!signal.aborted) statusLine();
      }
    })();
    statusLine();
    return pending;
  }
  function draft() { return section === 'articles' && record.id && record.status === 'DRAFT' && !record.deletedAt && !planning(); }
  function schedule() {
    clearTimeout(timer);
    if (!draft() || blocked || locked || bodyUploading || reading || !dirty()) return;
    timer = setTimeout(async () => {
      if (pending) await pending;
      if (!signal.aborted && !locked && !blocked && !bodyUploading && !reading && dirty() && draft()) await save(true);
    }, 1100);
  }
  async function saveSeo() {
    if (!seo?.dirty() || await seo.save()) return true;
    if (!signal.aborted) warn('SEO 尚未保存，请核对搜索展示设置。');
    return false;
  }
  async function perform(action) {
    if (signal.aborted) return;
    if (planning() && action === 'save') {
      flash('请点击「' + (record.scheduledAt ? '更新定时' : '定时发布') + '」确认发布安排', { tone: 'info', signal });
      return;
    }
    if (locked || blocked || bodyUploading) {
      const reason = blocked ? '请先核对冲突版本' : bodyUploading ? '媒体上传中，请稍后保存' : '正在提交，请稍候';
      flash(reason, { tone: 'info', signal });
      return;
    }
    clearTimeout(timer);
    if (action === 'trash' || action === 'offline') {
      const trash = action === 'trash';
      const label = record[spec.title] || '未命名' + spec.name;
      const message = trash ? '移入回收站后可以恢复。' : '下线后访客将无法访问，之后可以重新发布。';
      if (!await ask({
        title: trash ? '移入回收站？' : '下线' + spec.name + '？', tone: 'danger', signal,
        content: deliverySummary([[spec.name, label], ['当前状态', statusOf(record)]]),
        message: message + (record.scheduledAt ? '定时发布也会取消。' : '') + (anyChanges() ? '本页未保存的修改会丢失。' : ''),
        confirmLabel: trash ? '移入回收站' : '确认下线', cancelLabel: '取消'
      })) { if (!signal.aborted) schedule(); return; }
    }
    // Keep inputs enabled for native validation, then freeze the editor for the complete save-and-publish operation.
    validateTime();
    if (['save', 'publish', 'schedule'].includes(action) && !form.reportValidity()) {
      const invalid = form.querySelector(':invalid:not(fieldset)');
      const label = fields[invalid?.name]?.[0];
      const hint = invalid?.validity.patternMismatch ? invalid.title : invalid?.validationMessage;
      warn(editorLengthError() || (label ? '请检查「' + label + '」，' + hint : '请检查标出的内容。'));
      return;
    }
    if (seo?.dirty() && ['save', 'publish', 'schedule', 'seo'].includes(action) && !seo.validate()) return;
    const wasNew = !record.id;
    const needsSave = wasNew || anyChanges();
    const focused = document.activeElement;
    locked = true;
    activeAction = action;
    note('');
    refreshActions();
    try {
      if (pending && !await pending) return;
      if (signal.aborted) return;
      if (action === 'seo') {
        if (await saveSeo()) {
          note(dirty() ? 'SEO 已保存，正文修改仍待保存。' : 'SEO 已保存。');
          flash('SEO 已保存', { signal });
        }
        return;
      }
      if (action === 'schedule') {
        const data = payload();
        ensureSlug(data);
        if (record.id) data.version = record.version;
        if (record.status === 'PUBLISHED' && !await ask({
          title: '将已发表的文章改为定时发布？', signal,
          icon: 'calendar',
          message: '确认后文章会立即下线，到时按下方设置发布。取消定时后文章仍会保持下线。',
          content: deliverySummary([['文章', data.title], ['发布时间', el('time', scheduleLabel(data.publicationTime))],
            ['可见性', visibility[data.visibility]]]),
          confirmLabel: '下线并定时发布', cancelLabel: '继续编辑'
        })) return;
        const ids = await allowPublicMedia('schedule');
        if (!ids || signal.aborted) return;
        // 新文章有自定义 SEO 时先落草稿，确保不收录设置生效后才能进入定时发布队列。
        if (seo?.dirty() && !record.id) {
          const draftData = { ...data };
          delete draftData.publicationTime;
          const created = await api(path, { method: 'POST', body: draftData, signal });
          if (signal.aborted) return;
          record = created;
          fillControl(controls.slug, created.slug);
          syncArticleLocation();
          data.version = created.version;
        }
        if (!await saveSeo()) return;
        if (ids.length) data.publicMedia = ids;
        const endpoint = path + (record.id ? '/' + record.id : '') + '/schedule';
        const updated = await api(endpoint, { method: 'POST', body: data, signal });
        if (signal.aborted) return;
        accept(updated, null, revision);
        saved('已安排 ' + scheduleLabel(updated.scheduledAt) + (updated.visibility === 'PRIVATE' ? ' 私密定稿。' : ' 发布。'));
        return;
      }
      if (action === 'cancel-schedule') {
        const updated = await api(path + '/' + record.id + '/cancel-schedule', {
          method: 'POST', body: { version: record.version }, signal
        });
        if (signal.aborted) return;
        // 取消仅改计划，不能用服务端旧内容覆盖正在输入的正文。
        record = updated;
        fillControl(controls.publicationTime, fieldValue(record, 'publicationTime'));
        readTimeIntent();
        saved('定时发布已取消，文章仍为' + (record.status === 'DRAFT' ? '草稿。' : '下线状态。'));
        return;
      }
      const transition = {};
      if (action === 'save' || action === 'publish') {
        // 已公开文章在保存时即对访客生效；草稿则等到作者点击发布再确认。
        const approved = record.status === 'PUBLISHED' && dirty() ? await allowPublicMedia() : [];
        if (!approved) return;
        if (seo && record.status === 'PUBLISHED' && record.visibility === 'PRIVATE' &&
            controls.visibility.value === 'PUBLIC' && !await saveSeo()) return;
        if (!await save(false, approved) || !await saveSeo()) return;
        if (action === 'save') {
          if (needsSave) saved(wasNew ? spec.name + '草稿已保存。' : spec.name + '修改已保存。');
          else {
            note('当前内容已是最新版本。');
            flash('没有新的修改需要保存', { tone: 'info', signal });
          }
          return;
        }
        const ids = await allowPublicMedia(true);
        if (!ids) return;
        if (ids.length) transition.publicMedia = ids;
      }
      const updated = await api(path + '/' + record.id + '/' + action, { method: 'POST', body: { version: record.version, ...transition }, signal });
      if (signal.aborted) return;
      accept(updated, null, revision);
      saved(spec.name + { publish: '已' + (updated.visibility === 'PRIVATE' ? '私密定稿。' : '发布。'), offline: '已下线。',
        trash: '已移入回收站。', restore: '已恢复。' }[action]);
      if (section !== 'articles') back.href = listUrl(section, !!updated.deletedAt);
    } catch (error) { await failed(error); }
    finally {
      activeAction = null;
      locked = false;
      if (!signal.aborted) {
        refreshActions();
        if (action === 'seo') schedule();
        if (!blocked && document.activeElement === document.body) {
          const target = form.contains(focused) ? focused : actions.querySelector('[data-action="' + action + '"]') || actions.querySelector('.st-primary');
          target?.focus({ preventScroll: true });
        }
      }
    }
  }
  async function allowPublicMedia(publishing = false) {
    if (section !== 'articles' || controls.visibility.value !== 'PUBLIC') return [];
    const ids = await approvePublicArticleMedia(api, signal, payload(), publishing);
    if (!ids && !signal.aborted) {
      note('已取消本次操作。');
      flash(publishing ? '已取消发布，文件仍为私密' : '已取消保存，修改仍留在编辑器中', { tone: 'info', signal });
    }
    return ids;
  }
  form.addEventListener('input', event => {
    if (controls[event.target.name] !== event.target) return;
    revision++;
    if (event.target === controls.articleType) series.refresh(controls.articleType.value === 'PAGE', record.deletedAt);
    if (event.target === controls.publicationTime) {
      const previous = planning();
      readTimeIntent();
      if (previous !== planning()) refreshActions();
    }
    statusLine();
    seo?.drawPreview();
    if (!blocked) {
      const error = editorLengthError() || validateTime();
      note(error, !!error);
    }
    schedule();
  });
  form.addEventListener('submit', event => { event.preventDefault(); perform('save'); });
  form.addEventListener('keydown', event => {
    if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.key.toLowerCase() !== 's' || record.deletedAt) return;
    event.preventDefault();
    if (!event.repeat && !event.isComposing) perform('save');
  });
  onDirty(() => anyChanges() || locked || bodyUploading || !!pending);
  onLeave(async () => {
    if (bodyUploading || locked) {
      flash(bodyUploading ? '请等待媒体上传结束' : '请等待当前提交结束', { tone: 'info', signal });
      return false;
    }
    clearTimeout(timer);
    if (pending) await pending;
    if (!anyChanges()) return true;
    if (!blocked && dirty() && draft() && await save(true) && !anyChanges()) return true;
    // 自动保存可能刚触发重新登录，不能在登录页再次询问是否放弃草稿。
    if (ctx.isSessionLocked?.()) return false;
    return ask({
      title: '放弃未保存的修改？', message: seo?.dirty() ? '离开后，未保存的 SEO 和其他本地修改会丢失。' :
        '离开后，本页未保存的' + spec.name + '修改会丢失。',
      confirmLabel: '放弃并离开', cancelLabel: '继续编辑', tone: 'danger', signal
    });
  });
  signal.addEventListener('abort', () => { clearTimeout(timer); clearTimeout(dueTimer); }, { once: true });
  refreshActions();
  if (section === 'articles' && !record.id) note('首次保存后，文章草稿会自动保存。');
}

export async function renderContent(root, ctx) {
  if (!ctx.id) await renderList(root, ctx);
  else await renderEditor(root, ctx);
}
