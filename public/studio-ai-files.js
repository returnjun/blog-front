const attachmentsPath = '/admin/ai/attachments';
const limit = 12 * 1024 * 1024;
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export const fileLimits = '每条消息最多 4 个附件，合计 12 MiB。';

// 未发送的长文与普通附件共用顺序和限额。草稿只保存字符串，File 本身无法用 JSON 恢复。
export const isDraftText = item => typeof item.localText === 'string';
export const textFile = item => new File([item.localText], item.name, { type: 'text/plain;charset=utf-8' });

export function draftText(text, items, name) {
  if (!name) {
    let serial = 1;
    name = '长文.txt';
    while (items.some(item => item.name === name)) name = '长文-' + (++serial) + '.txt';
  }
  const item = { id: 'local:' + name, name, localText: text, size: new Blob([text]).size };
  validateFiles([...items, item]);
  return item;
}

// Images retain their media IDs (including publication). Other IDs refer only to private chat files.
export function validateFiles(items) {
  if (items.length > 4) throw new Error('每条消息最多添加 4 个附件，图片也计入。');
  const empty = items.find(item => !Number.isSafeInteger(item.size) || item.size < 1);
  if (empty) throw new Error('「' + empty.name + '」没有可读取的内容。请选择有内容的文件。');
  if (items.reduce((sum, item) => sum + item.size, 0) > limit) throw new Error('附件合计超过 12 MiB，请减少附件或缩小文件。');
}

export function isChatImage(file) {
  const mime = file.type.toLowerCase();
  return imageTypes.has(mime) || ((!mime || mime === 'application/octet-stream') && /\.(?:png|jpe?g|gif|webp)$/i.test(file.name));
}

export async function uploadFile(api, signal, file) {
  if (isChatImage(file)) {
    const { uploadArticleImage } = await import('./studio-article-media.js');
    // Some file managers label a known image as binary. Let the image endpoint check its actual bytes.
    const source = file.type.toLowerCase() === 'application/octet-stream' ? new File([file], file.name, { type: '' }) : file;
    const image = await uploadArticleImage(api, signal, source);
    return { collection: 'images', item: { id: image.id, name: file.name, size: image.size } };
  }
  const body = new FormData();
  body.append('file', file);
  const { id, name, mime: actualMime, size } = await api(attachmentsPath, { method: 'POST', body, signal });
  return { collection: 'attachments', item: { id, name, mime: actualMime, size, staged: true } };
}

export function downloadPath(id) { return '/api/v1' + attachmentsPath + '/' + encodeURIComponent(id) + '/download'; }
export function discardUpload(api, signal, id) { return api(attachmentsPath + '/' + encodeURIComponent(id), { method: 'DELETE', signal }); }
export function fileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return +(bytes / 1024).toFixed(1) + ' KiB';
  return +(bytes / (1024 * 1024)).toFixed(1) + ' MiB';
}

/** Handle operating-system files only. Native text dragging and selection still belong to the editor. */
export function enableFileDrop(root, { signal, locked, highlight, choose, reject }) {
  let depth = 0;
  const filesOnly = event => Array.from(event.dataTransfer?.types || []).includes('Files');
  const clear = () => { depth = 0; highlight(false); };
  root.addEventListener('dragenter', event => {
    if (!filesOnly(event)) return;
    event.preventDefault();
    depth++;
    if (!locked()) highlight(true);
  }, { signal });
  root.addEventListener('dragover', event => {
    if (!filesOnly(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = locked() ? 'none' : 'copy';
  }, { signal });
  root.addEventListener('dragleave', event => {
    if (!depth) return;
    if ((event.relatedTarget && !root.contains(event.relatedTarget)) || --depth <= 0) clear();
  }, { signal });
  root.addEventListener('drop', event => {
    if (!filesOnly(event)) return;
    event.preventDefault();
    clear();
    if (locked()) { reject('请先完成当前操作，再添加附件。'); return; }
    const transfer = event.dataTransfer;
    if (Array.from(transfer.items || []).some(item => item.kind === 'file' && item.webkitGetAsEntry?.()?.isDirectory)) {
      reject('请打开文件夹并选择其中的文件，或先打包为一个文件。'); return;
    }
    const files = Array.from(transfer.files);
    if (files.length) choose(files);
    else reject('没有可添加的文件。请从文件夹中选择具体文件。');
  }, { signal });
  window.addEventListener('dragend', clear, { signal });
  window.addEventListener('blur', clear, { signal });
}
