import { node, link, icon } from './catalog-elements.js';

// 首页用短标题，目录展示完整介绍。两处共用入口和插图。
export const pocketTools = [
  {
    name: '番茄专注钟', path: '/tools/focus', className: 'pocket-focus',
    picture: '/assets/pocket-tomato.svg', caption: '留一段专心的时间',
    description: '设好专注和休息的时长，开始一轮番茄钟。切到站内其他页面也能看到剩余时间。'
  },
  {
    name: '未来的一封信', path: '/tools/future-letter', className: 'pocket-future',
    picture: '/assets/pocket-letter.svg', caption: '定时寄给未来的自己',
    description: '写下今天的心情，选一个未来的日子。到了约定的时间，信会寄到你的邮箱。'
  }
];

// 站内资料自带的插图。写作台指定的工具图标始终优先。
export const resourcePictures = new Map([
  ['/articles/markdown-pocket-guide', '/assets/pocket-markdown.svg'],
  ['/articles/reading-note-card', '/assets/pocket-notes.svg']
]);

export function homePocket() {
  const nav = node('nav', 'pocket-tools');
  nav.setAttribute('aria-label', '邮局小工具');
  for (const tool of pocketTools) {
    const a = link('', tool.path, tool.className);
    const img = node('img');
    Object.assign(img, { src: tool.picture, width: 108, height: 88, alt: '' });
    const label = node('span');
    label.append(node('strong', '', tool.name), node('small', '', tool.caption));
    const arrow = icon('arrow');
    arrow.setAttribute('class', 'icon');
    a.append(img, label, arrow);
    nav.append(a);
  }
  return nav;
}
