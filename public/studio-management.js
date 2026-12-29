import { ask, flash } from './studio-feedback.js';
import { bindLengthCounter, validateLength } from './studio-text.js';
import { isFriendUrl } from './friend-links.js';
import { icon, node } from './catalog-elements.js';

const mediaPageSize = 20;
const uploadLimit = 25 * 1024 * 1024;
const friendLimits = { name: 60, description: 160, url: 1000 };
const mediaStatus = { READY: '已就绪', UPLOADING: '上传中', DELETING: '删除中' };
const settingFields = [
  ['site_name', '网站名称', 'text', 'home'],
  ['site_description', '网站简介', 'textarea', 'pen'],
  ['site_timezone', '站点时区', 'text', 'pin', '例如 Asia/Shanghai 或 UTC+08:00。'],
  ['page_size', '每页条数', 'number', 'grid', '访客目录每页显示 1 至 100 条。'],
  ['media_default_storage', '新文件默认存储', 'select', 'upload']
];

function button(label, action) {
  const element = node('button', 'st-btn', label);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}

function submit(label) {
  const element = node('button', 'st-btn st-primary', label);
  element.type = 'submit';
  return element;
}

function field(label, control, hint) {
  const wrapper = node('label', 'st-field mg-field');
  wrapper.append(node('span', 'mg-label', label), control);
  if (hint) wrapper.append(node('small', 'mg-hint', hint));
  return wrapper;
}

function input(name, value, type = 'text') {
  const control = node('input');
  control.name = name;
  control.type = type;
  control.value = value ?? '';
  return control;
}

function heading(title) {
  const header = node('header', 'st-head mg-heading');
  header.append(node('h1', '', title));
  return header;
}

function panel() {
  return node('section', 'st-panel mg-panel');
}

function guardChanges(ctx, state, changed) {
  ctx.onDirty?.(() => state.busy || changed());
  ctx.onLeave?.(() => {
    if (state.busy) {
      flash('请求正在处理，请稍后再离开。', { tone: 'info', signal: ctx.signal });
      return false;
    }
    const uploading = ctx.section === 'media';
    return !changed() || ask({
      title: uploading ? '放弃上传并离开？' : '放弃修改并离开？',
      message: uploading ? '选中的文件还没有上传，离开后需要重新选择。' : '此页还有未保存的修改，离开后这些修改会丢失。',
      confirmLabel: '放弃并离开', cancelLabel: '留在此页', tone: 'danger', signal: ctx.signal
    });
  });
}

function fileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function uploadField(form, file, upload, state) {
  const zone = node('label', 'mg-file-zone');
  const copy = node('span', 'mg-file-copy');
  const name = node('strong', 'mg-file-name');
  const status = node('span', 'mg-file-status');
  status.id = 'mg-file-status';
  file.setAttribute('aria-describedby', status.id);
  copy.setAttribute('role', 'status');
  copy.append(name, status);
  const pick = node('span', 'mg-label', '选择文件');
  zone.append(icon('upload'), copy, pick, file);
  const actions = node('div', 'mg-actions');
  const clear = button('清除选择', () => {
    file.value = '';
    sync();
    file.focus();
  });
  function sync() {
    state.clearError();
    const selected = file.files[0];
    const tooLarge = !!selected && selected.size > uploadLimit;
    name.textContent = selected?.name || '选择文件或拖到这里';
    status.textContent = selected
      ? fileSize(selected.size) + (tooLarge ? ' · 超出 25 MB，请更换文件' : ' · 待上传')
      : '每次一个文件，最大 25 MB';
    zone.toggleAttribute('data-selected', !!selected);
    zone.toggleAttribute('data-oversize', tooLarge);
    file.setAttribute('aria-invalid', String(tooLarge));
    pick.textContent = selected ? '更换文件' : '选择文件';
    file.setAttribute('aria-label', pick.textContent);
    clear.hidden = !selected;
    upload.disabled = !selected || tooLarge;
  }
  file.addEventListener('change', sync);
  file.addEventListener('dragenter', () => zone.classList.add('mg-dragging'));
  file.addEventListener('dragleave', () => zone.classList.remove('mg-dragging'));
  file.addEventListener('drop', event => {
    zone.classList.remove('mg-dragging');
    if (event.dataTransfer.files.length > 1) {
      event.preventDefault();
      state.message('每次只能上传一个文件。', true);
    }
  });
  const privacy = node('span', 'mg-privacy', '上传后仅站主可见');
  privacy.prepend(icon('lock'));
  actions.append(privacy, clear, upload);
  form.append(zone, actions);
  sync();
  return sync;
}

function mediaRow(item, state, toggle, remove) {
  const row = node('article', 'mg-media-row');
  const path = '/media/' + item.id;
  const ready = item.status === 'READY';
  const thumb = node('div', 'mg-thumb');
  const shortType = item.mime?.split('/')[1] || 'FILE';
  thumb.append(node('span', '', shortType === 'octet-stream' ? 'FILE' : shortType.toUpperCase()));
  if (ready && ['image/png','image/jpeg','image/gif','image/webp'].includes(item.mime)) {
    const img = node('img');
    img.loading = 'lazy';
    img.alt = '';
    img.addEventListener('error', () => img.remove(), { once: true });
    img.src = path;
    thumb.append(img);
  }
  const info = node('div', 'mg-item');
  info.append(node('h3', '', item.name), node('p', 'mg-meta',
    'ID ' + item.id + ' · ' + fileSize(item.size) + ' · ' + mediaStatus[item.status] + ' · ' + (item.visibility === 'PUBLIC' ? '公开' : '私密')));
  const actions = node('div', 'st-actions mg-actions');
  if (ready) {
    const open = node('a', 'st-btn', '打开文件');
    open.href = path;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    actions.append(open, button('复制地址', async () => {
      try { await navigator.clipboard.writeText(path); state.message('已复制 ' + path); }
      catch {
        if (state.signal.aborted) return;
        const address = input('mediaAddress', path);
        address.readOnly = true;
        address.addEventListener('focus', () => address.select());
        await ask({
          title: '复制文件地址', message: '浏览器未能自动复制，请选中下方地址手动复制。',
          content: field('文件地址', address), confirmLabel: '完成', signal: state.signal
        });
      }
    }), button(item.visibility === 'PUBLIC' ? '设为私密' : '设为公开', event => toggle(item, event.currentTarget)));
  }
  const del = button(item.status === 'DELETING' ? '重试删除' : '删除', event => remove(item, event.currentTarget));
  del.classList.add('mg-remove');
  actions.append(del);
  row.append(thumb, info, actions);
  return row;
}

async function media(ctx, state) {
  const endpoint = '/admin/media';
  const rawPage = Number(ctx.query.get('page'));
  const page = Number.isInteger(rawPage) && rawPage > 0 && rawPage <= 2147483647 ? rawPage : 1;
  const read = () => ctx.api(endpoint + '?page=' + page + '&size=' + mediaPageSize, { signal: ctx.signal });
  let pageData = await read();
  if (ctx.signal.aborted) return;
  const uploadPanel = panel();
  const list = panel();
  const form = node('form', 'mg-upload');
  const file = input('file', '', 'file');
  file.required = true;
  const uploadButton = submit('上传文件');
  const syncFile = uploadField(form, file, uploadButton, state);
  uploadPanel.append(node('h2', '', '上传媒体'), form);
  guardChanges(ctx, state, () => Boolean(file.files.length));
  const pageUrl = number => number === 1 ? '/admin/media' : '/admin/media?page=' + number;

  async function refresh() {
    try {
      const current = await read();
      if (ctx.signal.aborted) return;
      pageData = current;
      drawList();
    } catch (error) {
      if (ctx.signal.aborted) return;
      list.replaceChildren(node('p', 'st-error', '媒体清单暂时无法刷新。' + error.message),
        button('重新加载清单', () => state.run(refresh)));
    }
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const selected = file.files[0];
    if (!selected) return;
    if (selected.size > uploadLimit) {
      state.message('请重新选择 25 MB 以内的文件。', true);
      return;
    }
    const data = new FormData();
    data.append('file', selected);
    const ok = await state.run(async () => {
      const saved = await ctx.api(endpoint, { method: 'POST', body: data, signal: ctx.signal });
      form.reset();
      syncFile();
      if (page === 1) {
        state.message('已上传「' + saved.name + '」。');
        await refresh();
      }
    }, uploadButton, '上传中…');
    if (ok && !ctx.signal.aborted && page !== 1 && await ctx.go(pageUrl(1))) {
      flash('已上传「' + selected.name + '」。');
    }
  });
  async function toggle(item, trigger) {
    const makePrivate = item.visibility === 'PUBLIC';
    const visibility = makePrivate ? 'PRIVATE' : 'PUBLIC';
    if (!await ask({
      title: makePrivate ? '将文件设为私密？' : '公开这个文件？',
      message: makePrivate
        ? '只有你能查看「' + item.name + '」，访客在引用它的公开页面中也将看不到这个文件。'
        : '任何知道文件地址的人都能查看「' + item.name + '」，即使引用它的文章还没有发布。',
      confirmLabel: makePrivate ? '设为私密' : '确认公开', signal: ctx.signal
    })) return;
    state.run(async () => {
      const saved = await ctx.api(endpoint + '/' + item.id + '/visibility', { method: 'PUT', body: { visibility }, signal: ctx.signal });
      if (ctx.signal.aborted) return;
      pageData.items = pageData.items.map(row => row.id === saved.id ? saved : row);
      drawList();
      state.message('「' + saved.name + '」已设为' + (saved.visibility === 'PUBLIC' ? '公开' : '私密') + '。');
    }, trigger, '更新中…');
  }
  async function remove(item, trigger) {
    if (!await ask({
      title: '永久删除文件？', message: '文件「' + item.name + '」删除后无法恢复。',
      confirmLabel: '永久删除', tone: 'danger', signal: ctx.signal
    })) return;
    let previous = false;
    const ok = await state.run(async () => {
      await ctx.api(endpoint + '/' + item.id, { method: 'DELETE', signal: ctx.signal });
      if (ctx.signal.aborted) return;
      await refresh();
      previous = page > 1 && pageData.items.length === 0;
      if (!previous) state.message('已删除「' + item.name + '」。');
    }, trigger, '删除中…');
    if (ok && previous && !ctx.signal.aborted) {
      const moved = await ctx.go(pageUrl(page - 1));
      if (moved || !ctx.signal.aborted) flash('已删除「' + item.name + '」。');
    }
  }
  function drawList() {
    const { items, total } = pageData;
    const rows = node('div', 'mg-rows');
    for (const item of items) rows.append(mediaRow(item, state, toggle, remove));
    const last = Math.max(1, Math.ceil(total / mediaPageSize));
    list.replaceChildren(node('h2', '', '媒体清单（' + total + '）'),
      items.length ? rows : node('p', 'mg-empty', page === 1 ? '还没有上传文件。' : '这一页没有文件。'));
    if (last === 1 && page === 1) return;
    const nav = node('nav', 'mg-pager');
    nav.setAttribute('aria-label', '媒体分页');
    if (page > 1) nav.append(button('上一页', () => ctx.go(pageUrl(Math.min(last, page - 1)))));
    nav.append(node('span', '', '第 ' + page + ' 页 · 共 ' + last + ' 页'));
    if (page < last) nav.append(button('下一页', () => ctx.go(pageUrl(page + 1))));
    list.append(nav);
  }
  drawList();
  state.fields.replaceChildren(heading('媒体库'), uploadPanel, list);
}

async function friendLinks(ctx, state) {
  const endpoint = '/admin/friend-links';
  const { api, signal } = ctx;
  let items = await api(endpoint, { signal });
  if (signal.aborted) return;
  let changed = () => false;
  guardChanges(ctx, state, () => changed());

  function showList() {
    changed = () => false;
    const header = heading('友链管理');
    const add = button('添加友链', () => edit());
    add.classList.add('st-primary');
    header.append(add);
    const list = panel();
    state.fields.replaceChildren(header, list);
    if (!items.length) {
      list.classList.add('mg-friend-empty');
      const chat = node('a', 'st-text-link', '打开对话');
      chat.href = '/admin/ai';
      const hint = node('p', 'mg-hint', '你也可以');
      hint.append(chat, '，把朋友的网站名称和网址告诉 AI。');
      list.append(node('h2', '', '还没有友链'), node('p', '', '添加朋友的网站后，可以随时在首页显示或隐藏。'), hint);
      return;
    }
    const visible = items.filter(item => item.visible).length;
    const summary = node('div', 'st-head mg-friend-summary');
    summary.append(node('h2', '', '全部友链（' + items.length + '）'),
      node('span', 'mg-meta', '首页展示 ' + visible + ' 条 · 已隐藏 ' + (items.length - visible) + ' 条'));
    list.append(summary);
    for (const item of items) {
      const row = node('article', 'mg-friend-row');
      const info = node('div', 'mg-item');
      const title = node('div', 'st-actions');
      title.append(node('h3', '', item.name), node('span', 'st-status', item.visible ? '首页展示' : '已隐藏'),
        node('span', 'mg-meta', '#' + item.id + ' · 排序 ' + item.sortOrder));
      info.append(title);
      if (isFriendUrl(item.url)) {
        const site = node('a', 'mg-friend-url', item.url);
        site.href = item.url;
        site.target = '_blank';
        site.rel = 'noopener noreferrer';
        info.append(site);
      }
      if (item.description) info.append(node('p', 'mg-meta', item.description));
      const actions = node('div', 'mg-actions');
      const toggle = button(item.visible ? '隐藏' : '显示', () => {
        const { name, url, description, sortOrder, visible } = item;
        save(item, { name, url, description, sortOrder, visible: !visible }, toggle);
      });
      const del = button('删除', async () => {
        if (!await ask({
          title: '删除友链？', message: '将永久删除「' + item.name + '」的友链。如果只是暂时不想展示，可以选择隐藏。',
          confirmLabel: '确认删除', tone: 'danger', icon: 'link', signal
        })) return;
        await state.run(async () => {
          await api(endpoint + '/' + item.id + '?version=' + item.version, { method: 'DELETE', signal });
          if (signal.aborted) return;
          items = items.filter(other => other.id !== item.id);
          showList();
          state.message('已删除友链「' + item.name + '」。');
        }, del, '删除中…');
      });
      del.classList.add('mg-remove');
      actions.append(button('编辑', () => edit(item)), toggle, del);
      row.append(info, actions);
      list.append(row);
    }
  }

  function save(item, data, trigger) {
    return state.run(async () => {
      const saved = await api(item ? endpoint + '/' + item.id : endpoint, {
        method: item ? 'PUT' : 'POST', body: item ? { ...data, version: item.version } : data, signal
      });
      if (signal.aborted) return;
      items = items.filter(other => other.id !== saved.id);
      items.push(saved);
      items.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
      showList();
      state.message('「' + saved.name + '」' + (saved.visible ? '已在首页展示。' : '已隐藏。'));
    }, trigger);
  }

  function edit(item) {
    state.clearError();
    const box = panel();
    const form = node('form', 'mg-friend-form');
    const name = input('name', item?.name);
    const url = input('url', item?.url, 'url');
    name.required = url.required = true;
    url.placeholder = 'https://';
    url.spellcheck = false;
    const description = node('textarea');
    description.name = 'description';
    description.rows = 3;
    description.value = item?.description || '';
    const sortOrder = input('sortOrder', item?.sortOrder ?? 0, 'number');
    sortOrder.min = '0';
    sortOrder.max = '9999';
    sortOrder.required = true;
    const visible = input('visible', '', 'checkbox');
    visible.checked = item?.visible ?? true;
    const show = node('label', 'mg-friend-show');
    show.append(visible, '在首页展示');
    const actions = node('div', 'mg-actions');
    const submitLink = submit('保存友链');
    actions.append(button('取消', () => ctx.go(endpoint)), submitLink);
    const nameField = field('网站名称', name);
    const descriptionField = field('网站简介（选填）', description);
    bindLengthCounter(name, nameField.querySelector('.mg-label'), friendLimits.name);
    bindLengthCounter(description, descriptionField.querySelector('.mg-label'), friendLimits.description);
    // 预览沿用首页的首字和简介规则。只展示本地文本，不请求输入的网址。
    const preview = node('div', 'mg-friend-preview');
    const initialLetter = node('span', 'mg-initial');
    initialLetter.setAttribute('aria-hidden', 'true');
    const previewCopy = node('div', 'mg-friend-copy');
    const previewName = node('strong');
    const previewDetail = node('span');
    const caption = node('span', 'mg-meta');
    previewCopy.append(previewName, previewDetail);
    preview.append(initialLetter, previewCopy, caption);
    function syncPreview() {
      const title = name.value.trim();
      const address = url.value.trim();
      const host = isFriendUrl(address) ? new URL(address).hostname : '';
      if (title) initialLetter.textContent = String.fromCodePoint(title.codePointAt(0));
      else initialLetter.replaceChildren(icon('link'));
      previewName.textContent = title || '待填写网站名称';
      previewDetail.textContent = description.value.trim() || host || '未填写简介时显示域名';
      caption.textContent = visible.checked ? '首页预览' : '首页隐藏';
    }
    syncPreview();
    form.append(nameField, field('网站地址', url), descriptionField,
      field('排序', sortOrder, '0 到 9999，数字越小越靠前。'), show, preview, actions);
    const values = () => [name.value, url.value, description.value, sortOrder.value, visible.checked];
    const initial = values();
    changed = () => values().some((value, i) => value !== initial[i]);
    form.addEventListener('input', ({ target }) => {
      state.clearError();
      if (target === name) {
        validateLength(name, '网站名称', friendLimits.name);
        if (!name.value.trim()) name.setCustomValidity('请填写网站名称。');
      } else if (target === description) {
        validateLength(description, '网站简介', friendLimits.description);
      } else if (target === url && !validateLength(url, '网站地址', friendLimits.url) && !isFriendUrl(url.value.trim())) {
        url.setCustomValidity('请填写以 https:// 或 http:// 开头的完整网址，不能含账号和密码。');
      }
      target.setAttribute('aria-invalid', String(!target.validity.valid));
      syncPreview();
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      save(item, {
        name: name.value.trim(), url: url.value.trim(), description: description.value.trim(),
        sortOrder: sortOrder.valueAsNumber, visible: visible.checked
      }, submitLink);
    });
    box.append(form);
    state.fields.replaceChildren(heading(item ? '编辑友链' : '添加友链'), box);
    window.scrollTo(0, 0);
    name.focus({ preventScroll: true });
  }
  showList();
}

async function settings(ctx, state) {
  const endpoint = '/admin/settings';
  const [initial, providers] = await Promise.all([
    ctx.api(endpoint, { signal: ctx.signal }),
    ctx.api(endpoint + '/storage-providers', { signal: ctx.signal })
  ]);
  if (ctx.signal.aborted) return;
  const box = panel();
  const summary = node('div', 'st-head mg-setting-summary');
  const pending = node('span', 'mg-pending');
  pending.setAttribute('role', 'status');
  summary.append(node('h2', '', '网站配置'), pending);
  box.append(summary);
  const controls = new Map();
  let saved = initial;
  const original = key => String(saved[key] ?? '');
  const isChanged = key => controls.get(key).control.value !== original(key);
  guardChanges(ctx, state, () => [...controls.keys()].some(isChanged));
  function syncSettings() {
    let count = 0;
    for (const [key, { save, restore }] of controls) {
      const changed = isChanged(key);
      restore.hidden = !changed;
      save.classList.toggle('st-primary', changed);
      if (changed) count++;
    }
    const text = count ? count + ' 项待保存' : '逐项保存';
    if (pending.textContent !== text) pending.textContent = text;
  }
  for (const [key, title, type, symbol, hint] of settingFields) {
    const form = node('form', 'mg-setting');
    let control;
    if (type === 'select') {
      control = node('select');
      for (const [code, name] of Object.entries(providers)) control.add(new Option(name, code));
      if (saved[key] && !Object.hasOwn(providers, saved[key])) {
        const old = new Option(saved[key] + '（当前未启用）', saved[key]);
        old.disabled = true;
        control.add(old);
      }
    } else if (type === 'textarea') {
      control = node('textarea');
      control.rows = 2;
    } else {
      control = input(key, original(key), type);
    }
    control.name = key;
    control.id = 'mg-' + key;
    control.value = original(key);
    control.required = key !== 'site_description';
    if (type === 'number') {
      control.min = '1';
      control.max = '100';
      control.step = '1';
    }
    const label = node('label', 'mg-setting-label');
    label.htmlFor = control.id;
    label.append(icon(symbol), node('span', 'mg-label', title));
    const actions = node('div', 'mg-actions');
    const restore = button('还原', () => {
      control.value = original(key);
      state.clearError();
      syncSettings();
      control.focus();
    });
    restore.classList.add('mg-restore');
    restore.setAttribute('aria-label', '还原' + title);
    const save = submit('保存');
    save.setAttribute('aria-label', '保存' + title);
    controls.set(key, { control, save, restore });
    actions.append(restore, save);
    form.append(label, control, actions);
    if (hint) {
      const help = node('small', 'mg-hint', hint);
      help.id = control.id + '-hint';
      control.setAttribute('aria-describedby', help.id);
      form.append(help);
    }
    control.addEventListener('input', syncSettings);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!isChanged(key)) {
        state.clearError();
        flash(title + '没有变化。', { tone: 'info', signal: ctx.signal });
        return;
      }
      state.run(async () => {
        const keep = new Set([...controls.keys()].filter(other => other !== key && isChanged(other)));
        const value = type === 'number' ? Number(control.value) : control.value;
        const response = await ctx.api(endpoint + '/' + key, { method: 'PUT', body: { value }, signal: ctx.signal });
        if (ctx.signal.aborted) return;
        saved = response;
        for (const [other, { control }] of controls) if (!keep.has(other)) control.value = original(other);
        syncSettings();
        state.message('已保存' + title + '。');
      }, save);
    });
    box.append(form);
  }
  syncSettings();
  const head = heading('站点设置');
  const recovery = button('找回邮箱', () => ctx.openRecoveryEmail());
  recovery.id = 'settings-recovery-email';
  recovery.setAttribute('aria-haspopup', 'dialog');
  head.append(recovery);
  state.fields.replaceChildren(head, box);
}

export async function renderManagement(root, ctx) {
  const view = node('div', 'mg-view');
  view.dataset.section = ctx.section;
  const fields = node('fieldset', 'mg-controls');
  const notice = node('p', 'mg-notice');
  view.append(notice, fields);
  root.replaceChildren(view);
  const state = {
    busy: false, fields, signal: ctx.signal,
    clearError() {
      notice.textContent = '';
      notice.classList.remove('st-error');
    },
    message(text, error = false) {
      if (ctx.signal.aborted) return;
      // 成功时使用浮层，避免在长列表顶端插入提示挤动正在操作的行。
      notice.textContent = error ? text : '';
      notice.classList.toggle('st-error', error);
      flash(text, { tone: error ? 'error' : 'success', signal: ctx.signal });
    },
    async run(action, trigger, progress = '保存中…') {
      if (state.busy || ctx.signal.aborted) return false;
      state.busy = true;
      fields.disabled = true;
      const caption = trigger?.textContent;
      if (trigger) {
        trigger.setAttribute('aria-busy', 'true');
        trigger.textContent = progress;
      }
      try {
        await action();
        return true;
      } catch (error) {
        state.message(error.message, true);
        return false;
      } finally {
        if (trigger) {
          trigger.removeAttribute('aria-busy');
          trigger.textContent = caption;
        }
        state.busy = false;
        fields.disabled = false;
      }
    }
  };
  // 原生校验在 submit 之前拦截请求。一次只报告表单中第一个不合法的字段。
  fields.addEventListener('invalid', event => {
    const field = event.target;
    if (field !== field.form?.querySelector(':invalid:not(fieldset)')) return;
    const label = field.labels?.[0]?.querySelector('.mg-label')?.firstChild?.textContent || '输入内容';
    state.message('请检查「' + label + '」，' + field.validationMessage, true);
  }, true);
  fields.append(node('p', 'mg-hint', '正在读取…'));
  try {
    await ({ media, settings, 'friend-links': friendLinks })[ctx.section](ctx, state);
  } catch (error) {
    if (ctx.signal.aborted) return;
    state.message(error.message, true);
    fields.replaceChildren(button('重新读取', () => renderManagement(root, ctx)));
  }
}
