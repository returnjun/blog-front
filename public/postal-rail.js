// 与文章页宽、页面路由一起变化，只测量正文边缘，不参与正文排版。
export function mountPostalRail(rail, main) {
  const toggle = rail.querySelector('.postal-toggle');
  const links = rail.querySelector('.footer-inner');

  function expand(open) {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '收起邮局菜单' : '打开邮局菜单');
  }

  function measure() {
    const gutter = main.firstElementChild?.getBoundingClientRect().left ?? 0;
    const mode = innerHeight < 540 || gutter < 50 ? 'tab' : gutter < 100 ? 'slim' : 'full';
    if (mode === rail.dataset.mode) return;
    const focused = rail.contains(document.activeElement);
    expand(false);
    rail.dataset.mode = mode;
    if (focused) {
      const target = mode === 'tab' ? toggle : links.querySelector('a');
      target.focus({ preventScroll: true });
    }
  }

  // 路由会替换 main 的直接子元素，阅读页还会在原元素上调整宽度。
  const observer = new ResizeObserver(measure);
  function observePage() {
    observer.disconnect();
    observer.observe(document.documentElement);
    if (main.firstElementChild) observer.observe(main.firstElementChild);
    measure();
  }
  new MutationObserver(observePage).observe(main, { childList: true });
  observePage();
  window.addEventListener('resize', measure);
  window.addEventListener('kasukabe:route', () => expand(false));
  toggle.addEventListener('click', () => expand(toggle.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('click', event => {
    if (!rail.contains(event.target) && toggle.getAttribute('aria-expanded') === 'true') expand(false);
  });
  rail.addEventListener('focusout', event => {
    if (event.relatedTarget && !rail.contains(event.relatedTarget)) expand(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || toggle.getAttribute('aria-expanded') !== 'true') return;
    expand(false);
    toggle.focus({ preventScroll: true });
  });
}
