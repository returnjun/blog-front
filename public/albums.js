import { api } from './api.js';
import { applyPageHead } from './seo-meta.js';
import { node, icon, link } from './catalog-elements.js';
import { albumImage, photoButton, previewAlbum, previewPrints } from './album-photos.js';
import { trackPublicPage } from './analytics.js';

function albumCard(album) {
  const a = link('', '/albums/' + album.id, 'album-card paper-panel');
  const cover = node('div', 'album-cover');
  if (album.coverMediaId) cover.append(albumImage(album.id, album.coverMediaId, album.title + '相册封面'));
  else cover.classList.add('blank-cover');
  const label = node('div', 'album-card-label');
  const count = node('span', '', album.photoCount + ' 张');
  count.prepend(icon('image'));
  label.append(node('h2', '', album.title), count);
  a.append(cover, label);
  if (album.description) a.append(node('p', '', album.description));
  return a;
}

function featuredAlbum(album) {
  const a = link('', '/albums/' + album.id, 'album-card album-feature paper-panel');
  const info = node('div', 'album-feature-info');
  const count = node('span', 'album-feature-count', album.photoCount + ' 张照片');
  count.prepend(icon('image'));
  info.append(node('h2', '', album.title), count);
  if (album.description) info.append(node('p', '', album.description));
  const open = node('span', 'album-feature-open', '翻开相册');
  open.append(icon('arrow'));
  info.append(open);
  const photos = node('div', 'album-feature-photos');
  photos.append(previewPrints(album));
  a.append(info, photos);
  return a;
}

function banner(album) {
  const head = node('header', 'album-banner paper-panel');
  const words = node('div');
  const back = link(album ? '全部相册' : '首页', album ? '/albums' : '/', 'album-back');
  back.prepend(icon('chevron'));
  const title = node('h1', '', album ? album.title : '光影相册');
  title.append(node('em', '', '.'));
  words.append(back, title);
  if (!album || album.description) words.append(node('p', '', album ? album.description : '把走过的路、遇见的人和舍不得忘的瞬间，收在这里。'));
  head.append(words);
  return head;
}

export async function renderAlbums(root, { url, signal, settings }) {
  const id = url.pathname.split('/')[2];
  const site = settings?.site_name || '春日部邮局';
  const view = node('div', 'wrap albums-page');
  root.replaceChildren(view);
  async function load() {
    document.title = '光影相册 · ' + site;
    const status = node('p', 'album-empty paper-panel', '正在翻开相册…');
    status.setAttribute('role', 'status');
    view.replaceChildren(status);
    try {
      const data = await api(id ? '/albums/' + id : '/albums', { signal });
      if (signal.aborted) return;
      let items = id ? data.photos : data;
      if (!id && items.length === 1 && items[0].coverMediaId) {
        const featured = await previewAlbum(items[0], signal);
        if (signal.aborted) return;
        items = featured ? [featured] : [];
      }
      const heading = node('div', 'album-index');
      heading.append(node('h2', '', id ? '相册照片' : '全部相册'),
        node('span', '', id ? items.length + ' 张照片' : items.length + ' 本相册'));
      view.replaceChildren(banner(id ? data : null), heading);
      applyPageHead(settings, id ? data : null);
      if (items.length) {
        const grid = node('div', id ? 'album-photos' : 'album-grid');
        if (id) items.forEach((_, index) => grid.append(photoButton(view, data, index, signal)));
        else if (items.length === 1 && items[0].photos?.length) grid.append(featuredAlbum(items[0]));
        else items.forEach(album => grid.append(albumCard(album)));
        view.append(grid);
      } else {
        const empty = node('section', 'album-empty paper-panel');
        empty.append(icon('image'), node('strong', '', id ? '这本相册还没装进照片' : '相册还在整理中'),
          link(id ? '翻翻其他相册' : '先去读读最新来信', id ? '/albums' : '/articles', 'text-link'));
        view.append(empty);
      }
      trackPublicPage(signal);
    } catch (error) {
      if (signal.aborted) return;
      applyPageHead(settings, null, error.status === 404 ? 404 : 503);
      status.textContent = error.status === 404 ? '这本相册暂时无法查看。' : '相册暂时无法加载。';
      if (error.status !== 404) {
        const retry = node('button', 'text-link', '重新加载');
        retry.type = 'button';
        retry.onclick = load;
        status.append(retry);
      }
      status.append(link(id ? '返回相册' : '返回首页', id ? '/albums' : '/', 'text-link'));
    }
  }
  await load();
}
