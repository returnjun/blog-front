import { api } from './api.js';
import { icon, node } from './catalog-elements.js';
import { paintRange } from './postal-controls.js';

// Mounted once, outside the routed content. All controls share this single audio element.
const radio = document.querySelector('.radio');
const get = selector => radio.querySelector(selector);
const audio = get('audio');
const panel = get('#radio-panel');
const open = get('.radio-open');
const close = get('.radio-close');
const quick = get('.radio-quick');
const play = get('.radio-play');
const mute = get('.radio-mute');
const volume = get('.radio-volume');
const seek = get('.radio-seek');
const queue = get('.radio-queue');
const status = get('.radio-status');
const retry = get('.radio-retry');
const studio = document.querySelector('.site-footer a[href="/admin/"]');
const volumeKey = 'kasukabe:radio-volume';
let tracks = [];
let current;
let request;

function expand(show) {
  panel.hidden = !show;
  open.setAttribute('aria-expanded', String(show));
  open.setAttribute('aria-label', show ? '收起春日部电台' : '打开春日部电台');
  if (show) {
    close.focus({ preventScroll: true });
    if (!current) refresh();
  }
}

open.addEventListener('click', () => expand(panel.hidden));
close.addEventListener('click', () => {
  expand(false);
  open.focus({ preventScroll: true });
});
document.addEventListener('click', event => {
  if (!panel.hidden && !event.composedPath().includes(radio)) expand(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open]')) close.click();
});

function labelButton(button, name, label) {
  button.replaceChildren(icon(name));
  button.setAttribute('aria-label', label);
  button.title = label;
}

function playbackState() {
  const playing = !audio.paused && !audio.ended;
  radio.classList.toggle('radio-playing', playing);
  labelButton(play, playing ? 'pause' : 'play', playing ? '暂停' : '播放');
  labelButton(quick, playing ? 'pause' : 'play', playing ? '暂停音乐' : '播放音乐');
  if (playing) {
    studio.target = '_blank';
    studio.rel = 'noopener';
  } else studio.removeAttribute('target');
}

function clock(value) {
  const seconds = Math.floor(value);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function timeline() {
  const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
  const position = duration ? audio.currentTime : 0;
  seek.disabled = !duration;
  seek.max = duration || 1;
  seek.value = position;
  paintRange(seek);
  seek.setAttribute('aria-valuetext', clock(position) + ' / ' + clock(duration));
  get('.radio-elapsed').textContent = clock(position);
  get('.radio-length').textContent = clock(duration);
}
seek.addEventListener('input', () => {
  paintRange(seek);
  if (!seek.disabled) audio.currentTime = seek.valueAsNumber;
});
for (const event of ['durationchange', 'timeupdate', 'emptied']) audio.addEventListener(event, timeline);

let previousVolume = volume.valueAsNumber;
function initialVolume() {
  try {
    const stored = JSON.parse(localStorage.getItem(volumeKey));
    // 旧版本只保存了滑杆的数值。
    const level = typeof stored === 'number' ? stored : stored?.level;
    if (Number.isInteger(level) && level >= 0 && level <= 100) {
      if (level > 0) previousVolume = level;
      return stored?.muted === true ? 0 : level;
    }
  } catch { /* Storage may be blocked or contain invalid data. */ }
  return previousVolume;
}
function changeVolume(level, save = true) {
  volume.value = level;
  paintRange(volume);
  if (volume.valueAsNumber > 0) previousVolume = volume.valueAsNumber;
  audio.volume = volume.valueAsNumber / 100;
  audio.muted = volume.valueAsNumber === 0;
  labelButton(mute, audio.muted ? 'mute' : 'sound', audio.muted ? '取消静音' : '静音');
  if (save) {
    try {
      localStorage.setItem(volumeKey, JSON.stringify({ level: previousVolume, muted: audio.muted }));
    } catch { /* Keep the in-memory volume. */ }
  }
}
changeVolume(initialVolume(), false);
volume.addEventListener('input', () => changeVolume(volume.valueAsNumber));
mute.addEventListener('click', () => changeVolume(audio.muted ? previousVolume : 0));

function describe() {
  get('.radio-title').textContent = current.title;
  get('.radio-artist').textContent = current.artist;
  get('.radio-caption').textContent = audio.paused ? '春日部电台' : current.title;
  open.title = [current.title, current.artist].filter(Boolean).join(' · ');
  for (const [index, item] of [...queue.children].entries()) {
    const button = item.querySelector('button');
    if (tracks[index] === current) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
}

function failed() {
  if (!current || !audio.getAttribute('src')) return;
  playbackState();
  status.textContent = '这首歌暂时无法播放，请重试或切换曲目。';
  if (panel.hidden) expand(true);
}

async function start(track) {
  if (!track) return;
  status.textContent = '';
  const src = '/media/' + track.mediaId;
  current = track;
  if (audio.getAttribute('src') !== src || audio.error) audio.src = src;
  describe();
  try {
    await audio.play();
  } catch (error) {
    if (error.name !== 'AbortError' && current === track) failed();
  }
}

function step(offset) {
  if (tracks.length === 1) audio.currentTime = 0;
  start(tracks[(tracks.indexOf(current) + offset + tracks.length) % tracks.length]);
}
function toggle() {
  if (audio.paused) start(current);
  else audio.pause();
}
play.addEventListener('click', toggle);
quick.addEventListener('click', toggle);
get('.radio-prev').addEventListener('click', () => step(-1));
get('.radio-next').addEventListener('click', () => step(1));
audio.addEventListener('ended', () => step(1));
audio.addEventListener('error', failed);
for (const event of ['play', 'pause']) audio.addEventListener(event, () => {
  playbackState();
  if (current) describe();
});

function render(songs) {
  const playing = !audio.paused;
  const retained = songs.find(song => song.mediaId === current?.mediaId);
  tracks = songs;
  current = retained || tracks[0];
  if (!retained && audio.hasAttribute('src')) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  radio.hidden = false;
  get('.radio-body').hidden = quick.hidden = !current;
  status.textContent = current ? '' : '还没有上架的音乐。';
  retry.hidden = true;
  get('.radio-queue-head span').textContent = tracks.length + ' 首';
  queue.replaceChildren();
  for (const [index, track] of tracks.entries()) {
    const item = node('li');
    const button = node('button');
    button.type = 'button';
    button.append(node('span', 'radio-position', String(index + 1).padStart(2, '0')),
      node('span', 'radio-song', track.title), node('small', '', track.artist));
    button.addEventListener('click', () => track === current ? toggle() : start(track));
    item.append(button);
    queue.append(item);
  }
  playbackState();
  if (current) {
    describe();
    if (!retained && playing) start(current);
  } else {
    open.title = get('.radio-caption').textContent = '春日部电台';
  }
}

async function refresh() {
  request?.abort();
  const next = new AbortController();
  request = next;
  try {
    const songs = await api('/music', { signal: next.signal });
    if (!next.signal.aborted) render(songs);
  } catch {
    if (next.signal.aborted) return;
    radio.hidden = false;
    status.textContent = '暂时无法读取歌单。';
    retry.hidden = false;
  }
}
retry.addEventListener('click', refresh);
window.addEventListener('storage', event => {
  if (event.key === 'kasukabe:music-revision') refresh();
});
window.addEventListener('focus', refresh);
refresh();
