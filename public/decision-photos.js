import { icon, node } from './catalog-elements.js';
import { enableImageViewer } from './article-image-viewer.js';

const mb = 1024 * 1024;
export function validatePhotos(files) {
  if (files.length > 4) throw new Error('每条决定最多添加 4 张图片。');
  let total = 0;
  for (const file of files) {
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片。');
    if (!file.size || file.size > 8 * mb) throw new Error('图片不能为空，每张最多 8 MB。');
    total += file.size;
  }
  if (total > 16 * mb) throw new Error('图片合计不能超过 16 MB。');
}

function hasTransparency(ctx) {
  const { width, height } = ctx.canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true;
  return false;
}

// 用浏览器解码后的像素重新编码，保留拍摄方向，避免公开原始照片的位置和设备信息。
async function prepare(file) {
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
    const scale = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    // 普通 WebP 照片转为 JPEG，避免小图转成数 MB 的 PNG。透明图保留透明通道。
    const transparentWebp = file.type === 'image/webp' && hasTransparency(ctx);
    const type = file.type === 'image/png' || transparentWebp ? 'image/png' : 'image/jpeg';
    const encode = mime => new Promise(resolve => canvas.toBlob(resolve, mime, .91));
    let blob = await encode(type);
    if (blob?.size > 8 * mb && type === 'image/png') {
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      blob = await encode('image/jpeg');
    }
    if (!blob) throw new Error();
    return blob;
  } catch {
    throw new Error('无法读取图片，请重新选择一张图片。');
  } finally { URL.revokeObjectURL(image.src); }
}

export function photoPicker(dialog, form, submit, signal) {
  const group = node('section', 'dc-photos');
  group.setAttribute('aria-label', '决定配图');
  const input = node('input');
  input.type = 'file';
  input.hidden = true;
  input.multiple = true;
  input.accept = 'image/jpeg,image/png,image/webp';
  input.setAttribute('aria-label', '选择图片');
  const pick = node('button', 'dc-add-photo');
  pick.type = 'button';
  const title = node('strong');
  const count = node('span');
  pick.append(icon('upload'), title, count);
  const strip = node('div', 'dc-photo-strip');
  const note = node('p', 'dc-status');
  note.setAttribute('role', 'status');
  group.append(input, strip, pick, node('p', 'dc-photo-help', '可拖入或粘贴 JPG、PNG、WebP。每张最多 8 MB，共 16 MB。'), note);
  form.append(group);
  const photos = [];
  function render() {
    strip.replaceChildren();
    for (const [i, photo] of photos.entries()) {
      const wrap = node('div', 'dc-thumb');
      const img = node('img');
      img.src = photo.url;
      img.alt = '待发布的图片 ' + (i + 1);
      const remove = node('button', 'dc-remove-photo');
      remove.type = 'button';
      remove.setAttribute('aria-label', '移除图片 ' + (i + 1));
      remove.append(icon('close'));
      remove.addEventListener('click', () => {
        if (submit.disabled) return;
        photos.splice(i, 1);
        URL.revokeObjectURL(photo.url);
        note.textContent = '';
        render();
        pick.focus();
      });
      wrap.append(img, remove);
      strip.append(wrap);
    }
    count.textContent = photos.length + ' / 4';
    title.textContent = photos.length === 4 ? '已选满 4 张' : photos.length ? '继续添加' : '添加图片';
    pick.disabled = photos.length === 4;
  }
  const dispose = () => photos.splice(0).forEach(photo => URL.revokeObjectURL(photo.url));
  dialog.addEventListener('close', dispose, { once: true });
  signal.addEventListener('abort', dispose, { once: true });
  dialog.addEventListener('close', () => signal.removeEventListener('abort', dispose), { once: true });
  async function add(files) {
    if (!files.length || submit.disabled) return;
    submit.disabled = pick.disabled = true;
    note.textContent = '正在处理图片…';
    try {
      const all = photos.map(photo => photo.blob);
      validatePhotos([...all, ...files]);
      const ready = [];
      for (const file of files) {
        ready.push(await prepare(file));
        if (!dialog.open || signal.aborted) return;
      }
      validatePhotos([...all, ...ready]);
      for (const blob of ready) photos.push({ blob, url: URL.createObjectURL(blob) });
      note.textContent = '';
    } catch (error) { note.textContent = error.message; }
    finally { submit.disabled = false; render(); }
  }
  pick.addEventListener('click', () => { if (!submit.disabled) input.click(); });
  input.addEventListener('change', () => { add([...input.files]); input.value = ''; });
  dialog.addEventListener('paste', event => {
    if (!event.clipboardData?.files.length) return;
    event.preventDefault();
    add([...event.clipboardData.files]);
  });
  dialog.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    group.classList.add('dc-dragging');
  });
  dialog.addEventListener('dragleave', event => {
    if (!dialog.contains(event.relatedTarget)) group.classList.remove('dc-dragging');
  });
  dialog.addEventListener('drop', event => {
    event.preventDefault();
    group.classList.remove('dc-dragging');
    add([...event.dataTransfer.files]);
  });
  render();
  return fields => {
    if (!photos.length) return fields;
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    photos.forEach(({blob}, i) => data.append('images', blob,
      'photo-' + (i + 1) + (blob.type === 'image/png' ? '.png' : '.jpg')));
    return data;
  };
}

export function showPhotos(card, item) {
  if (!item.images?.length) return;
  const gallery = node('div', 'dc-gallery');
  gallery.dataset.count = item.images.length;
  item.images.forEach((url, i) => {
    const img = node('img');
    img.src = url;
    img.alt = item.title + '，配图 ' + (i + 1);
    img.loading = 'lazy';
    img.decoding = 'async';
    gallery.append(img);
  });
  card.append(gallery);
  enableImageViewer(card, gallery.querySelectorAll('img'));
}
