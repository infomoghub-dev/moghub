'use strict';
// Sharing: a link that opens straight on a profile, and a picture card to post.

const SITE = 'moghub.eu';
const shareUrl = name => `${location.origin}${location.pathname}?u=${encodeURIComponent(name)}`;

/* ---------- Link ---------- */
async function shareLink(name){
  const mine = me && me.name === name;
  const url = shareUrl(name), text = mine ? 'Vote for me on MogHub' : `Vote for ${name} on MogHub`;
  if (navigator.share) {
    try { return await navigator.share({title: 'MogHub', text, url}); }
    catch (e) { if (e.name === 'AbortError') return; }   // closed the share menu
  }
  try { await navigator.clipboard.writeText(url); toast('Link copied'); }
  catch {
    showModal(`<div class="pad"><h2>Your link</h2><p class="muted">Press and hold to copy it.</p>
      <input readonly aria-label="Profile link" value="${esc(url)}"></div>`);
  }
}

/* ---------- Card ---------- */
const STATS = {votes: 'Votes', percent: 'Vote share', rank: 'Rank', week: 'This week', none: 'No numbers'};
const LOOKS = {
  dark: {label: 'Black', top: '#2a0f11', bottom: '#0a0a0a', accent: '#C0272D', ink: '#ffffff', soft: '#b9b2aa', button: '#C0272D', buttonInk: '#ffffff'},
  red:  {label: 'Red',   top: '#d8333a', bottom: '#7c1217', accent: '#ffffff', ink: '#ffffff', soft: '#ffdcdd', button: '#ffffff', buttonInk: '#111111'},
  gold: {label: 'Gold',  top: '#3a2c0b', bottom: '#0c0a05', accent: '#e3bd55', ink: '#ffffff', soft: '#f1dfaa', button: '#e3bd55', buttonInk: '#1d1402'}
};
let choice = {stat: 'votes', look: 'dark'};
let card = null;             // {name, photo, logo, blob}
let drawing = 0;

function statText(p){
  const total = people.reduce((sum, x) => sum + x.votes, 0);
  switch (choice.stat) {
    case 'votes':   return [String(p.votes), unit(p.votes)];
    case 'percent': return [(total ? Math.round(p.votes / total * 100) : 0) + '%', 'of all votes'];
    case 'rank':    return ['#' + p.rank, 'on the leaderboard'];
    case 'week':    return ['+' + p.week, 'votes this week'];
    default:        return null;
  }
}

function loadImage(src){
  return new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

// Fetched as a file (skipping the cache) so the picture can be saved from the canvas
async function loadPhoto(p){
  if (!p.photo) return loadImage(initials(p.name));
  const res = await fetch(photoUrl(p), {cache: 'reload'});
  if (!res.ok) throw new Error('Could not load the photo. Try again.');
  const url = URL.createObjectURL(await res.blob());
  const image = await loadImage(url);
  URL.revokeObjectURL(url);
  return image;
}

function box(g, x, y, w, h, r){
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);         g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// Shrinks the text until it fits
function write(g, text, x, y, size, maxWidth, color, family = '"Bebas Neue", Impact, sans-serif', weight = 400){
  do { g.font = `${weight} ${size}px ${family}`; } while (g.measureText(text).width > maxWidth && (size -= 4) > 20);
  g.fillStyle = color;
  g.fillText(text, x, y);
}

// 1080 x 1920, the TikTok size. The bottom stays empty because the app covers it.
function drawCard(p){
  const look = LOOKS[choice.look], stat = statText(p);
  const c = document.createElement('canvas');
  c.width = 1080; c.height = 1920;
  const g = c.getContext('2d');
  const cond = '"Barlow Condensed", "Arial Narrow", sans-serif';

  const bg = g.createLinearGradient(0, 0, 0, 1920);
  bg.addColorStop(0, look.top); bg.addColorStop(.75, look.bottom);
  g.fillStyle = bg; g.fillRect(0, 0, 1080, 1920);
  g.textAlign = 'center'; g.textBaseline = 'alphabetic';

  if (card.logo) {
    const h = 170, w = card.logo.width * h / card.logo.height;
    g.drawImage(card.logo, (1080 - w) / 2, 70, w, h);
  } else write(g, 'MOGHUB', 540, 200, 140, 900, look.ink);

  // photo, cropped to fill; taller when there is no number under the name
  const ph = stat ? 850 : 1000, pw = ph * .8, px = (1080 - pw) / 2, py = 280;
  g.save();
  box(g, px, py, pw, ph, 36); g.clip();
  const k = Math.max(pw / card.photo.width, ph / card.photo.height);
  g.drawImage(card.photo, px + (pw - card.photo.width * k) / 2, py + (ph - card.photo.height * k) / 2, card.photo.width * k, card.photo.height * k);
  g.restore();
  box(g, px, py, pw, ph, 36);
  g.lineWidth = 8; g.strokeStyle = look.accent; g.stroke();

  let y = py + ph + 125;
  write(g, p.name.toUpperCase(), 540, y, 130, 940, look.ink);
  if (stat) {
    y += 190;
    write(g, stat[0], 540, y, 210, 940, look.ink);
    y += 62;
    write(g, stat[1].toUpperCase(), 540, y, 52, 940, look.soft, cond, 600);
  }

  box(g, 210, 1555, 660, 120, 18);
  g.fillStyle = look.button; g.fill();
  write(g, isMe(p) ? 'VOTE FOR ME' : 'VOTE NOW', 540, 1641, 80, 600, look.buttonInk);
  write(g, SITE, 540, 1755, 72, 900, look.ink);
  return c;
}

async function renderCard(){
  const run = ++drawing, p = card && ranked().find(p => p.name === card.name);
  if (!p) return;
  $('card-save').disabled = $('card-share').disabled = true;
  const canvas = drawCard(p);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (run !== drawing || !$('card-preview')) return;
  if (!blob) return toast('Could not make the picture. Try again.');
  card.blob = blob;
  // a data address, so "press and hold to save" works too
  $('card-preview').src = canvas.toDataURL('image/png');
  $('card-save').disabled = $('card-share').disabled = false;
}

const chips = (kind, options) => `<div class="chips" role="group">${Object.entries(options).map(([key, label]) =>
  `<button type="button" data-${kind}="${key}" aria-pressed="${choice[kind] === key}">${label}</button>`).join('')}</div>`;

async function cardSheet(name){
  const p = ranked().find(p => p.name === name);
  if (!p) return toast('That profile is not on the leaderboard');
  opened = null;
  if (p.rank > 1 && choice.look === 'gold') choice.look = 'dark';
  const looks = Object.fromEntries(Object.entries(LOOKS)
    .filter(([key]) => key !== 'gold' || p.rank === 1).map(([key, look]) => [key, look.label]));
  card = null;
  const canShare = !!navigator.canShare?.({files: [new File([''], 'card.png', {type: 'image/png'})]});
  showModal(`<div class="pad card-maker">
    <h2>${isMe(p) ? 'Your share card' : 'Share card: ' + esc(p.name)}</h2>
    <img id="card-preview" alt="Preview of the share card">
    <span class="muted">Show</span>${chips('stat', STATS)}
    <span class="muted">Colour</span>${chips('look', looks)}
    <div class="actions">
      <button class="btn red" id="card-save" disabled>Download</button>
      <button class="btn" id="card-share" disabled ${canShare ? '' : 'hidden'}>Share picture</button>
      <button class="btn" id="card-link">Copy or share link</button>
    </div>
    <p class="note">If Download does nothing (inside TikTok or Instagram), press and hold the picture and save it, or open ${SITE} in your normal browser.</p>
  </div>`);
  try {
    await Promise.all([document.fonts?.load('400 100px "Bebas Neue"'), document.fonts?.load('600 50px "Barlow Condensed"')]).catch(() => {});
    const [photo, logo] = await Promise.all([loadPhoto(p), loadImage('Logo-1.png')]);
    if (!photo) throw new Error('Could not load the photo. Try again.');
    if (opened !== null || !$('card-preview')) return;
    card = {name: p.name, photo, logo};
    await renderCard();
  } catch (e) { toast(e.message); }
}

function saveCard(){
  if (!card?.blob) return;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(card.blob);
  link.download = `moghub-${card.name}-${choice.stat}.png`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  toast('Picture downloaded');
}

async function shareCard(){
  if (!card?.blob) return;
  const file = new File([card.blob], `moghub-${card.name}.png`, {type: 'image/png'});
  try { await navigator.share({files: [file]}); }
  catch (e) { if (e.name !== 'AbortError') toast('Sharing did not work. Use Download.'); }
}

$('modal').addEventListener('click', e => {
  const b = e.target.closest('[data-stat],[data-look]');
  if (!b) return;
  const kind = b.dataset.stat ? 'stat' : 'look';
  choice[kind] = b.dataset[kind];
  b.parentNode.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
  renderCard();
});

Object.assign(CLICKS, {
  'share-link': () => shareLink($('share-link').dataset.name),
  'share-mine': () => shareLink(me.name),
  'share-card': () => cardSheet($('share-card').dataset.name),
  'my-card': () => cardSheet(me.name),
  'card-link': () => shareLink(card ? card.name : me?.name),
  'card-save': saveCard,
  'card-share': shareCard
});

/* ---------- Opening a shared link ---------- */
let linked = new URLSearchParams(location.search).get('u');
function openLinked(){
  if (!linked || !loaded || offline) return;
  const p = people.find(x => x.name.toLowerCase() === linked.toLowerCase());
  linked = null;
  history.replaceState(null, '', location.pathname);
  if (p) profileSheet(p.name);
  else toast('That profile is not on the leaderboard');
}
