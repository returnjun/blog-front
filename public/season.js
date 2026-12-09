(() => {
  const key = 'kasukabe:season';
  const motionKey = 'kasukabe:ambient-motion';
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let motion = 'playing';

  function readMotion() {
    try { motion = localStorage.getItem(motionKey) === 'paused' ? 'paused' : 'playing'; }
    catch { /* Keep the choice in memory. */ }
  }

  function syncMotion() {
    const playing = !reduced.matches && motion === 'playing';
    root.dataset.ambientMotion = playing ? 'playing' : 'paused';
    for (const button of document.querySelectorAll('season-switch .ambient-toggle')) {
      button.setAttribute('aria-pressed', String(playing));
      button.disabled = reduced.matches;
      button.title = reduced.matches ? '已跟随系统减少动态效果' : playing ? '暂停背景动画' : '播放背景动画';
    }
  }

  function savedSeason() {
    try { return localStorage.getItem(key); }
    catch { return root.dataset.season; }
  }

  function showSeason(value) {
    const season = value === 'snow' ? 'snow' : 'sun';
    root.dataset.season = season;
    document.querySelector('meta[name="theme-color"]').content = season === 'snow' ? '#edf4fa' : '#f7f5ec';
    for (const control of document.querySelectorAll('season-switch')) {
      const radio = control.querySelector('input[value="' + season + '"]');
      if (radio) radio.checked = true;
    }
  }

  // Apply the preference before the browser paints either the blog or the studio.
  showSeason(savedSeason());
  readMotion();
  syncMotion();

  class SeasonSwitch extends HTMLElement {
    connectedCallback() {
      if (this.firstElementChild) return;
      const choices = document.createElement('fieldset');
      choices.className = 'season-options';
      choices.setAttribute('aria-label', '页面天气风格');
      for (const [value, caption] of [['sun', '晴天'], ['snow', '雪天']]) {
        const label = document.createElement('label');
        label.className = 'season-choice';
        label.title = '切换到' + caption + '风格';
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'page-season';
        radio.value = value;
        radio.checked = root.dataset.season === value;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'season-symbol');
        svg.setAttribute('aria-hidden', 'true');
        const use = document.createElementNS(svg.namespaceURI, 'use');
        use.setAttribute('href', '/icons.svg#season-' + value);
        svg.append(use);
        label.append(radio, svg, caption);
        choices.append(label);
      }
      choices.addEventListener('change', event => {
        const value = event.target.value;
        showSeason(value);
        try { localStorage.setItem(key, value); }
        catch { /* The choice still applies to this page when storage is disabled. */ }
      });
      const motionButton = document.createElement('button');
      motionButton.className = 'ambient-toggle';
      motionButton.type = 'button';
      motionButton.setAttribute('aria-label', '背景动态');
      motionButton.addEventListener('click', () => {
        motion = motion === 'playing' ? 'paused' : 'playing';
        try { localStorage.setItem(motionKey, motion); } catch { /* This tab still updates. */ }
        syncMotion();
      });
      this.append(choices, motionButton);
      syncMotion();
    }
  }
  customElements.define('season-switch', SeasonSwitch);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) showSeason(savedSeason());
    if (event.key === motionKey || event.key === null) { readMotion(); syncMotion(); }
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) { showSeason(savedSeason()); readMotion(); syncMotion(); }
  });
  reduced.addEventListener('change', syncMotion);
  const syncVisibility = () => root.toggleAttribute('data-sky-hidden', document.hidden);
  syncVisibility();
  document.addEventListener('visibilitychange', syncVisibility);
})();
