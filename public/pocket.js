import { node, link, icon, media } from './catalog-elements.js';
import { articleMetadata } from './seo-meta.js';

export const homeToolsPath = '/tools?page=1&size=2';

// 仅本站两个应用可从列表直达。可见性、名称、说明、顺序均以公开目录为准。
const destinations = new Map([
  ['/tools/focus', { className: 'pocket-focus', src: '/assets/pocket-tomato.svg' }],
  ['/tools/future-letter', { className: 'pocket-future', src: '/assets/pocket-letter.svg' }],
  ['/articles/markdown-pocket-guide', { src: '/assets/pocket-markdown.svg' }],
  ['/articles/reading-note-card', { src: '/assets/pocket-notes.svg' }]
]);

export function toolDestination(item) {
  const { className, src } = destinations.get(item.entryUrl) || {};
  const path = className ? item.entryUrl : '/catalog/tools/' + encodeURIComponent(item.slug);
  return { path, className, picture: src ? { src, alt: '' } : null };
}

export async function mountHomePocket(box, api, signal) {
  let items;
  try {
    ({ items } = await api(homeToolsPath, { signal }));
  } catch {
    if (!signal.aborted) box.append(node('p', 'pocket-empty', '暂时无法读取工具，请稍后再试。'));
    return;
  }
  if (signal.aborted) return;
  if (!items.length) {
    box.append(node('p', 'pocket-empty', '暂无公开工具'));
    return;
  }
  const nav = node('nav', 'pocket-tools');
  nav.setAttribute('aria-label', '邮局小工具');
  for (const item of items) {
    const { path, className, picture } = toolDestination(item);
    const a = link('', path, className);
    const img = media(item, '', picture);
    if (img) {
      Object.assign(img, { width: 108, height: 88, alt: '' });
      a.append(img);
    }
    const label = node('span');
    label.append(node('strong', '', item.name));
    if (item.description) {
      const caption = articleMetadata(item).description.split(/[，。！？]/u)[0];
      label.append(node('small', '', caption));
    }
    const arrow = icon('arrow');
    arrow.setAttribute('class', 'icon');
    a.append(label, arrow);
    nav.append(a);
  }
  box.append(nav);
}
