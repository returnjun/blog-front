import { landscape, sceneryAt } from './ambient-clock.js';

function layer(name, parent) {
  const el = document.createElement('span');
  el.className = 'ambient-' + name;
  parent.append(el);
  return el;
}

function symbol(name, parent) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('focusable', 'false');
  use.setAttribute('href', '/icons.svg#' + name);
  svg.append(use);
  parent.append(svg);
}

// The first few trails are near the paper edges and still visible on narrow screens.
const positions = [1.3, 97.8, 7, 88, 16, 95, 27, 73, 3.4, 84, 41, 63, 11, 90, 21, 78, 5, 99, 33, 57];
function seasonLayer(sky, cycle, weather) {
  const snow = weather === 'snow';
  if (!snow && cycle === 'winter') return null;
  const field = layer(snow ? 'snowfall' : 'seasonal', sky);
  positions.slice(0, snow ? 20 : 16).forEach((x, i) => {
    const particle = layer(snow ? 'flake' : 'speck', field);
    const size = snow ? (i % 4 === 0 ? 11 : 3 + i % 4) : 7 + i % 7;
    particle.style.setProperty('--x', x + '%');
    particle.style.setProperty('--still-y', (4 + (i * 37) % 92) + '%');
    particle.style.setProperty('--size', size + 'px');
    particle.style.setProperty('--fall', (11 + i % 9) + 's');
    particle.style.setProperty('--phase', -((i * 3.73 + 3) % (11 + i % 9)) + 's');
    particle.style.setProperty('--sway', (i % 2 ? -1 : 1) * (5 + i % 7) + 'px');
    if (snow && i % 4 === 0) symbol('season-snow', particle);
  });
  if (snow) {
    for (const edge of ['left', 'right']) {
      const trail = layer('trail', field);
      trail.classList.add('trail-' + edge);
      for (let i = 0; i < 8; i++) {
        const paw = layer('paw', trail);
        paw.style.setProperty('--step', i);
      }
    }
  }
  return field;
}

function buildScene(sky) {
  layer('stars', sky);
  layer('moon', sky);
  layer('sun', sky);
  for (const position of ['west', 'east', 'far']) layer('cloud', sky).classList.add('ambient-cloud-' + position);
  symbol('plane', layer('plane', sky));
  layer('valley', sky);
  layer('bank', sky);
  for (const edge of ['west', 'east']) {
    const village = layer('village', sky);
    village.classList.add('village-' + edge);
    layer('cottage', village);
    layer('cottage', village);
  }
  const train = layer('train', layer('rail', sky));
  for (let i = 0; i < 3; i++) layer('steam', train);
  layer('landscape', sky);
  let field;
  return ({ cycle, weather, light, night, twilight }) => {
    sky.dataset.light = light;
    sky.style.setProperty('--night', night);
    sky.style.setProperty('--twilight', twilight);
    if (sky.dataset.cycle !== cycle || sky.dataset.weather !== weather) {
      sky.dataset.cycle = cycle;
      sky.dataset.weather = weather;
      field?.remove();
      field = seasonLayer(sky, cycle, weather);
    }
  };
}

// One live clock for the visitor site or the studio, independent of SPA navigation.
customElements.define('postal-sky', class extends HTMLElement {
  connectedCallback() {
    this.paint ??= buildScene(this);
    this.events = new AbortController();
    const { signal } = this.events;
    const refresh = () => {
      clearTimeout(this.timer);
      if (document.hidden) return;
      const now = new Date();
      const weather = document.documentElement.dataset.season;
      this.paint(sceneryAt(now, weather));
      this.timer = setTimeout(refresh, 60000 - now.getTime() % 60000);
    };
    this.observer = new MutationObserver(refresh);
    this.observer.observe(document.documentElement, { attributeFilter: ['data-season'] });
    document.addEventListener('visibilitychange', refresh, { signal });
    window.addEventListener('pageshow', refresh, { signal });
    refresh();
  }
  disconnectedCallback() {
    this.events.abort();
    this.observer.disconnect();
    clearTimeout(this.timer);
  }
});

// The view through the station window is independent of saved weather, stamps and the system clock.
export function mountSkyWindow(button, dialog) {
  const choices = dialog.querySelectorAll('[name="cycle"]');
  const light = dialog.querySelector('select');
  const scene = dialog.querySelector('.sky-scene');
  let paint;
  function update() {
    const choice = dialog.querySelector('[name="cycle"]:checked').value;
    paint({ ...landscape(choice), light: light.value, night: Number(light.value === 'night'),
      twilight: Number(light.value === 'dawn' || light.value === 'dusk') });
  }
  button.addEventListener('click', () => {
    const actual = sceneryAt(new Date(), document.documentElement.dataset.season);
    const choice = actual.weather === 'snow' ? 'snow' : actual.cycle;
    for (const input of choices) input.checked = input.value === choice;
    light.value = actual.light;
    scene.classList.add('ambient-sky');
    paint ??= buildScene(scene);
    update();
    dialog.showModal();
  });
  dialog.addEventListener('change', update);
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    scene.classList.remove('ambient-sky');
    delete scene.dataset.cycle;
    delete scene.dataset.weather;
    scene.replaceChildren();
    paint = null;
  });
}
