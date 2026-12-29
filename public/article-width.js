import { icon, node } from './catalog-elements.js';
import { paintRange } from './postal-controls.js';

const storageKey = 'kasukabe:reading-layout';
const presets = [[0, '标准'], [50, '舒展'], [100, '满宽']];

export function readingPreferences(raw) {
  let saved;
  try { saved = JSON.parse(raw); } catch { /* Ignore invalid browser preferences. */ }
  const width = saved?.width;
  return {
    width: Number.isInteger(width) && width >= 0 && width <= 100 ? width : 50,
    top: saved?.top === true
  };
}

function button(name, className, symbol) {
  const control = node('button', className);
  control.type = 'button';
  if (symbol) control.append(icon(symbol));
  if (name) control.append(name);
  return control;
}

export function mountReadingWidth(strip, body, hasOutline, onLayout, signal) {
  const narrow = matchMedia('(width < 960px)');
  let saved;
  try { saved = localStorage.getItem(storageKey); } catch { /* Storage may be unavailable. */ }
  const settings = readingPreferences(saved);
  const host = node('div', 'reading-width');
  const trigger = button('页宽', 'reading-width-trigger', 'page-width');
  trigger.setAttribute('aria-controls', 'reading-width-panel');
  const panel = node('div', 'reading-width-panel');
  panel.id = 'reading-width-panel';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', '阅读排版');

  const title = node('label', '', '正文宽度');
  const size = node('span', 'reading-width-size');
  const close = button('', 'reading-width-close', 'close');
  close.setAttribute('aria-label', '关闭页宽设置');
  const heading = node('div', 'reading-width-heading');
  heading.append(title, size, close);
  const range = node('input', 'reading-width-range');
  range.type = 'range';
  range.id = title.htmlFor = 'reading-width-range';
  range.min = '0';
  range.max = '100';
  range.value = String(settings.width);
  const choices = node('div', 'reading-width-presets');
  for (const [width, label] of presets) {
    const option = button(label, '');
    option.value = String(width);
    option.addEventListener('click', () => {
      range.value = option.value;
      apply();
      remember();
    });
    choices.append(option);
  }
  const position = node('label', 'reading-width-position');
  const top = node('input', 'postal-switch');
  top.type = 'checkbox';
  top.checked = settings.top;
  position.append(top, '把目录移到顶部');
  panel.append(heading, range, choices, position);
  host.append(trigger, panel);
  strip.prepend(host);

  let frame = 0;
  function apply() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    paintRange(range);
    if (narrow.matches && document.activeElement === top) range.focus({ preventScroll: true });
    position.hidden = !hasOutline || narrow.matches;
    for (const option of choices.children) {
      option.setAttribute('aria-pressed', String(option.value === range.value));
    }
    onLayout(range.valueAsNumber / 100, narrow.matches || top.checked);
  }
  function remember() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ width: range.valueAsNumber, top: top.checked }));
    } catch { /* Changes still apply to this article. */ }
  }
  function open(show) {
    trigger.setAttribute('aria-expanded', String(show));
    panel.hidden = !show;
  }
  function dismiss() {
    open(false);
    trigger.focus({ preventScroll: true });
  }
  trigger.addEventListener('click', () => open(panel.hidden));
  close.addEventListener('click', dismiss);
  range.addEventListener('input', () => {
    if (!frame) frame = requestAnimationFrame(apply);
  });
  range.addEventListener('change', remember);
  top.addEventListener('change', () => { apply(); remember(); });
  narrow.addEventListener('change', apply, { signal });
  document.addEventListener('keydown', event => {
    if (!panel.hidden && event.key === 'Escape') dismiss();
  }, { signal });
  for (const type of ['pointerdown', 'focusin']) {
    document.addEventListener(type, event => {
      if (!panel.hidden && !host.contains(event.target)) open(false);
    }, { signal });
  }

  const observer = new ResizeObserver(([entry]) => {
    const pixels = Math.round(entry.contentRect.width);
    size.textContent = pixels + ' px';
    range.setAttribute('aria-valuetext', pixels + ' 像素');
  });
  observer.observe(body);
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
  }, { once: true });
  open(false);
  apply();
}
