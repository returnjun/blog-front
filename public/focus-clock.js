import { crumb, icon, link, node } from './catalog-elements.js';

const key = 'kasukabe:focus-clock';
const labels = { focus: '专注', short: '短休息', long: '长休息' };
const modes = Object.keys(labels);
const minute = 60_000;

export function initialClock() {
  return {
    durations: { focus: 25, short: 5, long: 15 }, mode: 'focus',
    deadline: 0, paused: 0, finished: 0, stats: { day: '', count: 0, minutes: 0 }
  };
}

function validDurations(values) {
  return modes.every(mode => Number.isInteger(values?.[mode]) && values[mode] >= 1 && values[mode] <= 90);
}

export function parseClock(raw) {
  let data;
  try { data = JSON.parse(raw); } catch { return initialClock(); }
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  if (!validDurations(data?.durations) || !modes.includes(data.mode) ||
      ![data.deadline, data.paused, data.finished, data.stats?.count, data.stats?.minutes].every(valid) ||
      typeof data.stats.day !== 'string' || data.paused > data.durations[data.mode] * minute ||
      [data.deadline, data.paused, data.finished].filter(Boolean).length > 1) return initialClock();
  return data;
}

export function todayStats(clock, now) {
  const date = new Date(now);
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');
  return clock.stats.day === day ? clock.stats : { day, count: 0, minutes: 0 };
}

export function remainingMs(clock, now) {
  const duration = clock.durations[clock.mode] * minute;
  return clock.deadline ? Math.max(0, Math.min(duration, clock.deadline - now)) : clock.paused || duration;
}

// Only a running clock can finish. Credit the actual deadline even when a sleeping tab wakes the next day.
export function advanceClock(clock, action, now) {
  const { deadline, paused, mode } = clock;
  if (deadline && now >= deadline) {
    const stats = todayStats(clock, deadline);
    if (mode !== 'focus') return { ...clock, mode: 'focus', deadline: 0, finished: deadline };
    const count = stats.count + 1;
    return {
      ...clock, deadline: 0, finished: deadline, mode: count % 4 === 0 ? 'long' : 'short',
      stats: { day: stats.day, count, minutes: stats.minutes + clock.durations.focus }
    };
  }
  if (action === 'start' && !deadline)
    return { ...clock, deadline: now + remainingMs(clock, now), paused: 0, finished: 0 };
  if (action === 'pause' && deadline)
    return { ...clock, deadline: 0, paused: remainingMs(clock, now) };
  if (action === 'reset') return { ...clock, deadline: 0, paused: 0, finished: 0 };
  if (deadline || paused) return clock;
  if (modes.includes(action)) return { ...clock, mode: action, finished: 0 };
  if (validDurations(action)) return { ...clock, durations: action };
  return clock;
}

function displayTime(milliseconds) {
  const seconds = Math.ceil(milliseconds / 1000);
  return [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
}

// One opt-in chime per tab. The audio context is opened only by a user gesture.
let sound;
function ring() {
  if (sound?.state !== 'running') return;
  for (const [delay, frequency] of [[0, 659], [.22, 880]]) {
    const at = sound.currentTime + delay;
    const note = sound.createOscillator();
    const envelope = sound.createGain();
    note.frequency.value = frequency;
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(.12, at + .02);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + .8);
    note.connect(envelope).connect(sound.destination);
    note.start(at);
    note.stop(at + .81);
  }
}

// Keep a single clock across SPA navigation. Only commands and completed intervals write storage.
let current = initialClock();
let persistent = true;
let timer;
const views = new Set();

function readClock() {
  if (persistent) {
    try { return parseClock(localStorage.getItem(key)); }
    catch { persistent = false; }
  }
  return current;
}

function paint() {
  clearTimeout(timer);
  const now = Date.now();
  if (current.deadline && current.deadline <= now) {
    dispatch('tick');
    return;
  }
  const left = remainingMs(current, now);
  for (const view of views) view(current, now, displayTime(left));
  if (current.deadline) timer = setTimeout(paint, left % 1000 || 1000);
  else if (current.finished <= now && current.finished + minute > now) timer = setTimeout(paint, current.finished + minute - now);
  else if (views.size > 1) {
    const midnight = new Date(now);
    timer = setTimeout(paint, midnight.setHours(24, 0, 0, 0) - now);
  }
}

async function dispatch(action) {
  const expected = current;
  function update() {
    const saved = readClock();
    const now = Date.now();
    // A command meant for a previous interval must not reset a newly started one.
    const stale = expected.deadline !== saved.deadline || expected.paused !== saved.paused || expected.mode !== saved.mode;
    const next = advanceClock(saved, stale ? 'tick' : action, now);
    if (next !== saved && persistent) {
      try { localStorage.setItem(key, JSON.stringify(next)); }
      catch { persistent = false; }
    }
    if (current.deadline && next.finished === current.deadline && now - next.finished < 10_000) ring();
    current = next;
    paint();
  }
  // Re-read inside the lock so two tabs waking at once can't double-count a round.
  if (persistent) {
    try {
      if (navigator.locks) {
        await navigator.locks.request(key, update);
        return;
      }
    } catch (error) {
      if (error.name !== 'SecurityError') throw error;
      // Some private contexts expose Web Locks but reject requests.
    }
  }
  update();
}

export function mountFocusIndicator(container) {
  const back = link('', '/tools/focus');
  const state = node('span');
  state.setAttribute('role', 'status');
  const time = node('strong');
  const progress = node('progress');
  progress.setAttribute('aria-label', '本轮进度');
  back.append(state, time, progress, node('span', '', '返回专注钟'), icon('arrow'));
  container.append(back);
  views.add((clock, now, value) => {
    const done = clock.finished <= now && clock.finished + minute > now;
    container.hidden = /^\/tools\/focus\/?$/.test(location.pathname) || !(clock.deadline || clock.paused || done);
    if (container.hidden) return;
    const label = done ? (clock.mode === 'focus' ? '休息结束' : '专注完成') :
      labels[clock.mode] + (clock.paused ? '已暂停' : '中');
    if (state.textContent !== label) {
      state.textContent = label;
      container.toggleAttribute('data-paused', !!clock.paused);
      back.title = label + ' · 返回专注钟';
    }
    time.textContent = done ? '' : value;
    progress.value = done ? 1 : 1 - remainingMs(clock, now) / (clock.durations[clock.mode] * minute);
  });
  const sync = () => dispatch('tick');
  window.addEventListener('storage', event => { if (!event.key || event.key === key) sync(); });
  window.addEventListener('pageshow', sync);
  window.addEventListener('kasukabe:route', paint);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  sync();
}

function mountDurations(form) {
  const fields = form.querySelector('.focus-durations');
  const setters = modes.map(mode => {
    const row = node('div', 'focus-duration');
    const label = node('label', '', labels[mode]);
    const controls = node('div', 'focus-stepper');
    const input = node('input');
    Object.assign(input, { name: mode, type: 'number', inputMode: 'numeric', min: 1, max: 90, required: true });
    label.htmlFor = input.id = 'duration-' + mode;
    const minus = node('button', '', '−');
    const plus = node('button', '', '+');
    minus.type = plus.type = 'button';
    minus.setAttribute('aria-label', labels[mode] + '减少一分钟');
    plus.setAttribute('aria-label', labels[mode] + '增加一分钟');
    function sync() {
      minus.disabled = input.valueAsNumber <= Number(input.min);
      plus.disabled = input.valueAsNumber >= Number(input.max);
    }
    function step(direction) {
      if (!input.value) input.value = input.min;
      else input.stepUp(direction);
      sync();
    }
    input.addEventListener('input', sync);
    minus.addEventListener('click', () => step(-1));
    plus.addEventListener('click', () => step(1));
    controls.append(minus, input, node('span', '', '分钟'), plus);
    row.append(label, controls);
    fields.append(row);
    return durations => {
      input.value = durations[mode];
      sync();
    };
  });
  const fill = durations => setters.forEach(set => set(durations));
  form.querySelector('.focus-defaults').addEventListener('click', () => fill(initialClock().durations));
  return fill;
}

export function renderFocusClock(main, signal) {
  document.title = '番茄专注钟 · 春日部邮局';
  const page = node('div', 'wrap focus-page');
  page.innerHTML = `
    <section class="paper-panel focus-paper" aria-labelledby="focus-title">
      <header>
        <h1 id="focus-title">番茄专注钟</h1>
        <button class="focus-settings" type="button" aria-haspopup="dialog">调整时长</button>
      </header>
      <div class="focus-body">
        <div class="focus-desk">
          <div class="focus-modes" role="group" aria-label="选择计时模式"></div>
          <div class="focus-tomato">
            <span class="focus-time" role="timer" aria-label="剩余时间"></span>
          </div>
          <div class="focus-buttons">
            <button class="primary focus-toggle" type="button"></button>
            <button class="focus-reset" type="button">重置</button>
          </div>
          <p class="focus-message" role="status"></p>
        </div>
        <aside class="focus-report">
          <h2>今日专注</h2>
          <div class="focus-totals"><span><b class="focus-count"></b> 轮</span><span><b class="focus-minutes"></b> 分钟</span></div>
          <div class="focus-stamps" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
          <p class="focus-next"></p>
          <div class="focus-extras">
            <label><input type="checkbox" class="focus-sound postal-switch">结束时响铃</label>
            <button type="button" class="focus-radio" aria-controls="radio-panel">春日部电台</button>
          </div>
          <p class="focus-hint"></p>
        </aside>
      </div>
    </section>
    <dialog aria-labelledby="focus-options-title" aria-describedby="focus-options-help">
      <form id="focus-options">
        <div class="dialog-head">
          <div>
            <h2 id="focus-options-title">调整时长</h2>
            <p id="focus-options-help">每段可设为 1 至 90 分钟。</p>
          </div>
          <button type="button" class="dialog-close" aria-label="关闭"></button>
        </div>
        <div class="focus-durations"></div>
        <div class="focus-actions">
          <button type="button" class="focus-defaults">恢复默认</button>
          <button type="submit" class="primary focus-save">保存</button>
        </div>
      </form>
    </dialog>`;
  page.prepend(crumb('番茄专注钟', 'tools'));
  main.replaceChildren(page);
  const get = selector => page.querySelector(selector);
  const options = get('#focus-options');
  const fillDurations = mountDurations(options);
  const dialog = get('dialog');
  const settings = get('.focus-settings');
  const toggle = get('.focus-toggle');
  const radio = get('.focus-radio');
  const bell = get('.focus-sound');
  const modeButtons = modes.map(mode => {
    const button = node('button', 'focus-mode', labels[mode]);
    button.type = 'button';
    button.dataset.mode = mode;
    button.addEventListener('click', () => dispatch(mode));
    get('.focus-modes').append(button);
    return button;
  });
  settings.prepend(icon('settings'));
  settings.addEventListener('click', () => {
    fillDurations(current.durations);
    dialog.showModal();
  });
  get('.dialog-close').append(icon('close'));
  get('.dialog-close').addEventListener('click', () => dialog.close());
  options.addEventListener('submit', event => {
    event.preventDefault();
    dispatch(Object.fromEntries(modes.map(mode => [mode, options.elements[mode].valueAsNumber])));
    dialog.close();
  });
  toggle.addEventListener('click', () => dispatch(current.deadline ? 'pause' : 'start'));
  get('.focus-reset').addEventListener('click', () => dispatch('reset'));
  radio.prepend(icon('music'));
  radio.addEventListener('click', event => {
    event.stopPropagation(); // The player's own outside-click handler closes its panel.
    document.querySelector('.radio-open').click();
  });
  bell.checked = Boolean(sound);
  bell.addEventListener('change', async () => {
    if (!bell.checked) {
      sound?.close();
      sound = undefined;
      return;
    }
    try {
      sound = new AudioContext();
      await sound.resume();
    } catch {
      sound = undefined;
      bell.checked = false;
      get('.focus-message').textContent = '浏览器暂不支持响铃。';
    }
  });

  let rendered, day;
  function render(clock, now, value) {
    const { mode, deadline, paused, finished } = clock;
    const stats = todayStats(clock, now);
    const busy = Boolean(deadline || paused);
    get('.focus-time').textContent = value;
    document.title = (busy ? value + ' · ' : '') + '番茄专注钟 · 春日部邮局';
    if (rendered === clock && day === stats.day) return;
    rendered = clock;
    day = stats.day;
    const label = deadline ? '暂停' : paused ? '继续' : '开始' + labels[mode];
    if (toggle.textContent !== label) toggle.replaceChildren(icon(deadline ? 'pause' : 'play'), label);
    settings.disabled = busy;
    if (busy && dialog.open) dialog.close();
    for (const button of modeButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
      button.disabled = busy;
    }
    const message = busy ? (paused ? '已暂停' : labels[mode] + '中') + '，重置后可更改模式和时长。' :
      finished ? (mode === 'focus' ? '休息结束，准备好再出发吧。' : '专注完成，起身走一走吧。') :
        mode === 'focus' ? '专心做一件事，其他的先放一放。' : '看向远处，让眼睛也歇一歇。';
    if (get('.focus-message').textContent !== message) get('.focus-message').textContent = message;
    get('.focus-count').textContent = stats.count;
    get('.focus-minutes').textContent = stats.minutes;
    const rounds = stats.count % 4 || (mode === 'long' && stats.count ? 4 : 0);
    for (const [index, stamp] of [...get('.focus-stamps').children].entries()) {
      stamp.classList.toggle('collected', index < rounds);
    }
    get('.focus-next').textContent = rounds === 4 ? '集满四枚番茄，享受长休息。' :
      '再完成 ' + (4 - rounds) + ' 轮专注，就可以长休息了。';
    get('.focus-hint').textContent = persistent ? '仅记录本机已完成的专注，按本地日期统计。' :
      '浏览器存储不可用，刷新页面后计时和记录会丢失。';
  }
  views.add(render);
  signal.addEventListener('abort', () => {
    views.delete(render);
    if (dialog.open) dialog.close();
  }, { once: true });
  paint();
}
