// Distances in CSS pixels. A short reversal should reveal the links quickly.
const hideDistance = 36;
const showDistance = 14;

// Track the last turning point so small wheel ticks accumulate without flickering.
export function scrollHeader({ hidden, pivot }, y, height) {
  if (y <= height) return { hidden: false, pivot: y };
  if (hidden) {
    if (pivot - y >= showDistance) return { hidden: false, pivot: y };
    return { hidden, pivot: Math.max(pivot, y) };
  }
  if (y - Math.max(pivot, height) >= hideDistance) return { hidden: true, pivot: y };
  return { hidden, pivot: Math.min(pivot, y) };
}

// A native anchor jump already used the current scroll padding. Keep that
// header position for this jump, including late article and image layout.
function atFragment(inset, atEnd) {
  if (!location.hash) return false;
  let id;
  try { id = decodeURIComponent(location.hash.slice(1)); } catch { return false; }
  const target = document.getElementById(id);
  if (!target) return false;
  const gap = target.getBoundingClientRect().top - inset - parseFloat(getComputedStyle(target).scrollMarginTop);
  return Math.abs(gap) < 1.5 || (atEnd && gap > 0);
}

export function mountSiteHeader(header) {
  const root = document.documentElement;
  let height;
  let state = { hidden: false, pivot: window.scrollY };
  let frame = 0;

  function measure() {
    height = header.getBoundingClientRect().height;
    root.style.setProperty('--site-header-height', height + 'px');
    if (window.scrollY <= height) show();
  }
  function apply(next) {
    const changed = state.hidden !== next.hidden;
    state = next;
    if (!changed) return;
    root.toggleAttribute('data-nav-hidden', state.hidden);
    header.dispatchEvent(new Event('kasukabe:header'));
  }
  function show() {
    apply({ hidden: false, pivot: Math.max(0, window.scrollY) });
  }
  function update() {
    frame = 0;
    const max = Math.max(0, root.scrollHeight - root.clientHeight);
    const y = Math.min(max, Math.max(0, window.scrollY));
    const next = scrollHeader(state, y, height);
    if (next.hidden !== state.hidden && y > height) {
      if (next.hidden && header.querySelector(':focus-visible')) return show();
      if (atFragment(state.hidden ? 0 : height, y >= max - 1)) {
        state = { hidden: state.hidden, pivot: y };
        return;
      }
    }
    apply(next);
  }
  measure();
  new ResizeObserver(measure).observe(header);
  window.addEventListener('scroll', () => {
    if (!frame) frame = requestAnimationFrame(update);
  }, { passive: true });
  header.addEventListener('focusin', show);
  // A layout change can move the scroll offset without changing reading direction.
  header.addEventListener('kasukabe:reflow', () => { state.pivot = window.scrollY; });
  header.addEventListener('keydown', show);
  document.querySelector('.skip')?.addEventListener('focus', show);
  window.addEventListener('pointermove', event => {
    if (state.hidden && event.pointerType === 'mouse' && !event.buttons && event.clientY <= 6) show();
  }, { passive: true });
  return {
    get hidden() { return state.hidden; },
    restore(hidden = false) {
      const y = window.scrollY;
      apply({ hidden: hidden && y > height, pivot: y });
    }
  };
}
