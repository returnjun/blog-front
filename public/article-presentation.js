import { node, icon, link, crumb, itemTitle, itemMeta, tags, media, formatFor } from './catalog-elements.js';
import { renderArticleMarkdown } from './article-markdown.js';
import { enableArticleImageViewer } from './article-image-viewer.js';

function action(label, raw, localAllowed = false) {
  if (typeof raw !== 'string' || raw.includes('\\') || /[\u0000-\u001f\u007f]/.test(raw)) return null;
  const local = localAllowed && /^\/(?!\/)/.test(raw);
  if (!local && !/^https?:\/\//i.test(raw)) return null;
  try {
    const target = new URL(raw, location.origin);
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) return null;
    const a = link(label, target.href, 'cat-button');
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.append(icon('arrow'));
    return a;
  } catch { return null; }
}

function disableNavigation(anchor) {
  anchor.title = anchor.getAttribute('href');
  anchor.removeAttribute('href');
  anchor.setAttribute('aria-disabled', 'true');
}

function readingMasthead(breadcrumb) {
  const row = node('div', 'reading-masthead');
  const mark = node('div', 'reading-postmark');
  mark.setAttribute('aria-hidden', 'true');
  const stamp = node('span', 'reading-postage');
  stamp.append(node('span', 'reading-postage-picture'), node('span', 'reading-postage-label', 'KASUKABE'));
  mark.append(stamp, node('span', 'reading-cancellation', '春日部'));
  row.append(breadcrumb, mark);
  return row;
}

function readingHeadline(title) {
  const heading = node('h1');
  const phrases = (title || '').match(/[^，；：！？。]*[，；：！？。]+[”’」』）]*|[^，；：！？。]+/gu) || [];
  // Prefer a phrase boundary on narrow lines, while letting long clauses wrap normally.
  for (const [index, phrase] of phrases.entries()) {
    if (index) heading.append(node('wbr'));
    if (phrases.length > 1 && [...phrase].length <= 16) heading.append(node('span', 'reading-phrase', phrase));
    else heading.append(phrase);
  }
  return heading;
}

/** Build the letter without fetching site data, recording visits, or mounting comments. */
export function renderArticleLetter(item, {
  settings, section = 'articles', about = false, preview = false, readership = null
} = {}) {
  const reading = section === 'articles' && !about && item.articleType !== 'PAGE';
  const article = node('article', reading ? 'cat-letter reading-letter' : 'cat-letter');
  const header = node('header', 'cat-letter-head');
  const breadcrumb = crumb(about ? '关于我' : reading ? '正文' : itemTitle(item), about ? null : section);
  const title = itemTitle(item);
  header.append(reading ? readingMasthead(breadcrumb) : breadcrumb, reading ? readingHeadline(title) : node('h1', '', title));
  const meta = itemMeta(item, formatFor(settings));
  if (readership) meta.append(readership);
  if (item.contentDate) {
    const date = node('time', '', '记录于 ' + item.contentDate);
    date.dateTime = item.contentDate;
    meta.append(date);
  }
  if (!about && meta.childElementCount) header.append(meta);
  if (item.summary) header.append(node('p', 'cat-lead', item.summary));
  const itemTags = tags(item, section);
  if (!about && itemTags.childElementCount) header.append(itemTags);
  article.append(header);
  const cover = media(item, section === 'tools' ? 'cat-tool-icon' : 'cat-cover');
  if (cover) article.append(cover);
  const body = node('div', 'cat-markdown');
  const template = document.createElement('template');
  template.innerHTML = renderArticleMarkdown(item.bodyMarkdown || item.description || '', section === 'articles');
  if (preview) {
    const publicBase = new URL(about ? '/about' : '/articles/' + encodeURIComponent(item.slug || ''), location.origin);
    for (const anchor of header.querySelectorAll('a[href]')) disableNavigation(anchor);
    for (const anchor of template.content.querySelectorAll('a[href]')) disableNavigation(anchor);
    for (const asset of template.content.querySelectorAll('img[src], video[src]')) {
      const src = asset.getAttribute('src');
      if (asset.localName === 'img') asset.referrerPolicy = 'no-referrer';
      if (!src.startsWith('/') && !/^[a-z][a-z0-9+.-]*:/i.test(src)) asset.src = new URL(src, publicBase).href;
    }
  }
  body.append(template.content);
  article.append(body);
  const actions = node('div', 'cat-actions');
  const buttons = [action('查看源码', item.repositoryUrl), action('打开演示', item.demoUrl), action('进入工具', item.entryUrl, true)];
  for (const a of buttons) if (a) actions.append(a);
  if (actions.childElementCount) article.append(actions);
  enableArticleImageViewer(article);
  return article;
}
