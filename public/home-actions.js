// Keep controls in the actual page margin, including when the scrollbar
// consumes part of the viewport or the homepage changes its maximum width.
export function mountHomeActions(home, signal) {
  const back = document.querySelector('.home-back-top');
  const body = document.body;
  function updateBack() {
    const hidden = window.scrollY < window.innerHeight;
    if (back.hidden !== hidden) back.hidden = hidden;
  }
  function measure() {
    const margin = document.documentElement.clientWidth - home.getBoundingClientRect().right;
    const mode = margin < 88 || window.innerHeight < 320 ? 'footer' : margin < 200 ? 'compact' : 'full';
    if (body.dataset.homeActions !== mode) body.dataset.homeActions = mode;
    updateBack();
  }
  function returnToTop() {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.dataset.ambientMotion === 'paused';
    home.closest('main').focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: reduce ? 'instant' : 'smooth' });
  }
  const observer = new ResizeObserver(measure);
  observer.observe(home);
  observer.observe(document.documentElement);
  window.addEventListener('scroll', updateBack, { passive: true, signal });
  window.addEventListener('resize', measure, { passive: true, signal });
  back.addEventListener('click', returnToTop, { signal });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    delete body.dataset.homeActions;
    back.hidden = true;
  }, { once: true });
  measure();
}
