import { icon, node } from './catalog-elements.js';
import { ask, flash } from './studio-feedback.js';

function button(label, run, symbol, style = '') {
  const control = node('button', 'st-btn ' + style, label);
  control.type = 'button';
  if (symbol) control.prepend(icon(symbol));
  control.addEventListener('click', run);
  return control;
}

function trackField(label, value, update) {
  const input = node('input');
  input.type = 'text';
  input.placeholder = label;
  input.setAttribute('aria-label', label);
  input.value = value;
  input.maxLength = 160;
  input.addEventListener('input', () => update(input.value));
  return input;
}

export async function renderMusicStudio(root, { api, signal, onDirty, onLeave }) {
  let saved = await api('/admin/music', { signal });
  if (signal.aborted) return;
  let tracks;
  let files;
  let dirty = false;
  let busy = false;
  let previewId;
  const container = node('section', 'st-panel sc-list sm-music');
  const bar = node('header', 'sc-heading');
  const heading = node('div', 'sc-heading-name');
  const mark = icon('music');
  mark.setAttribute('class', 'sc-icon');
  heading.append(mark, node('h1', '', '背景音乐'));
  const save = button('保存歌单', savePlaylist, null, 'st-primary');
  bar.append(heading, save);
  const chooser = node('input');
  chooser.type = 'file';
  chooser.accept = '.mp3,.m4a,.wav,.flac,.ogg,.opus,.mp4,video/mp4';
  chooser.hidden = true;
  chooser.multiple = true;
  const upload = button('上传音乐', () => chooser.click(), 'upload');
  const zone = node('div', 'sm-drop');
  const note = node('div');
  note.append(node('strong', '', '把音乐或 MP4 拖到这里'),
    node('small', '', 'MP3、M4A、WAV、FLAC、OGG、MP4 · 每个文件最多 25\u00a0MB'),
    node('small', '', 'MP4 只提取第一条音轨，歌单中不会显示画面。'));
  zone.append(icon('music'), note, upload, chooser);
  const shelf = node('div', 'sm-shelf');
  const count = node('h2');
  const library = node('select');
  library.setAttribute('aria-label', '从媒体库添加');
  shelf.append(count, library);
  const hint = node('p', 'sm-hint', '保存后，勾选「公开」的歌曲可在博客播放，未勾选的设为私密。移出歌单会保留原文件和原有权限。');
  const status = node('p', 'sm-status');
  status.setAttribute('role', 'status');
  const list = node('ol', 'sm-list');
  const preview = node('div', 'sm-preview');
  const previewName = node('strong');
  const audio = node('audio');
  audio.controls = true;
  audio.preload = 'none';
  const close = button('关闭试听', stopPreview);
  preview.hidden = true;
  preview.append(previewName, audio, close);
  container.append(bar, zone, shelf, hint, status, preview, list);
  root.replaceChildren(container);

  function say(text, error = false, notice = error ? text : '') {
    if (signal.aborted) return;
    status.textContent = text;
    status.classList.toggle('st-error', error);
    if (notice) flash(notice, { tone: error ? 'error' : 'success', signal });
  }
  function setBusy(value) {
    busy = value;
    for (const control of container.querySelectorAll('input, button, select')) control.disabled = value;
    if (!value) draw();
  }
  function changed() {
    dirty = true;
    save.disabled = busy;
    say('有未保存的修改');
  }
  onDirty(() => dirty || busy);
  onLeave(() => {
    if (busy) {
      flash('正在处理音乐，请稍后再离开。', { tone: 'info', signal });
      return false;
    }
    return !dirty || ask({
      title: '放弃歌单修改？', message: '离开后将丢失未保存的歌单修改，已经上传的文件仍会保留在媒体库。',
      confirmLabel: '放弃并离开', cancelLabel: '继续编辑', tone: 'danger', signal
    });
  });
  function stopPreview() {
    previewId = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    preview.hidden = true;
  }
  signal.addEventListener('abort', stopPreview, { once: true });
  function listen(track) {
    preview.hidden = false;
    previewName.textContent = '试听 · ' + track.title;
    if (previewId !== track.mediaId) {
      previewId = track.mediaId;
      audio.src = '/media/' + previewId;
    }
    audio.play().catch(error => {
      if (error.name !== 'AbortError' && !signal.aborted) say('无法试听，请检查文件或浏览器的音频格式支持。', true);
    });
  }
  function reset() {
    files = new Map(saved.library.map(file => [file.mediaId, file]));
    tracks = saved.tracks.map(track => ({ ...track, visible: files.get(track.mediaId)?.visibility === 'PUBLIC' }));
    dirty = false;
    if (!busy) draw();
  }
  function move(index, offset) {
    const [track] = tracks.splice(index, 1);
    tracks.splice(index + offset, 0, track);
    changed();
    draw();
    list.children[index + offset].querySelector('input').focus({ preventScroll: true });
  }
  function remove(index) {
    if (previewId === tracks[index].mediaId) stopPreview();
    tracks.splice(index, 1);
    changed();
    draw();
  }
  function row(track, index) {
    const item = node('li', 'sm-track');
    const listenButton = button('', () => listen(track), 'play', 'sm-listen');
    listenButton.title = '试听';
    listenButton.setAttribute('aria-label', '试听第 ' + (index + 1) + ' 首');
    const name = trackField('曲名', track.title, title => {
      track.title = title;
      if (previewId === track.mediaId) previewName.textContent = '试听 · ' + title;
      changed();
    });
    const artist = trackField('音乐人（选填）', track.artist, text => {
      track.artist = text;
      changed();
    });
    const visible = node('label', 'sm-visible');
    const checkbox = node('input');
    checkbox.type = 'checkbox';
    checkbox.checked = track.visible;
    checkbox.addEventListener('change', () => {
      track.visible = checkbox.checked;
      changed();
      showCount();
    });
    visible.append(checkbox, '公开');
    const actions = node('div', 'sm-row-actions');
    const up = button('', () => move(index, -1), 'chevron', 'sm-up');
    const down = button('', () => move(index, 1), 'chevron', 'sm-down');
    up.disabled = index === 0;
    down.disabled = index === tracks.length - 1;
    up.title = '上移';
    down.title = '下移';
    up.setAttribute('aria-label', '上移');
    down.setAttribute('aria-label', '下移');
    actions.append(up, down, button('移出', () => remove(index), null, 'sm-remove'));
    item.append(listenButton, name, artist, visible, actions);
    return item;
  }
  function showCount() {
    count.textContent = '电台歌单';
    count.append(node('small', '', tracks.length + ' 首 · 公开 ' + tracks.filter(t => t.visible).length + ' 首'));
  }
  function draw() {
    showCount();
    save.disabled = !dirty || busy;
    library.replaceChildren(new Option('从媒体库添加', ''));
    const chosen = new Set(tracks.map(track => track.mediaId));
    for (const file of files.values()) {
      if (chosen.has(file.mediaId)) continue;
      const label = file.mime === 'video/mp4' ? '提取音轨 · ' + file.name : file.name;
      library.add(new Option(label, file.mediaId));
    }
    library.disabled = busy || tracks.length >= 200 || library.options.length === 1;
    list.replaceChildren(...tracks.map(row));
    if (!tracks.length) list.append(node('li', 'sm-empty', '歌单还是空的，上传第一首音乐吧。'));
  }
  function add(file, visible) {
    const title = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 160);
    tracks.push({ mediaId: file.mediaId, title, artist: '', visible });
    changed();
  }
  library.addEventListener('change', () => {
    const file = files.get(Number(library.value));
    if (!file || busy) return;
    if (file.mime === 'video/mp4') return importFiles([file]);
    add(file, file.visibility === 'PUBLIC');
    draw();
  });
  async function importFiles(selection) {
    if (busy || !selection.length) return;
    if (selection.length + tracks.length > 200) return say('歌单最多 200 首。', true);
    setBusy(true);
    upload.setAttribute('aria-busy', 'true');
    const errors = [];
    let added = 0;
    let extracted = 0;
    try {
      for (const file of selection) {
        if (signal.aborted) return;
        const video = file.mime === 'video/mp4' || /\.mp4$/i.test(file.name);
        say((video ? '正在提取音轨 · ' : '正在上传 ') + file.name);
        try {
          let path = '/admin/music/upload';
          let body;
          if (file.mediaId) {
            path = '/admin/music/extract/' + file.mediaId;
          } else {
            if (!file.size || file.size > 25 * 1024 * 1024) throw new Error('请选择非空且不超过 25 MB 的文件');
            body = new FormData();
            body.append('file', file);
          }
          const uploaded = await api(path, { method: 'POST', body, signal });
          const entry = { mediaId: uploaded.id, name: uploaded.name, visibility: uploaded.visibility, mime: uploaded.mime };
          files.set(entry.mediaId, entry);
          add(entry, true);
          added++;
          if (video && uploaded.mime === 'audio/mp4') extracted++;
        } catch (error) {
          errors.push(file.name + ' · ' + error.message);
          if (error.status === 401) break;
        }
      }
      const detail = extracted ? '，其中 ' + extracted + ' 首已提取为纯音频' : '';
      const message = added ? '已添加 ' + added + ' 首' + detail + '，保存歌单后生效。' : '';
      say([message, ...errors].join(' '), errors.length > 0,
        errors.length > 1 ? errors.length + ' 个文件导入失败，请查看歌单上方的说明。' : errors[0] || message);
    } finally {
      upload.removeAttribute('aria-busy');
      setBusy(false);
    }
  }
  chooser.addEventListener('change', () => {
    const selected = Array.from(chooser.files);
    chooser.value = '';
    importFiles(selected);
  });
  zone.addEventListener('dragover', event => {
    event.preventDefault();
    if (!busy) zone.classList.add('sm-dragging');
  });
  zone.addEventListener('dragleave', event => {
    if (!zone.contains(event.relatedTarget)) zone.classList.remove('sm-dragging');
  });
  zone.addEventListener('drop', event => {
    event.preventDefault();
    zone.classList.remove('sm-dragging');
    importFiles(Array.from(event.dataTransfer.files));
  });
  function confirmPermissions(changes) {
    const details = node('div', 'sf-playlist');
    for (const [value, label] of [['PUBLIC', '公开'], ['PRIVATE', '设为私密']]) {
      const affected = tracks.filter(track => changes[track.mediaId] === value);
      if (!affected.length) continue;
      details.append(node('strong', '', label + ' · ' + affected.length + ' 首'));
      const list = node('ul');
      for (const track of affected) list.append(node('li', '', track.title + ' · #' + track.mediaId));
      details.append(list);
    }
    return ask({
      title: '确认歌单文件权限？', message: '公开的歌曲可在博客播放，知道文件地址的人也能听。设为私密后，访客在其他页面也无法播放这些文件。',
      content: details, confirmLabel: '确认并保存', cancelLabel: '继续编辑', signal, icon: 'music'
    });
  }
  async function savePlaylist() {
    if (busy || !dirty) return;
    const missing = tracks.findIndex(track => !track.title.trim());
    if (missing >= 0) {
      list.children[missing].querySelector('input').focus();
      return say('请填写曲名。', true);
    }
    const visibilityChanges = {};
    const songs = tracks.map(({ mediaId, title, artist, visible }) => {
      const visibility = visible ? 'PUBLIC' : 'PRIVATE';
      if (files.get(mediaId)?.visibility !== visibility) visibilityChanges[mediaId] = visibility;
      return { mediaId, title, artist };
    });
    if (Object.keys(visibilityChanges).length && !await confirmPermissions(visibilityChanges)) return;
    if (signal.aborted) return;
    setBusy(true);
    try {
      save.setAttribute('aria-busy', 'true');
      save.textContent = '保存中…';
      say('正在保存歌单…');
      saved = await api('/admin/music', { method: 'PUT', body: { version: saved.version, tracks: songs, visibilityChanges }, signal });
      if (signal.aborted) return;
      reset();
      say('歌单已保存。', false, '歌单已保存，共 ' + tracks.length + ' 首。');
      try { localStorage.setItem('kasukabe:music-revision', String(Date.now())); } catch { /* Other tabs refresh on focus. */ }
    } catch (error) {
      if (!signal.aborted) say(error.message, true);
    } finally {
      save.removeAttribute('aria-busy');
      save.textContent = '保存歌单';
      setBusy(false);
    }
  }
  reset();
}
