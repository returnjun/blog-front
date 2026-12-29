// Retain a real select as the only form control. On older pointer-based browsers
// open a temporary native listbox in the top layer instead of an OS dropdown.
const installed = new WeakSet();

export function installPostalSelects(root = document) {
  if (installed.has(root) || CSS.supports('(appearance: base-select) and selector(select::picker(select))')
      || !HTMLElement.prototype.showPopover) return;
  installed.add(root);
  const open = event => {
    const field = event.target;
    if (!(field instanceof HTMLSelectElement) || field.multiple || field.size > 1 ||
        field.matches(':disabled') || !field.length || event.defaultPrevented ||
        !matchMedia('(pointer: fine)').matches || matchMedia('(forced-colors: active)').matches) return;
    event.preventDefault();
    field.focus({ preventScroll: true });
    if (field.isConnected) showList(field);
  };
  root.addEventListener('mousedown', event => {
    if (event.button === 0) open(event);
  });
  root.addEventListener('keydown', event => {
    if (!event.repeat && ([' ', 'Enter', 'F4'].includes(event.key) ||
        (event.altKey && event.key === 'ArrowDown'))) open(event);
  });
}

function showList(field) {
  const box = document.createElement('div');
  box.className = 'postal-picker';
  box.popover = 'auto';
  const list = document.createElement('select');
  list.size = Math.max(2, Math.min(8, field.length));
  list.setAttribute('aria-label', field.getAttribute('aria-label') ||
    field.labels?.[0]?.firstChild?.textContent.trim() || field.name || '请选择');
  for (const source of field.options) {
    const option = new Option(source.label);
    option.disabled = source.matches(':disabled');
    option.hidden = source.hidden;
    list.add(option);
  }
  list.selectedIndex = field.selectedIndex;
  box.append(list);
  (field.closest('dialog, .studio') || document.body).append(box);
  const rect = field.getBoundingClientRect();
  const width = Math.min(innerWidth - 20, Math.max(160, rect.width));
  box.style.width = width + 'px';
  box.style.left = Math.max(10, Math.min(rect.left, innerWidth - width - 10)) + 'px';
  list.style.font = getComputedStyle(field).font;
  box.showPopover();
  const below = innerHeight - rect.bottom - 15;
  const above = rect.top - 15;
  list.style.maxHeight = Math.max(above, below) + 'px';
  if (box.offsetHeight > below && above > below) box.style.bottom = (innerHeight - rect.top + 5) + 'px';
  else box.style.top = (rect.bottom + 5) + 'px';
  list.focus({ preventScroll: true });

  const lifetime = new AbortController();
  const { signal } = lifetime;
  function close() {
    lifetime.abort();
    watcher.disconnect();
    box.remove();
  }
  function finish(commit) {
    const index = list.selectedIndex;
    close();
    field.focus({ preventScroll: true });
    if (!commit || field.selectedIndex === index || field.matches(':disabled') ||
        !field.options[index]?.matches(':enabled')) return;
    field.selectedIndex = index;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const watcher = new MutationObserver(records => {
    if (!field.isConnected || !box.isConnected || field.matches(':disabled') ||
        records.some(record => field.contains(record.target))) close();
  });
  watcher.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  watcher.observe(field, { childList: true, subtree: true, attributes: true, characterData: true });
  box.addEventListener('toggle', () => { if (!box.matches(':popover-open')) close(); }, { signal });
  window.addEventListener('resize', close, { signal });
  window.addEventListener('scroll', event => {
    if (!box.contains(event.target)) close();
  }, { capture: true, signal });
  field.addEventListener('change', close, { signal });
  field.closest('dialog')?.addEventListener('close', close, { signal });
  list.addEventListener('click', event => {
    if (event.target instanceof HTMLOptionElement && !event.target.disabled) finish(true);
  });
  list.addEventListener('keydown', event => {
    if (!['Escape', 'Enter', ' ', 'Tab'].includes(event.key)) return;
    if (event.key !== 'Tab') event.preventDefault();
    event.stopPropagation();
    finish(event.key !== 'Escape');
  });
}
