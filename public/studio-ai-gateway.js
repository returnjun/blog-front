import { action, element } from './discussion-ui.js';

const path = '/admin/ai/gateway';
const protocols = {
  OPENAI: ['OpenAI 兼容', 'http://127.0.0.1:8899/v1/chat/completions'],
  ANTHROPIC: ['Anthropic', 'https://api.anthropic.com/v1/messages'],
  OLLAMA: ['Ollama', 'http://127.0.0.1:11434/api/chat']
};

function switchProtocol(value, protocol) {
  // Keep the proxy prefix and host, replace only known protocol suffixes.
  const suffix = new URL(protocols[protocol][1]).pathname;
  const match = value.trim().match(/^(https?:\/\/[^/?#]+)(\/[^?#]*)$/i);
  if (!match) return value;
  return match[1] + match[2].replace(/\/(?:(?:v1\/)?(?:chat\/completions|messages)|(?:api\/)?chat|v1|api)\/?$/, suffix);
}

function input(name, type = 'text') {
  const node = element('input');
  node.name = name;
  node.type = type;
  node.autocomplete = type === 'password' ? 'new-password' : 'off';
  node.spellcheck = false;
  node.autocapitalize = 'none';
  return node;
}

function field(text, control) {
  const label = element('label', text, 'st-field');
  label.append(control);
  return label;
}

function check(text, control) {
  const label = element('label', null, 'ai-gateway-check');
  label.append(control, text);
  return label;
}

export function gatewaySettings({ api, signal, icon, iconButton, saved }) {
  const button = action('', open, 'ai-gateway-open');
  button.append(icon('settings'), element('span', '模型设置'));
  button.title = '模型设置';
  button.setAttribute('aria-label', '模型设置');
  button.setAttribute('aria-haspopup', 'dialog');
  const dialog = element('dialog', null, 'ai-gateway');
  const head = element('div', null, 'dialog-head');
  const heading = element('h2', null);
  heading.id = 'ai-gateway-heading';
  heading.append(icon('settings'), '模型设置');
  dialog.setAttribute('aria-labelledby', heading.id);
  const dismiss = iconButton('close', '关闭模型设置', close, 'dialog-close');
  head.append(heading, dismiss);

  const fields = element('fieldset', null, 'ai-gateway-fields');
  const protocol = element('select');
  protocol.name = 'protocol';
  for (const [id, [label]] of Object.entries(protocols)) protocol.add(new Option(label, id));
  const endpoint = input('endpoint', 'url');
  endpoint.maxLength = 2048;
  const target = element('div', null, 'ai-gateway-target');
  target.append(field('模型协议', protocol), field('连接地址', endpoint));
  const targetHint = element('small', '可填服务根地址或完整请求地址，公网连接请使用 HTTPS。');
  targetHint.id = 'ai-gateway-target-hint';
  endpoint.setAttribute('aria-describedby', targetHint.id);
  const connection = element('div');
  connection.append(target, targetHint);
  const apiKey = input('apiKey', 'password');
  apiKey.maxLength = 4096;
  const clearApiKey = input('clearApiKey', 'checkbox');
  const keyRow = element('div', null, 'ai-gateway-row');
  keyRow.append(field('API Key', apiKey), check('使用无密钥连接', clearApiKey));
  const keyHint = element('small');
  keyHint.id = 'ai-gateway-key-hint';
  apiKey.setAttribute('aria-describedby', keyHint.id);
  clearApiKey.setAttribute('aria-describedby', keyHint.id);
  const credentials = element('div');
  credentials.append(keyRow, keyHint);

  const defaultModel = input('defaultModel');
  defaultModel.placeholder = '输入模型 ID，或从列表选择';
  defaultModel.maxLength = 200;
  const fetchModels = action('获取模型', () => request('models'), 'st-btn');
  const choice = element('div', null, 'ai-gateway-row');
  choice.append(field('默认模型', defaultModel), fetchModels);
  const catalogue = element('div', null, 'ai-gateway-catalogue');
  const search = input('query', 'search');
  search.placeholder = '搜索可用模型';
  search.setAttribute('aria-label', search.placeholder);
  const results = element('select');
  results.setAttribute('aria-label', '可用模型');
  results.size = 4;
  const count = element('small');
  count.setAttribute('role', 'status');
  catalogue.append(search, count, results);
  const followLast = input('followLast', 'checkbox');
  followLast.className = 'postal-switch';
  const rule = element('div', null, 'ai-gateway-rule');
  const ruleHint = element('small');
  ruleHint.setAttribute('aria-live', 'polite');
  rule.append(check('跟随上次使用的模型', followLast), ruleHint);
  function group(title, ...controls) {
    const section = element('section', null, 'ai-gateway-group');
    section.append(element('h3', title), ...controls);
    return section;
  }
  fields.append(group('服务连接', connection, credentials), group('模型偏好', choice, catalogue, rule));

  const status = element('p', null, 'ai-gateway-status');
  status.setAttribute('role', 'status');
  const retry = action('重新读取设置', () => request('read'), 'ai-text-button');
  const footer = element('div', null, 'ai-gateway-actions');
  const test = action('测试连接', () => request('test'), 'st-btn');
  const cancel = action('取消', close, 'st-btn');
  const save = action('保存设置', () => request('save'), 'st-btn st-primary');
  footer.append(test, cancel, save);
  const bottom = element('div', null, 'ai-gateway-bottom');
  bottom.append(status, retry, footer);
  dialog.append(head, fields, bottom);

  let config, active, models = [];
  const saving = () => active?.kind === 'save';
  const sameTarget = () => config?.protocol === protocol.value && config.endpoint === endpoint.value.trim();
  const canReuseKey = () => config?.hasApiKey && sameTarget();

  function report(message, state = '') {
    status.textContent = message || '测试会向所选模型发送一条简短消息，可能产生少量费用。';
    status.dataset.state = state;
  }
  function controls() {
    fields.disabled = test.disabled = save.disabled = !config || !!active;
    dismiss.disabled = cancel.disabled = saving();
    retry.hidden = !!active || !!config;
    dialog.setAttribute('aria-busy', String(!!active));
  }
  function hints() {
    endpoint.placeholder = protocols[protocol.value][1];
    targetHint.classList.toggle('ai-gateway-warning', !sameTarget());
    keyHint.classList.toggle('ai-gateway-warning', !!(clearApiKey.checked && config?.hasApiKey));
    targetHint.textContent = sameTarget() ? '可填服务根地址或完整请求地址，公网连接请使用 HTTPS。'
      : '保存后，继续旧对话或重试时，相关消息和附件也会发给新服务。请确认你信任这个地址。';
    apiKey.disabled = clearApiKey.checked;
    apiKey.placeholder = clearApiKey.checked ? '不发送密钥' : canReuseKey() ? '已设置，留空沿用' : '输入新密钥';
    keyHint.textContent = clearApiKey.checked ? (config?.hasApiKey ? '保存后会清空当前连接的密钥。以后如需使用，请重新填写。' : '此连接无需密钥。')
      : canReuseKey() ? '已保存的密钥不会显示。输入新密钥可替换。'
      : '更换地址或协议后，请重新填写密钥，或选择无密钥连接。';
    ruleHint.textContent = followLast.checked ? '上次使用的模型不可用时，将使用默认模型。'
      : config?.followLast && defaultModel.value.trim() !== config.defaultModel ? '已固定新模型。如需继续跟随上次使用的模型，请重新勾选。'
      : '固定使用默认模型。临时切换仅对一条消息生效。';
  }
  function modelEdited() {
    if (defaultModel.value.trim() !== config.defaultModel) followLast.checked = false;
    hints();
    report();
  }
  function resetModels() {
    models = [];
    catalogue.hidden = true;
    search.value = '';
    results.replaceChildren();
    fetchModels.textContent = '获取模型';
  }
  function filter() {
    const term = search.value.trim().toLowerCase();
    const filtered = models.filter(name => name.toLowerCase().includes(term));
    count.textContent = filtered.length ? filtered.length + ' / ' + models.length + ' 个模型' : '没有匹配的模型';
    results.hidden = !filtered.length;
    results.replaceChildren(...filtered.map(name => new Option(name, name)));
    results.value = defaultModel.value.trim();
  }
  search.addEventListener('input', filter);
  results.addEventListener('change', () => {
    if (!results.value) return;
    defaultModel.value = results.value;
    modelEdited();
  });
  fields.addEventListener('input', event => {
    const control = event.target;
    if (control === search || control === results) return;
    // Never carry a replacement credential over to a different destination.
    if (control === endpoint || control === protocol) {
      if (control === protocol) endpoint.value = switchProtocol(endpoint.value, protocol.value);
      apiKey.value = '';
      clearApiKey.checked = false;
    }
    if (clearApiKey.checked) apiKey.value = '';
    if ([endpoint, protocol, apiKey, clearApiKey].includes(control)) resetModels();
    if (control === defaultModel) {
      results.value = defaultModel.value.trim();
      modelEdited();
      return;
    }
    hints();
    report();
  });

  function readBody(kind) {
    const url = endpoint.value.trim();
    const model = defaultModel.value.trim();
    const key = clearApiKey.checked ? '' : apiKey.value.trim();
    function invalid(control, message) {
      report(message, 'error');
      control.focus();
    }
    if (!url || !endpoint.validity.valid || !/^https?:\/\//i.test(url))
      return invalid(endpoint, '请输入完整的 HTTP 或 HTTPS 连接地址。');
    let targetUrl;
    try { targetUrl = new URL(url); }
    catch { return invalid(endpoint, '请填写有效的模型接口地址。'); }
    if (targetUrl.username || targetUrl.password || /[?#]/.test(url))
      return invalid(endpoint, '请移除连接地址中的账号、密码、查询参数和锚点。');
    if (!key && !clearApiKey.checked && !canReuseKey())
      return invalid(apiKey, '请填写当前连接的密钥，或勾选「使用无密钥连接」。');
    if (!model && kind !== 'models') return invalid(defaultModel, '请填写默认模型，或先获取模型并选择一个。');
    return { endpoint: url, protocol: protocol.value, apiKey: key, clearApiKey: clearApiKey.checked,
      defaultModel: model, followLast: followLast.checked, version: config.version };
  }
  function populate(data) {
    if (!data || !Object.hasOwn(protocols, data.protocol) || data.version == null) throw new Error('读取的模型设置不完整。');
    config = data;
    protocol.value = data.protocol;
    endpoint.value = data.endpoint || '';
    defaultModel.value = data.defaultModel || '';
    followLast.checked = data.followLast !== false;
    // Unauthenticated access must be an explicit choice on a new connection.
    clearApiKey.checked = !data.hasApiKey && data.version > 0;
    hints();
    report();
  }
  async function request(kind) {
    if (active || !dialog.open || signal.aborted) return;
    const body = kind === 'read' ? undefined : readBody(kind);
    if (kind !== 'read' && !body) return;
    if (kind === 'read' || kind === 'models') resetModels();
    const controller = new AbortController();
    active = { kind, controller };
    controls();
    report({ read: '正在读取设置…', models: '正在获取模型…', test: '正在测试连接…', save: '正在保存设置…' }[kind]);
    try {
      const route = kind === 'read' || kind === 'save' ? path : path + '/' + kind;
      const method = kind === 'read' ? 'GET' : kind === 'save' ? 'PUT' : 'POST';
      const data = await api(route, { signal: controller.signal, method, body });
      if (controller.signal.aborted) return;
      if (kind === 'read') populate(data);
      if (kind === 'save') {
        close();
        saved(data);
      }
      if (kind === 'test') report('连接成功 · ' + data.model + ' · ' + data.latencyMs + ' ms', 'success');
      if (kind === 'models') {
        models = [...new Set(data.models.filter(name => typeof name === 'string' && name.trim()))];
        fetchModels.textContent = '刷新列表';
        catalogue.hidden = !models.length;
        if (models.length) {
          filter();
          report('共获取 ' + models.length + ' 个模型。选择一项即可填入默认模型。', 'success');
        } else report('网关没有返回模型，可手动填写模型 ID。');
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401) { close(); return; }
      if (error.status === 409 && config && !/排队|生成/.test(error.message)) {
        // Saving during a conversation also returns 409. Preserve the form for a retry in that case.
        const current = await api(path, { signal: controller.signal }).catch(() => null);
        if (controller.signal.aborted) return;
        if (current && current.version !== config.version) {
          apiKey.value = '';
          config = null;
          resetModels();
        }
      }
      report(error.message || '请求失败，请稍后再试。', 'error');
    } finally {
      if (active?.controller === controller) {
        active = null;
        controls();
        if (kind === 'models' && models.length) search.focus();
      }
    }
  }
  function close() {
    active?.controller.abort();
    active = config = null;
    apiKey.value = endpoint.value = defaultModel.value = '';
    resetModels();
    dialog.close();
  }
  function open() {
    if (dialog.open || signal.aborted) return;
    resetModels();
    controls();
    dialog.showModal();
    void request('read');
  }
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (!saving()) close();
  });
  signal.addEventListener('abort', close, { once: true });
  return { button, dialog, saving };
}
