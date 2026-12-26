import { icon, link, node } from './catalog-elements.js';
import { mountReadingWidth } from './article-width.js';
import { captureReadingPosition, readingScrollY, sectionClearance } from './reading-position.js';

function sectionsIn(body) {
  const headings = [...body.querySelectorAll('h1,h2,h3,h4,h5,h6')];
  const sections = [];
  for (const heading of headings) {
    const title = heading.textContent.trim();
    if (!title) continue;
    if (!heading.id) {
      const base = 'reading-section-' + (sections.length + 1);
      let id = base;
      let suffix = 1;
      while (document.getElementById(id)) id = base + '-' + (++suffix);
      heading.id = id;
    }
    heading.tabIndex = -1;
    sections.push({ heading, title, level: Number(heading.tagName[1]) });
  }
  return sections;
}

function sectionAt(offsets, position) {
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (offsets[mid] <= position) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

function readingDock(signal) {
  const dock = document.querySelector('.site-footer');
  const footer = dock.querySelector('.footer-frame');
  const strip = node('div', 'reading-dock-strip');
  const caption = node('span', 'reading-dock-caption', '阅读进度');
  const percent = node('strong', 'reading-percent', '0%');
  percent.setAttribute('aria-hidden', 'true');
  const progress = node('div', 'reading-progress');
  progress.setAttribute('role', 'progressbar');
  progress.setAttribute('aria-label', '正文阅读进度');
  progress.setAttribute('aria-valuemin', '0');
  progress.setAttribute('aria-valuemax', '100');
  progress.setAttribute('aria-valuenow', '0');
  const track = node('div', 'reading-stamp-track');
  track.append(node('span', 'reading-track-fill'), node('span', 'reading-stamp'));
  progress.append(track);
  const arrival = node('span', 'reading-arrival');
  arrival.setAttribute('aria-hidden', 'true');
  strip.append(caption, percent, progress, arrival);
  footer.prepend(strip);
  dock.classList.add('reading-dock');
  signal.addEventListener('abort', () => {
    strip.remove();
    dock.classList.remove('reading-dock');
    delete dock.dataset.journey;
  }, { once: true });
  // Comments load asynchronously and may scroll to the end after the first measurement.
  let hasArrived = location.hash === '#comments';
  return {
    dock, strip,
    update(value) {
      percent.textContent = value + '%';
      progress.style.setProperty('--reading-position', value + '%');
      progress.setAttribute('aria-valuenow', String(value));
      const stage = value === 100 ? 'end' : value === 0 ? 'start' : 'travel';
      if (stage === dock.dataset.journey) return;
      if (stage === 'end' && !hasArrived) {
        if (dock.dataset.journey) arrival.classList.add('reading-arrival-ink');
        hasArrived = true;
      } else arrival.classList.remove('reading-arrival-ink');
      dock.dataset.journey = stage;
      arrival.textContent = { start: '启程', travel: '在途', end: '读毕' }[stage];
    }
  };
}

function readingOutline(layout, sections, signal) {
  if (!sections.length) return null;
  const rail = node('aside', 'reading-tools');
  rail.setAttribute('aria-label', '章节导航');
  const nav = node('nav', 'reading-outline');
  const menuButton = node('button', 'reading-outline-toggle');
  function revealCurrent() {
    if ((layout.dataset.outline === 'top' && rail.dataset.outlineOpen !== 'true') || nav.contains(document.activeElement)) return;
    const selected = nav.querySelector('[aria-current="location"]');
    if (!selected) return;
    const list = nav.querySelector('ol');
    if (list.scrollHeight <= list.clientHeight) return;
    const itemBox = selected.getBoundingClientRect();
    const listBox = list.getBoundingClientRect();
    if (itemBox.top < listBox.top) list.scrollTop += itemBox.top - listBox.top;
    else if (itemBox.bottom > listBox.bottom) list.scrollTop += itemBox.bottom - listBox.bottom;
  }
  function openOutline(open) {
    menuButton.setAttribute('aria-expanded', String(open));
    rail.dataset.outlineOpen = String(open);
    if (open) revealCurrent();
  }
  nav.id = 'reading-outline';
  nav.setAttribute('aria-label', '文章目录');
  const navTitle = node('div', 'reading-outline-title');
  navTitle.append(icon('book'), node('strong', '', '文章目录'));
  const list = node('ol', 'reading-outline-list');
  const topLevel = Math.min(...sections.map(s => s.level));
  for (const section of sections) {
    const item = node('li');
    const anchor = link(section.title, '#' + encodeURIComponent(section.heading.id), 'reading-outline-link');
    item.style.setProperty('--section-depth', Math.min(section.level - topLevel, 2));
    section.anchor = anchor;
    anchor.addEventListener('click', event => {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      openOutline(false);
      section.heading.focus({ preventScroll: true });
      // Keep native fragment navigation, address sharing and browser history.
    }, { signal });
    item.append(anchor);
    list.append(item);
  }
  nav.append(navTitle, list);
  menuButton.type = 'button';
  menuButton.setAttribute('aria-controls', nav.id);
  menuButton.append(icon('book'), node('span', '', '文章目录'), icon('chevron'));
  openOutline(false);
  menuButton.addEventListener('click', () => openOutline(rail.dataset.outlineOpen !== 'true'), { signal });
  rail.addEventListener('keydown', event => {
    if (event.key === 'Escape' && rail.dataset.outlineOpen === 'true') {
      openOutline(false);
      menuButton.focus();
    }
  }, { signal });
  rail.addEventListener('focusout', event => {
    if (event.relatedTarget && !rail.contains(event.relatedTarget)) openOutline(false);
  }, { signal });
  document.addEventListener('pointerdown', event => {
    if (rail.dataset.outlineOpen === 'true' && !rail.contains(event.target)) openOutline(false);
  }, { passive: true, signal });
  rail.append(menuButton, nav);
  layout.prepend(rail);
  function place(top) {
    const placement = top ? 'top' : 'side';
    if (layout.dataset.outline === placement) return;
    layout.dataset.outline = placement;
    openOutline(false);
    revealCurrent();
  }
  return { rail, revealCurrent, place };
}

/** The route owns the bottom dock, the optional outline and their listeners. */
export function mountReadingTools(view, layout, article, signal) {
  const body = article.querySelector('.cat-markdown');
  if (!body || signal.aborted) return;
  const sections = sectionsIn(body);
  const outline = readingOutline(layout, sections, signal);
  const { dock, strip, update } = readingDock(signal);
  const root = document.documentElement;
  const header = document.querySelector('.site-header--adaptive');
  const viewport = window.visualViewport;
  // Markdown arrives after the browser's initial fragment lookup. Images above
  // the destination may still change its document position after that first jump.
  let fragment;
  try { fragment = decodeURIComponent(location.hash.slice(1)); } catch { /* malformed fragment */ }
  let landing = sections.findIndex(({ heading }) => heading.id === fragment);
  if (landing >= 0) {
    const release = () => { landing = -1; };
    for (const event of ['pointerdown', 'wheel', 'touchstart', 'keydown', 'hashchange']) {
      window.addEventListener(event, release, { once: true, passive: true, capture: true, signal });
    }
  }
  let nearTop = 0;
  let nearEnd = 0;
  let headerHeight = 0;
  let sectionInset = 0;
  let offsets = [];
  let frame = 0;
  let dirty = true;
  let previous = -1;
  let active = -1;
  function changeLayout(spread, top) {
    const hidden = root.hasAttribute('data-nav-hidden');
    const anchor = headerHeight && captureReadingPosition(body, hidden);
    view.style.setProperty('--reading-spread', spread);
    outline?.place(top);
    const y = readingScrollY(body, anchor, hidden);
    if (y != null) {
      window.scrollTo({ top: y, behavior: 'instant' });
      header.dispatchEvent(new Event('kasukabe:reflow'));
    }
    if (headerHeight) remeasure();
  }
  function paint() {
    frame = 0;
    let y = window.scrollY;
    if (dirty) {
      // Read layout in one pass after reflow. Scrolling only compares cached numbers.
      headerHeight = header.getBoundingClientRect().height;
      sectionInset = sectionClearance(layout);
      const editing = document.activeElement?.matches('textarea, input:not([type="button"]), [contenteditable="true"]');
      const keyboardInset = editing && viewport && Math.abs(viewport.scale - 1) < .01
        ? Math.max(0, Math.round(window.innerHeight - viewport.offsetTop - viewport.height)) : 0;
      if (keyboardInset) root.style.setProperty('--reading-keyboard-inset', keyboardInset + 'px');
      else root.style.removeProperty('--reading-keyboard-inset');
      const box = body.getBoundingClientRect();
      const dockBox = dock.getBoundingClientRect();
      root.style.setProperty('--reading-dock-space', dockBox.height + 'px');
      // Showing navigation without scrolling must not change reading progress.
      nearTop = box.top + y - headerHeight - sectionInset;
      nearEnd = box.bottom + y - dockBox.top;
      const oldTop = offsets[landing];
      offsets = sections.map(({ heading }) => heading.getBoundingClientRect().top + y);
      if (landing >= 0 && (oldTop == null || Math.abs(oldTop - offsets[landing]) > 1)) {
        sections[landing].heading.scrollIntoView({ block: 'start', behavior: 'instant' });
        y = window.scrollY;
      }
      dirty = false;
    }
    // The last line entering the viewport finishes the route, even for a short letter.
    const value = y >= nearEnd - 1 ? 100 : y <= nearTop ? 0
      : Math.min(99, Math.floor(100 * (y - nearTop) / (nearEnd - nearTop)));
    if (value !== previous) {
      previous = value;
      update(value);
    }
    const visibleHeader = root.hasAttribute('data-nav-hidden') ? 0 : headerHeight;
    const current = sectionAt(offsets, y + visibleHeader + sectionInset + 12);
    if (current !== active) {
      sections[active]?.anchor.removeAttribute('aria-current');
      sections[current]?.anchor.setAttribute('aria-current', 'location');
      active = current;
      outline?.revealCurrent();
    }
  }
  function schedule() {
    if (!frame && !signal.aborted) frame = requestAnimationFrame(paint);
  }
  function remeasure() {
    dirty = true;
    schedule();
  }
  header.addEventListener('kasukabe:header', schedule, { signal });
  window.addEventListener('scroll', schedule, { passive: true, signal });
  window.addEventListener('resize', remeasure, { passive: true, signal });
  viewport?.addEventListener('resize', remeasure, { passive: true, signal });
  viewport?.addEventListener('scroll', remeasure, { passive: true, signal });
  view.addEventListener('focusin', remeasure, { signal });
  view.addEventListener('focusout', remeasure, { signal });
  article.addEventListener('load', remeasure, { capture: true, signal });
  const observer = new ResizeObserver(remeasure);
  for (const element of [layout, body, article, dock, header]) observer.observe(element);
  if (outline) observer.observe(outline.rail);
  if (document.fonts) document.fonts.addEventListener('loadingdone', remeasure, { signal });

  mountReadingWidth(strip, body, Boolean(outline), changeLayout, signal);
  paint();
  signal.addEventListener('abort', () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    root.style.removeProperty('--reading-keyboard-inset');
    root.style.removeProperty('--reading-dock-space');
  }, { once: true });
}
