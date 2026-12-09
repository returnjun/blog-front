// A single, decorative sky survives navigation inside each application shell.
customElements.define('postal-sky', class extends HTMLElement {
  connectedCallback() {
    if (this.childElementCount) return;
    const layer = (name, parent = this) => {
      const el = document.createElement('span');
      el.className = 'ambient-' + name;
      parent.append(el);
      return el;
    };
    const symbol = (name, parent) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const use = document.createElementNS(svg.namespaceURI, 'use');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('focusable', 'false');
      use.setAttribute('href', '/icons.svg#' + name);
      svg.append(use);
      parent.append(svg);
    };
    layer('sun');
    for (const position of ['west', 'east', 'far']) layer('cloud').classList.add('ambient-cloud-' + position);
    symbol('plane', layer('plane'));
    layer('landscape');
    const snowfall = layer('snowfall');
    // Stagger both position and phase; the two outer trails stay visible beside a narrow letter.
    const positions = [1.3, 97.8, 7, 88, 16, 95, 27, 73, 3.4, 84, 41, 63, 11, 90, 21, 78, 5, 99, 33, 57];
    positions.forEach((x, i) => {
      const flake = layer('flake', snowfall);
      flake.style.setProperty('--x', x + '%');
      flake.style.setProperty('--still-y', (4 + (i * 37) % 92) + '%');
      flake.style.setProperty('--size', (i % 4 === 0 ? 11 : 3 + i % 4) + 'px');
      flake.style.setProperty('--fall', (11 + i % 9) + 's');
      flake.style.setProperty('--phase', -((i * 3.73 + 3) % (11 + i % 9)) + 's');
      flake.style.setProperty('--sway', (i % 2 ? -1 : 1) * (5 + i % 7) + 'px');
      if (i % 4 === 0) symbol('season-snow', flake);
    });
  }
});
