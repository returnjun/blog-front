function pointsToImage(link, image) {
  try {
    const target = new URL(link.href);
    const source = new URL(image.src);
    target.hash = source.hash = '';
    return target.href === source.href;
  } catch {
    return false;
  }
}

function imageTrigger(image) {
  const link = image.closest('a');
  if (link && (link.childElementCount !== 1 || link.firstElementChild !== image || link.textContent.trim())) return null;
  if (link?.hasAttribute('href') && !pointsToImage(link, image)) return null;
  if (link?.hasAttribute('href')) return link;

  const trigger = document.createElement('button');
  trigger.type = 'button';
  (link || image).replaceWith(trigger);
  trigger.append(image);
  if (image.classList.contains('cat-cover')) trigger.classList.add('image-viewer-cover');
  return trigger;
}

function createViewer(article) {
  const dialog = document.createElement('dialog');
  dialog.className = 'image-viewer';
  dialog.setAttribute('aria-label', '图片预览');

  const close = document.createElement('button');
  close.className = 'image-viewer-close';
  close.type = 'button';
  close.textContent = '关闭';
  close.setAttribute('aria-label', '关闭图片预览');
  close.autofocus = true;
  close.addEventListener('click', () => dialog.close());

  const figure = document.createElement('figure');
  const stage = document.createElement('div');
  stage.className = 'image-viewer-stage';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const caption = document.createElement('figcaption');
  stage.append(figure);
  dialog.append(close, stage);
  article.append(dialog);

  let trigger;
  let pressedOnBackground = false;
  const background = target => target === dialog || target === figure || target === stage;
  dialog.addEventListener('pointerdown', event => {
    pressedOnBackground = background(event.target);
  });
  dialog.addEventListener('click', event => {
    if (pressedOnBackground && background(event.target)) dialog.close();
    pressedOnBackground = false;
  });
  dialog.addEventListener('close', () => {
    // A second activation can arrive before the previous dialog's close event.
    if (dialog.open) return;
    figure.replaceChildren();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    trigger = null;
    pressedOnBackground = false;
  });

  return (source, activatedBy) => {
    if (dialog.open) return;
    trigger = activatedBy;
    const image = document.createElement('img');
    image.className = 'image-viewer-photo';
    image.alt = source.alt || (source.classList.contains('cat-cover') ? '封面' : '');
    image.referrerPolicy = source.referrerPolicy;
    image.hidden = true;
    status.hidden = false;
    status.textContent = '正在加载图片…';
    caption.textContent = source.closest('figure')?.querySelector('figcaption')?.textContent || source.title || '';
    caption.hidden = !caption.textContent.trim();
    image.addEventListener('load', () => {
      if (!image.isConnected) return;
      image.style.setProperty('--image-ratio', image.naturalWidth / image.naturalHeight);
      image.hidden = false;
      status.hidden = true;
    }, { once: true });
    image.addEventListener('error', () => {
      if (image.isConnected) status.textContent = '图片暂时无法加载。';
    }, { once: true });
    figure.replaceChildren(status, image, caption);
    dialog.showModal();
    image.src = source.currentSrc || source.src;
  };
}

export function enableArticleImageViewer(article) {
  enableImageViewer(article, article.querySelectorAll('img.cat-cover[src], .cat-markdown img[src]'));
}

export function enableImageViewer(article, images) {
  let show;
  let index = 0;
  for (const image of images) {
    const trigger = imageTrigger(image);
    if (!trigger) continue;
    index++;
    const label = image.alt.trim() || (image.classList.contains('cat-cover') ? '封面' : '配图 ' + index);
    trigger.classList.add('image-viewer-trigger');
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-label', '放大图片 ' + label);
    trigger.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      show ??= createViewer(article);
      show(image, trigger);
    });
  }
}
