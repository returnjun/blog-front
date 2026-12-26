import { icon, node } from './catalog-elements.js';
import { articleMetadata, articlePath, seoSiteName } from './seo-meta.js';

const fields = {
  title: ['搜索标题', 120, '留空使用文章标题'],
  description: ['搜索描述', 300, '留空使用摘要或正文开头'],
  coverAlt: ['封面替代文字', 160, '简短描述封面画面']
};
const empty = { title: '', description: '', coverAlt: '', noIndex: false, version: 0 };
const keys = [...Object.keys(fields), 'noIndex'];

function button(label, click) {
  const control = node('button', 'st-btn', label);
  control.type = 'button';
  control.onclick = click;
  return control;
}

// SEO 使用独立版本。正文的保存、自动保存和版本合并都不能用旧表单覆盖 AI 刚写入的设置。
export function articleSeoEditor({ api, signal, record, article, onChange, onSave }) {
  const panel = node('details', 'sc-seo st-panel');
  const summary = node('summary');
  const status = node('span', 'st-status');
  summary.append(icon('search'), node('strong', '', '搜索展示（SEO）'), status);
  const group = node('fieldset', 'sc-seo-body');
  const inputs = node('div', 'sc-seo-fields');
  const preview = node('div', 'sc-seo-preview');
  const controls = {};
  const counters = {};
  for (const [key, [label, , placeholder]] of Object.entries(fields)) {
    const wrap = node('div', 'sc-field');
    const text = node('label', '', label);
    const counter = counters[key] = node('small');
    const input = controls[key] = node(key === 'description' ? 'textarea' : 'input');
    if (input instanceof HTMLTextAreaElement) input.rows = 3;
    input.placeholder = placeholder;
    text.htmlFor = input.id = 'sc-seo-' + key;
    counter.id = input.id + '-length';
    input.setAttribute('aria-describedby', counter.id);
    const head = node('div', 'sc-seo-label');
    head.append(text, counter);
    wrap.append(head, input);
    inputs.append(wrap);
  }
  const optOut = controls.noIndex = node('input');
  optOut.id = 'sc-seo-noIndex';
  optOut.type = 'checkbox';
  const check = node('label', 'sc-seo-opt');
  check.append(optOut, '请求搜索引擎不收录此页');
  const help = node('small', '', '默认允许收录。勾选后，已公开的页面仍可通过链接访问。');
  help.id = 'sc-seo-robots-help';
  optOut.setAttribute('aria-describedby', help.id);
  inputs.append(check, help);

  const card = node('div', 'sc-seo-card');
  const address = node('small');
  const title = node('strong');
  const description = node('p');
  const cover = node('small');
  const hint = node('small');
  const assistant = node('a', 'st-text-link', '用 AI 优化 ↗');
  assistant.target = '_blank';
  assistant.rel = 'noopener';
  card.append(address, title, description);
  preview.append(node('strong', '', '搜索结果预览'), card, cover, hint, assistant);

  const bar = node('div', 'sc-seo-bar');
  const loadButton = button('重新读取', load);
  const reset = button('恢复自动文案', () => {
    for (const key of Object.keys(fields)) controls[key].value = '';
    edited();
  });
  reset.title = '清空三个自定义文本，保留收录选择。保存后生效。';
  const saveButton = button('单独保存 SEO', onSave);
  saveButton.classList.add('st-primary');
  const note = node('small');
  const conflict = node('div', 'sc-seo-conflict');
  const feedback = node('p', 'st-error');
  feedback.setAttribute('role', 'alert');
  bar.append(note, loadButton, reset, saveButton);
  group.append(inputs, preview);
  panel.append(summary, group, feedback, conflict, bar);

  let base = record().id ? null : empty;
  let latest, loading = false, locked = false, siteName = seoSiteName();
  const endpoint = () => '/admin/articles/' + record().id + '/seo';
  // 单行输入框会吞掉 AI 文案中的换行。仅在实际编辑后才写回显示值。
  const displayText = (key, text) => text.replace(/\r\n?|\n/g, key === 'description' ? '\n' : ' ').trim();
  function values() {
    const result = { noIndex: optOut.checked };
    for (const key of Object.keys(fields)) {
      const value = controls[key].value.trim();
      result[key] = base && value === displayText(key, base[key]) ? base[key] : value;
    }
    return result;
  }
  const differs = (local, server) => keys.some(key => local[key] !== server[key]);
  const dirty = () => !!base && differs(values(), base);
  function fill(data) {
    for (const key of Object.keys(fields)) controls[key].value = displayText(key, data[key]);
    optOut.checked = data.noIndex;
  }
  function drawPreview() {
    if (!panel.open || !base || panel.hidden) return;
    const item = article();
    const meta = articleMetadata({ ...item, seo: values() }, siteName);
    address.textContent = item.slug ? location.origin + articlePath(item.slug) : '保存后生成文章网址';
    title.textContent = meta.title === siteName ? siteName : meta.title + ' · ' + siteName;
    description.textContent = meta.description;
    cover.textContent = item.coverMediaId ? '封面说明 · ' + meta.coverAlt : '选用封面后，替代文字才会生效。';
    hint.textContent = meta.noIndex ? '已选择不收录。上方仅供预览。'
      : '页面公开后才有机会被收录，实际展示由搜索引擎决定。';
  }
  function invalid() {
    let first;
    for (const [key, [, limit]] of Object.entries(fields)) {
      const length = [...controls[key].value.trim()].length;
      counters[key].textContent = length + ' / ' + limit;
      controls[key].setAttribute('aria-invalid', String(length > limit));
      if (length > limit) first ??= key;
    }
    return first;
  }
  function refresh(disabled = locked) {
    locked = disabled;
    const current = record();
    panel.hidden = !!current.deletedAt;
    if (panel.hidden) {
      panel.open = false;
      base = latest = null;
      conflict.replaceChildren();
      feedback.textContent = '';
      return;
    }
    if (!base && !loading && !feedback.textContent) return void load();
    const changed = dirty();
    const manual = Object.keys(fields).some(key => controls[key].value.trim());
    const ready = !!base && !loading;
    panel.dataset.ready = String(ready);
    group.hidden = !base;
    group.disabled = locked || !ready || !!latest;
    status.textContent = loading ? '正在读取…' : !base ? '读取失败' : latest ? '需要核对' :
      changed ? '未保存' : optOut.checked ? '不收录' : manual ? '自定义' : '自动';
    note.textContent = current.id ? '正文自动保存不包含 SEO。手动保存或发布时会一并提交。'
      : '新稿的 SEO 将在首次保存草稿或发布时提交。';
    assistant.hidden = loadButton.hidden = saveButton.hidden = !current.id;
    if (current.id) assistant.href = '/admin/ai?seoArticle=' + current.id;
    assistant.title = '在新标签页中使用已保存的文章。AI 修改后可点「重新读取」。';
    loadButton.disabled = locked || loading || changed;
    reset.disabled = group.disabled || !manual;
    saveButton.disabled = group.disabled || !changed;
    for (const button of conflict.querySelectorAll('button')) button.disabled = locked;
    invalid();
    drawPreview();
  }
  function edited() {
    feedback.textContent = '';
    refresh();
    onChange();
  }
  async function load() {
    if (loading || dirty()) return;
    loading = true;
    refresh();
    try {
      const data = await api(endpoint(), { signal });
      if (!signal.aborted && !record().deletedAt) {
        fill(data);
        base = data;
        feedback.textContent = '';
      }
    } catch (error) {
      if (!signal.aborted) feedback.textContent = 'SEO 读取失败。' + error.message;
    } finally {
      loading = false;
      if (!signal.aborted) refresh();
    }
  }
  function reconcile(remote) {
    latest = remote;
    const local = values();
    const merged = { ...remote };
    conflict.append(node('strong', '', 'SEO 已在其他地方更新，请核对服务器版本 ' + remote.version));
    for (const key of keys) {
      if (local[key] !== base[key]) merged[key] = local[key];
      if (local[key] === remote[key]) continue;
      const label = fields[key]?.[0] || '收录选择';
      const display = value => key === 'noIndex' ? (value ? '请求不收录' : '允许收录') : value || '自动';
      conflict.append(node('p', '', label + ' · 服务器为「' + display(remote[key]) + '」'));
    }
    function resolve(data) {
      base = latest;
      latest = null;
      conflict.replaceChildren();
      fill(data);
      edited();
    }
    conflict.append(node('small', '', '保留本页修改会合并服务器上你没改过的字段。核对后需再次保存。'),
      button('保留本页修改', () => resolve(merged)), button('采用服务器设置', () => resolve(remote)));
    refresh();
  }
  function validate() {
    const key = invalid();
    if (!key && !latest) return true;
    panel.open = true;
    if (key) {
      feedback.textContent = fields[key][0] + '最多 ' + fields[key][1] + ' 个字符。';
      controls[key].focus();
    } else conflict.scrollIntoView({ block: 'center' });
    return false;
  }
  async function save() {
    if (!dirty()) return true;
    if (!validate()) return false;
    const local = values();
    try {
      const data = await api(endpoint(), { method: 'PUT', body: { ...local, version: base.version }, signal });
      if (signal.aborted) return false;
      base = data;
      fill(data);
      feedback.textContent = '';
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      if (error.status === 409) {
        const remote = await api(endpoint(), { signal }).catch(() => null);
        if (signal.aborted) return false;
        if (remote) {
          if (!differs(local, remote)) {
            base = remote;
            feedback.textContent = '';
            return true;
          }
          reconcile(remote);
        }
      }
      if (!latest) feedback.textContent = 'SEO 未保存。' + error.message;
      panel.open = true;
      (latest ? conflict : feedback).scrollIntoView({ block: 'center' });
      return false;
    }
  }
  group.addEventListener('input', edited);
  panel.addEventListener('toggle', drawPreview);
  panel.addEventListener('toggle', async () => {
    if (!panel.open) return;
    const config = await api('/settings', { signal }).catch(() => null);
    if (!signal.aborted) {
      siteName = seoSiteName(config);
      drawPreview();
    }
  }, { once: true });
  return { panel, dirty, refresh, validate, save, drawPreview };
}
