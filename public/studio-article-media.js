import { ask } from './studio-feedback.js';

const imageMimeTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

// 封面只允许图片；正文还可插入 MP4。使用后端检测的格式决定如何展示。
async function uploadMedia(api, signal, file, allowVideo, onUploadStart) {
  const formats = allowVideo ? 'JPG、PNG、GIF、WebP 图片或 MP4 视频' : 'JPG、PNG、GIF 或 WebP 图片';
  if (!file?.size) throw new Error(allowVideo ? '请选择有内容的图片或视频。' : '请选择一张有内容的图片。');
  if (file.size > 25 * 1024 * 1024) throw new Error('文件超过 25 MB，请缩小后再上传。');
  const accepts = mime => imageMimeTypes.has(mime) || (allowVideo && mime === 'video/mp4');
  const supported = file.type ? accepts(file.type.toLowerCase())
    : /\.(?:png|jpe?g|gif|webp)$/i.test(file.name) || (allowVideo && /\.mp4$/i.test(file.name));
  if (!supported) throw new Error('请选择 ' + formats + '。');
  onUploadStart?.();
  const data = new FormData();
  data.append('file', file);
  const media = await api('/admin/media', { method: 'POST', body: data, signal });
  if (media.status === 'READY' && accepts(media.mime)) return media;

  // 文件实际内容可能与扩展名不符；只清理本次上传产生的记录。
  const reason = '服务器未能将此文件识别为可用的' + formats + '。';
  try {
    await api('/admin/media/' + media.id, { method: 'DELETE' });
  } catch (error) {
    throw new Error(reason + '清理媒体 #' + media.id + ' 失败，可在媒体库检查。' + error.message);
  }
  throw new Error(reason);
}

export function uploadArticleImage(api, signal, file, onUploadStart) {
  return uploadMedia(api, signal, file, false, onUploadStart);
}

export function uploadArticleBodyMedia(api, signal, file) {
  return uploadMedia(api, signal, file, true);
}

function referencedMediaIds(coverMediaId, bodyMarkdown) {
  const ids = new Set();
  function add(raw) {
    const id = Number(raw);
    // 接口的 ID 是 JSON 数字。无法精确表示时，绝不能把相邻 ID 的文件公开。
    if (!/^\d+$/.test(String(raw)) || !Number.isSafeInteger(id) || id < 1) {
      throw new Error('文章中的媒体 ID 无效，请检查封面和正文中的 /media/ 地址。');
    }
    ids.add(id);
  }
  if (coverMediaId != null && coverMediaId !== '') add(coverMediaId);
  // 与后端引用校验一致，手写的 Markdown 链接和图片链接都计入。
  for (const match of (bodyMarkdown || '').matchAll(/(?:^|[\s(<"'])\/media\/(\d+)(?![0-9A-Za-z_/%-]|\.[0-9A-Za-z])/g)) add(match[1]);
  return ids;
}

function mediaSummary(files, coverMediaId) {
  const list = document.createElement('ul');
  list.className = 'sf-files';
  for (const file of files) {
    const item = document.createElement('li');
    const thumb = document.createElement('span');
    thumb.className = 'sf-file-thumb';
    const type = file.mime?.split('/')[1]?.toUpperCase() || '文件';
    thumb.textContent = type.length <= 5 ? type : '文件';
    if (imageMimeTypes.has(file.mime)) {
      const image = document.createElement('img');
      image.alt = '';
      image.loading = 'lazy';
      image.onerror = () => { thumb.textContent = type; };
      image.src = '/media/' + file.id;
      thumb.replaceChildren(image);
    }
    const name = document.createElement('div');
    name.className = 'sf-file-name';
    name.textContent = file.name;
    const info = document.createElement('small');
    const size = file.size >= 1048576 ? (file.size / 1048576).toFixed(1) + ' MB' : Math.ceil(file.size / 1024) + ' KB';
    info.textContent = [file.id === coverMediaId ? '封面' : '正文', type, size, '#' + file.id].join(' · ');
    name.append(info);
    item.append(thumb, name);
    list.append(item);
  }
  return list;
}

/** 作者明确公开文章时，先核对整篇文章的引用，再请作者逐项核对将要公开的文件。 */
export async function approvePublicArticleMedia(api, signal, { coverMediaId, bodyMarkdown }, publishing = false) {
  const needed = referencedMediaIds(coverMediaId, bodyMarkdown);
  if (!needed.size) return [];
  const found = new Map();
  const size = 100;
  for (let page = 1; ; page++) {
    const { items, total } = await api('/admin/media?page=' + page + '&size=' + size, { signal });
    if (signal.aborted) return null;
    for (const item of items) {
      if (needed.has(item.id)) found.set(item.id, item);
    }
    if (found.size === needed.size || !items.length || page * size >= total) break;
  }

  const toPublish = [];
  for (const id of needed) {
    const item = found.get(id);
    if (!item || item.status !== 'READY') {
      throw new Error('媒体 #' + id + ' 不存在或尚未就绪，请更换引用后重试。');
    }
    if (item.visibility === 'PRIVATE') toPublish.push(item);
    else if (item.visibility !== 'PUBLIC') throw new Error('媒体 #' + id + ' 的可见性无效。');
  }
  if (!toPublish.length) return [];
  const scheduled = publishing === 'schedule';
  const approved = await ask({
    title: (scheduled ? '到时随文章公开 ' : '随文章公开 ') + toPublish.length + ' 个文件？',
    message: scheduled ? '预约时文件仍为私密。到点发布后，知道文件地址的人都能查看。'
      : '目前仅你可见。公开后，知道文件地址的人都能查看。',
    content: mediaSummary(toPublish, coverMediaId), icon: 'plane', signal,
    confirmLabel: scheduled ? '确认定时公开' : publishing ? '公开并发布' : '公开并保存', cancelLabel: '继续编辑'
  });
  if (!approved) return null;
  // 授权只适用于本次提交的引用，定时发布在到期时才公开文件。
  return toPublish.map(item => item.id);
}
