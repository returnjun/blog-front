import { api } from './api.js';
import { albumImage, previewAlbum, previewPrints } from './album-photos.js';
import { node, icon, link } from './catalog-elements.js';
import { isFriendUrl } from './friend-links.js';

export async function mountFriendLinks(body, signal) {
  const card = body.closest('.home-friends');
  body.setAttribute('aria-busy', 'true');
  try {
    const links = await api('/friend-links', { signal });
    if (signal.aborted) return;
    const list = node('ul', 'friend-list');
    for (const { name, url, description } of links) {
      if (!name || !isFriendUrl(url)) continue;
      const row = node('li');
      const site = link('', url, 'friend-site');
      site.target = '_blank';
      site.rel = 'noopener noreferrer';
      const initial = node('span', 'friend-initial', String.fromCodePoint(name.codePointAt(0)));
      initial.setAttribute('aria-hidden', 'true');
      const text = node('span', 'friend-site-text');
      text.append(node('strong', '', name), node('span', '', description || new URL(url).hostname));
      site.append(initial, text, icon('arrow'));
      row.append(site);
      list.append(row);
    }
    body.replaceChildren(list);
    card.hidden = !list.childElementCount;
  } catch {
    if (signal.aborted) return;
    const retry = node('button', 'text-link', '重新读取');
    retry.type = 'button';
    retry.onclick = () => {
      retry.disabled = true;
      retry.textContent = '读取中…';
      mountFriendLinks(body, signal);
    };
    body.replaceChildren('暂时无法读取友链。', retry);
    card.hidden = false;
  } finally {
    if (!signal.aborted) body.removeAttribute('aria-busy');
  }
}

function heading(title, symbol, extra) {
  const header = node('header', 'panel-head');
  const name = node('div', 'panel-title');
  const badge = node('span', 'section-icon');
  badge.append(icon(symbol));
  name.append(badge, node('h2', '', title));
  header.append(name, extra);
  return header;
}

const shortDate = date => Number(date.slice(5, 7)) + '月' + Number(date.slice(-2)) + '日';

export function mountPublicActivity(card, signal) {
  const range = node('span', 'activity-period', '近 30 天');
  const body = node('div', 'activity-body');
  card.replaceChildren(heading('创作足迹', 'stamp', range), body);
  async function load() {
    body.textContent = '正在读取足迹…';
    try {
      const data = await api('/activity', { signal });
      if (signal.aborted) return;
      const dates = node('div', 'activity-dates');
      dates.setAttribute('role', 'group');
      dates.setAttribute('aria-label', '近 30 天创作记录，方向键切换日期');
      const footer = node('div', 'activity-totals');
      const result = node('span');
      result.setAttribute('aria-live', 'polite');
      const legend = node('span', 'activity-legend', '少');
      legend.title = '每天 0、1、2–3、4–7、8 次以上';
      for (let i = 0; i <= 4; i++) legend.append(node('i', 'ink-' + i));
      legend.append('多');
      footer.append(result, legend);
      const datesLabel = shortDate(data.startDate) + ' — ' + shortDate(data.endDate);
      const home = card.closest('.home-journal');
      const period = home ? datesLabel : '近 30 天';
      const show = day => {
        range.textContent = day ? shortDate(day.date) : period;
        if (day) result.textContent = day.count ? '当天有 ' + day.count + ' 次操作' : '当天没有记录';
        else result.replaceChildren(node('b', '', data.total), ' 次操作 · ', node('b', '', data.activeDays), ' 天有记录');
      };
      for (const name of '一二三四五六日') dates.append(node('span', '', name));
      const offset = (new Date(data.startDate + 'T00:00:00Z').getUTCDay() + 6) % 7;
      const buttons = data.days.map((day, i) => {
        const n = day.count;
        const b = node('button', 'ink-' + (!n ? 0 : n === 1 ? 1 : n < 4 ? 2 : n < 8 ? 3 : 4),
          day.date.endsWith('-01') ? Number(day.date.slice(5, 7)) + '月' : Number(day.date.slice(-2)));
        b.type = 'button';
        b.setAttribute('aria-label', shortDate(day.date) + '，' + n + ' 次操作');
        if (!i) b.style.gridColumnStart = offset + 1;
        b.tabIndex = day.date === data.endDate ? 0 : -1;
        if (day.date === data.endDate) b.setAttribute('aria-current', 'date');
        b.addEventListener('pointerenter', () => show(day));
        b.addEventListener('focus', () => {
          for (const button of buttons) button.tabIndex = button === b ? 0 : -1;
          show(day);
        });
        b.addEventListener('click', () => { b.focus({ preventScroll: true }); show(day); });
        b.addEventListener('keydown', event => {
          const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
          if (!step) return;
          event.preventDefault();
          buttons[i + step]?.focus();
        });
        dates.append(b);
        return b;
      });
      dates.addEventListener('focusout', () => show());
      dates.addEventListener('pointerleave', () => show(data.days[buttons.indexOf(document.activeElement)]));
      body.replaceChildren(dates, footer);
      if (!home) body.prepend(node('p', 'activity-range', datesLabel));
      show();
    } catch {
      if (signal.aborted) return;
      const retry = node('button', 'text-link', '重新读取');
      retry.type = 'button';
      retry.onclick = load;
      body.replaceChildren('足迹暂时无法加载。', retry);
    }
  }
  void load();
}

export function albumInvitation() {
  const box = link('', '/albums', 'album-invite paper-panel');
  const copy = node('span');
  copy.append(node('small', '', 'PHOTO ALBUMS'), node('strong', '', '光影相册'), node('span', '', '翻一翻沿途的风景'));
  box.append(copy, icon('arrow'));
  return box;
}

function albumLabel(album) {
  const label = node('span', 'preview-label');
  label.append(node('strong', '', album.title), node('span', 'preview-count', album.photoCount + ' 张照片'), icon('chevron'));
  return label;
}

function coverLink(album) {
  const a = link('', '/albums/' + album.id, 'preview-cover');
  const frame = node('span', 'album-frame');
  frame.append(albumImage(album.id, album.coverMediaId, album.title + '相册封面'));
  a.append(frame, albumLabel(album));
  return a;
}

export async function mountAlbumPreview(panel, signal) {
  panel.replaceChildren(albumInvitation());
  try {
    const albums = await api('/albums', { signal });
    if (signal.aborted) return;
    const covers = albums.filter(album => album.coverMediaId).slice(0, 3);
    if (!covers.length) return;
    const all = link('全部相册', '/albums', 'text-link');
    all.append(icon('arrow'));
    const previews = node('div', 'album-previews');
    if (covers.length === 1) {
      const album = await previewAlbum(covers[0], signal);
      if (signal.aborted || !album?.coverMediaId) return;
      if (album.photos?.length) {
        const open = link('', '/albums/' + album.id, 'preview-open');
        open.append(albumLabel(album));
        previews.append(previewPrints(album, { root: panel, signal }), open);
      } else previews.append(coverLink(album));
    } else {
      previews.append(...covers.map(coverLink));
    }
    panel.replaceChildren(heading('光影相册', 'image', all), previews);
  } catch {
    // 列表不可用时保留相册入口。
  }
}
