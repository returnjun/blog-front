import { icon, link, node } from './catalog-elements.js';
import { ask, flash } from './studio-feedback.js';
import { bindLengthCounter, validateLength } from './studio-text.js';
import { uploadArticleImage } from './studio-article-media.js';
import { enableImageViewer } from './article-image-viewer.js';

const endpoint = '/admin/albums';
const maxPhotos = 300;

function limitText(control, label, limit) {
  const check = () => validateLength(control, label, limit);
  control.addEventListener('input', check);
  check();
}

function button(label, run, cls = 'st-btn', symbol) {
  const b = node('button', cls, label);
  b.type = 'button';
  if (symbol) b.prepend(icon(symbol));
  b.addEventListener('click', run);
  return b;
}

function heading(text) {
  const title = node('div', 'sc-heading-name');
  const mark = icon('image');
  mark.setAttribute('class', 'sc-icon');
  title.append(mark, node('h1', '', text));
  return title;
}

function albumActions(control, id = 'new') {
  const actions = node('div', 'st-actions');
  const assistant = link('用 AI 管理', '/admin/ai?albumId=' + id, 'st-btn');
  assistant.prepend(icon('chat'));
  actions.append(assistant, control);
  return actions;
}

function field(label, input, limit) {
  const row = node('label', 'st-field');
  const caption = node('span', 'st-count-label', label);
  if (limit) {
    limitText(input, label.replace('（选填）', ''), limit);
    bindLengthCounter(input, caption, limit);
  }
  row.append(caption, input);
  return row;
}

function photo(mediaId, alt = '') {
  const img = node('img');
  img.loading = 'lazy';
  img.alt = alt;
  img.src = '/media/' + mediaId;
  return img;
}

function albumCard(album, open) {
  const card = button('', open, 'sa-card');
  const sleeve = node('span', 'sa-sleeve');
  const cover = node('span', 'sa-cover');
  cover.append(album.coverMediaId ? photo(album.coverMediaId) : icon('image'));
  const count = node('span', 'sa-total', album.photoCount + ' 张');
  sleeve.append(cover, count);
  const info = node('span', 'sa-info');
  const visibility = album.visibility === 'PUBLIC' ? '公开' : '私密';
  const badge = node('small', 'sa-visibility', visibility);
  badge.dataset.visibility = album.visibility;
  info.append(node('strong', '', album.title), badge);
  card.append(sleeve, info, node('span', 'sa-description', album.description || '还没有相册简介'));
  return card;
}

function approval(photos, coverMediaId, signal) {
  const list = node('ul', 'sf-files');
  for (const item of photos) {
    const row = node('li');
    const thumb = node('span', 'sf-file-thumb');
    thumb.append(photo(item.mediaId));
    const name = node('div', 'sf-file-name', item.caption || '照片 #' + item.mediaId);
    if (item.mediaId === coverMediaId) name.append(node('small', '', '相册封面'));
    row.append(thumb, name);
    list.append(row);
  }
  return ask({
    title: '公开这 ' + photos.length + ' 张照片？',
    message: '访客可以在相册里查看这些照片和说明。媒体库中原文件的权限保持不变。',
    confirmLabel: '公开并保存', cancelLabel: '继续编辑', icon: 'image', content: list, signal
  });
}

// 只加载当前页的缩略图，翻页时保留已选照片及其选择顺序。
async function pickMedia(api, signal, photos) {
  const existing = new Set(photos.map(p => p.mediaId));
  const selected = new Set();
  const controller = new AbortController();
  const box = node('div', 'sa-browser');
  const grid = node('div', 'sa-choices');
  const pager = node('div', 'sa-pager');
  const count = node('small');
  count.setAttribute('role', 'status');
  const bar = node('div', 'sa-browser-head');
  const clear = button('清空选择', () => { selected.clear(); update(); }, 'st-btn');
  bar.append(count, clear);
  function update() {
    count.textContent = '已选 ' + selected.size + ' 张 · 还可选 ' + (maxPhotos - photos.length - selected.size) + ' 张';
    clear.disabled = !selected.size;
    const order = new Map([...selected].map((id, index) => [String(id), index + 1]));
    for (const tile of grid.querySelectorAll('button:enabled')) {
      tile.setAttribute('aria-pressed', String(order.has(tile.value)));
      tile.dataset.order = order.get(tile.value) || '';
    }
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }
  update();
  box.append(bar, grid, pager);
  async function load(page) {
    const size = 20;
    grid.replaceChildren(node('p', 'sa-empty-page', '正在读取媒体库…'));
    pager.replaceChildren();
    try {
      const result = await api('/admin/media?page=' + page + '&size=' + size, { signal: controller.signal });
      if (controller.signal.aborted) return;
      grid.replaceChildren();
      for (const item of result.items) {
        if (item.status !== 'READY' || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(item.mime)) continue;
        const tile = button('', () => {
          if (selected.has(item.id)) selected.delete(item.id);
          else if (photos.length + selected.size >= maxPhotos) {
            count.textContent = '相册最多可放 ' + maxPhotos + ' 张照片。';
            return;
          } else selected.add(item.id);
          update();
        }, 'sa-choice');
        tile.append(photo(item.id, item.name));
        tile.title = item.name;
        tile.value = item.id;
        tile.disabled = existing.has(item.id);
        if (tile.disabled) tile.append(node('span', '', '已添加'));
        grid.append(tile);
      }
      update();
      if (!grid.childElementCount) {
        const empty = node('div', 'sa-empty-page sa-browser-empty');
        empty.append(node('strong', '', '本页没有可选图片'), node('small', '', '也可以返回相册，直接上传照片。'));
        grid.append(empty);
      }
      if (result.total <= size) return;
      const previous = button('上一页', () => load(page - 1));
      const next = button('下一页', () => load(page + 1));
      previous.disabled = page === 1;
      next.disabled = page * size >= result.total;
      pager.append(previous, node('small', '', page + ' / ' + Math.max(1, Math.ceil(result.total / size))), next);
    } catch (error) {
      if (controller.signal.aborted) return;
      grid.replaceChildren(node('p', 'sa-empty-page st-error', error.message));
      pager.append(button('重试', () => load(page)));
    }
  }
  void load(1);
  const accepted = await ask({ title: '从媒体库选择', icon: 'image', content: box, signal,
    confirmLabel: '添加到相册', canConfirm: () => selected.size > 0 });
  controller.abort();
  return accepted ? [...selected] : [];
}

export async function renderAlbumStudio(root, { api, signal, onDirty, onLeave, query, replace }) {
  let albums = await api(endpoint, { signal });
  if (signal.aborted) return;
  let dirty = false;
  let busy = false;
  const sheet = node('fieldset', 'st-panel sc-list sa-studio');
  sheet.setAttribute('aria-label', '相册管理');
  root.replaceChildren(sheet);
  const leave = () => {
    if (busy) {
      flash('相册正在处理中，请稍后再离开。', { tone: 'info', signal });
      return false;
    }
    return !dirty || ask({
      title: '放弃相册修改？', message: '尚未保存的修改会丢失，已上传的照片仍会保留在媒体库。',
      cancelLabel: '继续编辑', confirmLabel: '放弃并离开', tone: 'danger', signal
    });
  };
  onDirty(() => dirty || busy);
  onLeave(leave);

  async function run(action) {
    if (busy || signal.aborted) return;
    busy = sheet.disabled = true;
    sheet.setAttribute('aria-busy', 'true');
    try {
      await action();
    } catch (error) {
      if (signal.aborted) return;
      flash(error.message || '操作未完成，请稍后重试。', { tone: 'error', signal });
    } finally {
      busy = sheet.disabled = false;
      sheet.setAttribute('aria-busy', 'false');
    }
  }

  async function openAlbum(id) {
    const saved = await api(endpoint + '/' + id, { signal });
    if (!signal.aborted) edit(saved);
  }

  function showList() {
    dirty = false;
    replace(endpoint);
    const header = node('header', 'sc-heading');
    header.append(heading('我的相册'), albumActions(button('新建相册', () => edit(), 'st-btn st-primary', 'pen')));
    const total = albums.reduce((n, a) => n + a.photoCount, 0);
    const summary = node('p', 'sa-summary', albums.length + ' 本相册 · ' + total + ' 张照片');
    const shelf = node('div', 'sa-shelf');
    for (const album of albums) shelf.append(albumCard(album, () => run(() => openAlbum(album.id))));
    if (!albums.length) {
      const empty = node('div', 'sa-empty');
      empty.append(node('span', 'sa-postcard'), node('h2', '', '还没有相册'),
        node('p', '', '新建一本相册，收好旅行的风景和日常的瞬间。'));
      shelf.append(empty);
    }
    sheet.replaceChildren(header, summary, shelf);
  }

  function edit(saved) {
    dirty = false;
    if (saved) replace(endpoint + '?id=' + saved.id);
    const photos = (saved?.photos || []).map(p => ({ ...p }));
    const previous = new Set(photos.map(p => p.mediaId));
    let cover = saved?.coverMediaId || photos[0]?.mediaId || null;
    const header = node('header', 'sc-heading');
    const back = button('返回相册列表', async () => {
      if (await leave()) {
        showList();
        window.scrollTo(0, 0);
      }
    }, 'sa-back', 'arrow');
    header.append(heading(saved ? '编辑相册' : '新建相册'), saved ? albumActions(back, saved.id) : back);
    const fields = node('div', 'sa-fields');
    const title = node('input');
    title.name = 'title';
    title.placeholder = '比如，十二月的北京';
    title.value = saved?.title || '';
    title.required = true;
    const visibility = node('select');
    visibility.name = 'visibility';
    visibility.add(new Option('私密', 'PRIVATE'));
    visibility.add(new Option('公开', 'PUBLIC'));
    visibility.value = saved?.visibility || 'PRIVATE';
    const description = node('textarea');
    description.name = 'description';
    description.rows = 2;
    description.placeholder = '写几句话，记下这组照片的故事';
    description.value = saved?.description || '';
    fields.append(field('相册名称', title, 80), field('可见性', visibility), field('相册简介（选填）', description, 500));

    const chooser = node('input');
    chooser.type = 'file';
    chooser.accept = 'image/jpeg,image/png,image/gif,image/webp';
    chooser.multiple = chooser.hidden = true;
    const upload = button('上传照片', () => chooser.click(), 'st-btn', 'upload');
    const choose = button('从媒体库选择', () => run(async () => {
      const ids = await pickMedia(api, signal, photos);
      if (!ids.length || signal.aborted) return;
      for (const id of ids) photos.push({ mediaId: id, caption: '' });
      redraw();
      changed();
    }));
    const drop = node('div', 'sa-drop');
    const hint = node('div', 'sa-hint');
    hint.append(node('strong', '', '拖放照片到这里'), node('small', '', 'JPG、PNG、GIF、WebP · 每张最多 25 MB'));
    drop.append(icon('image'), hint, upload, choose, chooser);
    const status = node('p', 'sa-status');
    status.setAttribute('role', 'status');
    const grid = node('ol', 'sa-photos');
    const total = node('p', 'sa-count');
    const note = node('span', 'sa-note');
    const footer = node('div', 'sa-foot');
    const save = button('保存相册', submit, 'st-btn st-primary');
    save.disabled = !!saved;
    if (saved) footer.append(button('删除相册', erase, 'sa-delete'));
    footer.append(note, save);
    sheet.replaceChildren(header, fields, drop, status, total, grid, footer);
    fields.addEventListener('input', changed);
    chooser.onchange = () => {
      const files = Array.from(chooser.files);
      chooser.value = '';
      void uploadFiles(files);
    };
    drop.ondragover = event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      if (!busy) drop.classList.add('sa-drag');
    };
    drop.ondragleave = event => {
      if (!drop.contains(event.relatedTarget)) drop.classList.remove('sa-drag');
    };
    drop.ondrop = event => {
      event.preventDefault();
      drop.classList.remove('sa-drag');
      void uploadFiles([...event.dataTransfer.files]);
    };

    function changed() {
      dirty = true;
      save.disabled = false;
      updateNote();
    }
    function updateNote() {
      const exposure = visibility.value === 'PUBLIC' ? '博客可见' : '仅写作台可见';
      note.textContent = (!dirty && saved ? '已保存' : '待保存') + ' · ' + exposure;
    }
    function selectCover(id) {
      cover = id;
      for (const item of grid.children) {
        const selected = Number(item.dataset.mediaId) === cover;
        const control = item.querySelector('.sa-select');
        control.setAttribute('aria-pressed', String(selected));
        control.textContent = selected ? '相册封面' : '设为封面';
      }
    }
    function move(index, delta) {
      const dest = index + delta;
      photos.splice(dest, 0, photos.splice(index, 1)[0]);
      redraw();
      changed();
      const controls = grid.children[dest].querySelectorAll('.sa-move');
      (controls[delta < 0 ? 0 : 1].disabled ? grid.children[dest].querySelector('.sa-select') : controls[delta < 0 ? 0 : 1]).focus();
    }
    function redraw() {
      if (!photos.some(p => p.mediaId === cover)) cover = photos[0]?.mediaId || null;
      const added = photos.filter(p => !previous.has(p.mediaId)).length;
      total.textContent = photos.length + ' / ' + maxPhotos + ' 张照片' + (added ? ' · ' + added + ' 张待加入相册' : '');
      choose.disabled = upload.disabled = photos.length >= maxPhotos;
      grid.replaceChildren();
      for (const [index, p] of photos.entries()) {
        const row = node('li', 'sa-photo');
        row.dataset.mediaId = p.mediaId;
        const position = '第 ' + (index + 1) + ' 张照片';
        const frame = node('div', 'sa-frame');
        const img = photo(p.mediaId, position);
        img.title = p.caption || '';
        frame.append(img);
        const number = '#' + p.mediaId + (previous.has(p.mediaId) ? '' : ' · 待保存');
        frame.append(node('span', 'sa-photo-id', number));
        const caption = node('input');
        caption.placeholder = '添加照片说明';
        caption.setAttribute('aria-label', position + '说明');
        caption.value = p.caption || '';
        limitText(caption, '照片说明', 200);
        caption.oninput = () => { img.title = p.caption = caption.value; changed(); };
        const actions = node('div', 'sa-options');
        const pin = button('', () => {
          if (p.mediaId === cover) return;
          selectCover(p.mediaId);
          changed();
        }, 'sa-select');
        const remove = button('', () => {
          photos.splice(index, 1);
          redraw();
          changed();
          (grid.children[Math.min(index, photos.length - 1)]?.querySelector('.sa-select') || upload).focus();
        }, 'sa-remove', 'close');
        remove.title = '从相册移除，不删除原图';
        remove.setAttribute('aria-label', '移除' + position);
        frame.append(remove);
        actions.append(pin);
        for (const delta of [-1, 1]) {
          const arrow = button('', () => move(index, delta), 'sa-move', 'arrow');
          arrow.title = (delta < 0 ? '前移' : '后移') + position;
          arrow.setAttribute('aria-label', arrow.title);
          arrow.disabled = !photos[index + delta];
          actions.append(arrow);
        }
        row.append(frame, caption, actions);
        grid.append(row);
      }
      selectCover(cover);
      enableImageViewer(sheet, grid.querySelectorAll('img'));
    }
    async function uploadFiles(files) {
      if (!files.length) return;
      if (photos.length + files.length > maxPhotos) {
        flash('本相册还可添加 ' + (maxPhotos - photos.length) + ' 张照片，请减少选择。', { tone: 'error', signal });
        return;
      }
      await run(async () => {
        let added = 0;
        const errors = [];
        for (const [index, file] of files.entries()) {
          if (signal.aborted) return;
          status.textContent = '正在上传 ' + (index + 1) + ' / ' + files.length + ' · ' + file.name;
          try {
            const media = await uploadArticleImage(api, signal, file);
            photos.push({ mediaId: media.id, caption: '' });
            added++;
          } catch (error) {
            if (signal.aborted) return;
            errors.push(file.name + ' · ' + error.message);
            if (error.status === 401) break;
          }
        }
        if (added) { redraw(); changed(); }
        status.textContent = (added ? added + ' 张已上传到媒体库，保存后加入相册。' : '') + errors.join(' ');
        status.classList.toggle('st-error', !!errors.length);
        if (errors.length) flash('有照片未上传，请查看提示。', { tone: 'error', signal });
      });
    }
    async function submit() {
      if (!title.value.trim()) {
        flash('请先填写相册名称。', { tone: 'error', signal });
        title.focus();
        return;
      }
      const invalid = sheet.querySelector('input:invalid, textarea:invalid');
      if (invalid) { invalid.reportValidity(); return; }
      const newlyPublic = visibility.value === 'PUBLIC'
        ? photos.filter(p => saved?.visibility !== 'PUBLIC' || !previous.has(p.mediaId)) : [];
      if (newlyPublic.length && !await approval(newlyPublic, cover, signal)) return;
      await run(async () => {
        save.textContent = '保存中…';
        try {
          const body = { title: title.value.trim(), description: description.value.trim(), visibility: visibility.value,
            photos, coverMediaId: cover, version: saved?.version || 0, publishPhotoIds: newlyPublic.map(p => p.mediaId) };
          const result = await api(saved ? endpoint + '/' + saved.id : endpoint, { method: saved ? 'PUT' : 'POST', body, signal });
          if (signal.aborted) return;
          albums = [result, ...albums.filter(item => item.id !== result.id)];
          edit(result);
          flash('相册已保存', { detail: result.title + ' · ' + result.photoCount + ' 张照片', signal });
        } finally { save.textContent = '保存相册'; }
      });
    }
    async function erase() {
      const confirmed = await ask({ title: '删除相册？', message: '将删除《' + saved.title + '》和相册中的照片说明，原图会留在媒体库。此操作无法撤销。',
        tone: 'danger', confirmLabel: '确认删除', icon: 'image', signal });
      if (!confirmed) return;
      await run(async () => {
        await api(endpoint + '/' + saved.id + '?version=' + saved.version, { method: 'DELETE', signal });
        if (signal.aborted) return;
        albums = albums.filter(a => a.id !== saved.id);
        showList();
        flash('相册已删除', { signal });
      });
    }
    redraw();
    updateNote();
    window.scrollTo(0, 0);
    if (!saved) title.focus({ preventScroll: true });
  }
  const requested = query.get('id');
  const selected = requested && albums.find(a => String(a.id) === requested);
  if (selected) {
    await openAlbum(selected.id);
  } else {
    showList();
    if (requested) flash('该相册已不存在，已返回相册列表。', { tone: 'info', signal });
  }
}
