import { api } from './api.js';
import { node, icon } from './catalog-elements.js';

export function albumImage(id, mediaId, alt) {
  const image = node('img');
  image.alt = alt;
  image.loading = 'lazy';
  image.decoding = 'async';
  image.addEventListener('error', () => {
    if (image.isConnected) image.replaceWith(node('span', 'album-unavailable', '照片暂时无法显示'));
  });
  image.src = '/api/v1/albums/' + id + '/photos/' + mediaId;
  return image;
}

function bindPhotoSwipe(stage, step) {
  let start;
  function horizontalDistance(end) {
    if (!start || start.identifier !== end.identifier) return 0;
    const dx = end.clientX - start.clientX;
    return Math.abs(dx) > Math.abs(end.clientY - start.clientY) * 1.5 ? dx : 0;
  }
  stage.addEventListener('touchstart', event => {
    start = event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });
  stage.addEventListener('touchmove', event => {
    // 相册接管单指横滑，避免浏览器惯性滚动吞掉下一次点击。保留双指缩放。
    if (event.cancelable && event.touches.length === 1 && horizontalDistance(event.touches[0])) {
      event.preventDefault();
    }
  }, { passive: false });
  stage.addEventListener('touchcancel', () => { start = null; }, { passive: true });
  stage.addEventListener('touchend', event => {
    const distance = horizontalDistance(event.changedTouches[0]);
    start = null;
    if (!event.touches.length && Math.abs(distance) > 50) step(distance < 0 ? 1 : -1);
  }, { passive: true });
}

function openViewer(container, album, initial, trigger, signal) {
  const dialog = node('dialog', 'album-viewer');
  dialog.setAttribute('aria-label', album.title + ' · 照片预览');
  const frame = node('figure');
  const stage = node('div', 'album-stage');
  const caption = node('figcaption');
  caption.setAttribute('aria-live', 'polite');
  const position = node('b');
  const text = node('span');
  caption.append(position, text);
  frame.append(stage, caption);
  const action = (type, label, fn) => {
    const b = node('button', 'av-' + type);
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    if (type === 'close') b.textContent = '×';
    else b.append(icon('chevron'));
    b.onclick = fn;
    return b;
  };
  const count = album.photos.length;
  let index = initial;
  function show(next) {
    index = (next + count) % count;
    const p = album.photos[index];
    const image = albumImage(album.id, p.mediaId, p.caption || album.title + ' · 第 ' + (index + 1) + ' 张');
    image.loading = 'eager';
    image.draggable = false;
    stage.replaceChildren(image);
    position.textContent = (index + 1) + ' / ' + count;
    text.textContent = p.caption || album.title;
  }
  const close = action('close', '关闭照片', () => dialog.close());
  close.autofocus = true;
  dialog.append(close, frame);
  if (count > 1) {
    dialog.append(action('prev', '上一张', () => show(index - 1)), action('next', '下一张', () => show(index + 1)));
    dialog.addEventListener('keydown', event => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        show(index + (event.key === 'ArrowLeft' ? -1 : 1));
      }
    });
    bindPhotoSwipe(stage, direction => show(index + direction));
  }
  dialog.addEventListener('click', e => { if (e.target === dialog || e.target === stage) dialog.close(); });
  const done = () => dialog.close();
  signal.addEventListener('abort', done, { once: true });
  dialog.addEventListener('close', () => {
    signal.removeEventListener('abort', done);
    dialog.remove();
    if (trigger.isConnected && !signal.aborted) trigger.focus({ preventScroll: true });
  });
  container.append(dialog);
  show(initial);
  dialog.showModal();
}

function photoFrame(holder, album, photo) {
  const frame = node('span', 'album-frame');
  const image = albumImage(album.id, photo.mediaId, photo.caption || album.title);
  // 用同一个比例分配整行宽度和相框高度，竖拍和横拍可以等高并排。
  image.addEventListener('load', () => {
    const ratio = image.naturalWidth / image.naturalHeight;
    holder.style.setProperty('--photo-ratio', Math.max(0.6, Math.min(2, ratio)));
  }, { once: true });
  frame.append(image);
  holder.append(frame);
}

export function photoButton(root, album, index, signal, preview = false) {
  const photo = album.photos[index];
  const b = node('button', preview ? 'album-photo album-print' : 'album-photo');
  b.type = 'button';
  b.setAttribute('aria-label', '放大查看第 ' + (index + 1) + ' 张' + (photo.caption ? '，' + photo.caption : ''));
  photoFrame(b, album, photo);
  if (!preview && photo.caption) b.append(node('span', 'album-caption', photo.caption));
  b.addEventListener('click', () => openViewer(root, album, index, b, signal));
  return b;
}

// 仅单本展示时读取照片清单。撤回公开权限时不再使用旧的封面或标题。
export async function previewAlbum(summary, signal) {
  try {
    return await api('/albums/' + summary.id, { signal });
  } catch (error) {
    if (signal.aborted || [401, 403, 404].includes(error.status)) return null;
    return summary;
  }
}

export function previewPrints(album, viewer) {
  const strip = node('div', 'preview-prints');
  // 预览以封面开头，大图仍按站主设置的原顺序翻页。
  const cover = album.photos.findIndex(p => p.mediaId === album.coverMediaId);
  const order = album.photos.map((_, index) => index);
  if (cover > 0) order.unshift(...order.splice(cover, 1));
  for (const index of order.slice(0, 3)) {
    if (viewer) {
      strip.append(photoButton(viewer.root, album, index, viewer.signal, true));
    } else {
      const print = node('span', 'album-print');
      photoFrame(print, album, album.photos[index]);
      strip.append(print);
    }
  }
  return strip;
}
