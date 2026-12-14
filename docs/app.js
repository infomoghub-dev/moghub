'use strict';

const $ = id => document.getElementById(id);
const CONFIG = window.MOGHUB;
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const API = (LOCAL ? 'http://localhost:8787' : CONFIG.apiUrl).replace(/\/$/, '');
const COOLDOWN = 12 * 36e5;
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// Browser storage holds only the login token and the vote timer
const store = {
  get(k){ try { return JSON.parse(localStorage.getItem('moghub-' + k)); } catch { return null; } },
  set(k, v){ try { v === null ? localStorage.removeItem('moghub-' + k) : localStorage.setItem('moghub-' + k, JSON.stringify(v)); } catch {} }
};

let token = store.get('token');
let me = null;               // the logged-in account, from the server
let people = [];             // the leaderboard, from the server
let loaded = false, offline = false;
let view = 'home', sort = 'votes', mode = 'register';

/* ---------- Server ---------- */
async function api(path, {method = 'GET', body} = {}){
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body instanceof Blob) headers['Content-Type'] = 'image/jpeg';
  else if (body) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
  let res;
  try { res = await fetch(API + path, {method, headers, body}); }
  catch { throw new Error("Can't reach the server. Try again in a moment."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token) signedOut();
    throw Object.assign(new Error(data.error || 'Something went wrong.'), {data});
  }
  return data;
}

async function refresh(){
  try {
    people = (await api('/api/leaderboard')).people;
    offline = false;
  } catch { offline = true; }
  if (token) { try { me = await api('/api/me'); } catch {} }
  loaded = true;
  render();
}

// Turn the password into a key in the browser, so the password itself is never sent
async function passwordKey(name, password){
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', iterations: 310000,
    salt: enc.encode('moghub:' + name.toLowerCase())}, base, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function signedOut(){
  token = null; me = null;
  store.set('token', null);
  render();
}

/* ---------- Pieces ---------- */
// Shown when someone has no photo
const initials = name => 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500"><rect width="400" height="500" fill="#1d1b1a"/><text x="200" y="300" text-anchor="middle" font-family="Bebas Neue,Bahnschrift,Impact,sans-serif" font-size="170" fill="#8d877f">${esc(name.slice(0, 2).toUpperCase())}</text></svg>`);
const photoUrl = p => p.photo ? `${API}/api/photo/${encodeURIComponent(p.photo)}` : initials(p.name);
const img = p => `<img class="ph" src="${esc(photoUrl(p))}" alt="" loading="lazy">`;
const stag = i => `style="--i:${Math.min(i, 12)}"`;
const isMe = p => me && p.name === me.name;
const unit = n => n === 1 ? 'vote' : 'votes';

function ranked(by = 'votes'){
  return [...people].sort((a, b) => b[by] - a[by] || a.name.localeCompare(b.name)).map((p, i) => ({...p, rank: i + 1}));
}
// The gold effect goes to whoever leads the all-time board
const champ = p => { const top = ranked()[0]; return top && top.votes > 0 && top.name === p.name ? ' champ' : ''; };

function nextVoteAt(){
  const local = store.get('vote');
  return Math.max(local ? local.at + COOLDOWN : 0, me ? me.nextVoteAt : 0);
}
const canVote = () => Date.now() >= nextVoteAt();

function voteButton(p){
  if (isMe(p)) return `<button class="btn" disabled>That's you</button>`;
  return canVote()
    ? `<button class="btn red" data-vote="${esc(p.name)}">Vote</button>`
    : `<button class="btn" disabled>Vote used</button>`;
}

function emptyBoard(){
  if (!loaded) return `<div class="empty">Loading...</div>`;
  if (offline) return `<div class="empty">Can't reach the server right now.<button class="btn" id="retry">Try again</button></div>`;
  return `<div class="empty">Nobody is on the leaderboard yet.<button class="btn red" data-go="account">Be the first</button></div>`;
}

/* ---------- Views ---------- */
function renderHome(){
  const e = CONFIG.event;
  $('banner').innerHTML = e
    ? `<div><h1>${esc(e.title)}</h1><p>${esc(e.text)}</p><button class="btn" data-go="vote">Vote now</button></div>
       ${e.ends ? `<div><div>Ends in</div><div class="clock" id="event-clock"></div></div>` : ''}`
    : `<div><h1>Who's on top?</h1><p>Vote for someone every 12 hours. No account needed. Want to be on the board yourself? Make one and join.</p><button class="btn" data-go="vote">Vote now</button></div>`;

  const [first, ...rest] = ranked().slice(0, 5);
  $('top5').className = first ? `top5 stagger${rest.length ? '' : ' solo'}` : '';
  $('top5').innerHTML = !first ? emptyBoard() : `
    <button class="leader${champ(first)}" data-open="${esc(first.name)}" ${stag(0)}><span class="frame">${img(first)}</span>
      <div class="over"><div class="big">#1 ${esc(first.name)}</div><div class="count inline huge">${first.votes}<small>${unit(first.votes)}</small></div></div>
    </button>` + (rest.length ? `<div class="rows">${rest.map((p, i) => `
      <button class="panel row" data-open="${esc(p.name)}" ${stag(i + 1)}>
        <span class="rk">${p.rank}</span>${img(p)}<span class="nm">${esc(p.name)}</span><span class="count">${p.votes}<small>${unit(p.votes)}</small></span>
      </button>`).join('')}</div>` : '');
}

function renderBoard(){
  const q = $('search').value.trim().toLowerCase();
  const list = ranked(sort).filter(p => p.name.toLowerCase().includes(q));
  const top = q ? [] : list.slice(0, 3);
  const score = p => sort === 'week' ? p.week : p.votes;
  const label = p => sort === 'week' ? 'this week' : unit(p.votes);

  $('podium').hidden = !top.length;
  $('podium').innerHTML = top.map((p, i) => `
    <div class="panel pod p${i + 1}${champ(p)}" data-open="${esc(p.name)}" tabindex="0" ${stag(i)}>
      <div class="shot">${img(p)}<span class="place">${i + 1}</span></div>
      <div class="info"><span class="nm">${esc(p.name)}</span><span class="count">${score(p)}<small>${label(p)}</small></span>${voteButton(p)}</div>
    </div>`).join('');

  $('table').innerHTML = list.slice(top.length).map((p, i) => `
    <div class="row${isMe(p) ? ' me' : ''}" data-open="${esc(p.name)}" tabindex="0" ${stag(i)}>
      <span class="rk">${p.rank}</span>${img(p)}<span class="nm">${esc(p.name)}</span>
      <span class="up">+${p.week} wk</span><span class="count">${score(p)}<small>${label(p)}</small></span>${voteButton(p)}
    </div>`).join('') || (top.length ? '' : people.length ? '<div class="empty">No one by that name.</div>' : emptyBoard());
}

function renderVote(){
  const q = $('vsearch').value.trim().toLowerCase();
  const list = ranked().filter(p => !isMe(p) && p.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  $('hint').innerHTML = me
    ? 'Your timer is saved to your account.'
    : 'You can vote without an account. <button class="link" data-go="account">Create one</button> to get your own profile.';
  $('cards').innerHTML = list.map((p, i) => `
    <article class="panel card${champ(p)}" ${stag(i)}>
      <button class="open" data-open="${esc(p.name)}" aria-label="View ${esc(p.name)}">${img(p)}</button>
      <div class="body"><div class="nm"><span class="muted">#${p.rank}</span> ${esc(p.name)}</div>
        <div class="foot"><span class="count inline">${p.votes}<small>${unit(p.votes)}</small></span>${voteButton(p)}</div></div>
    </article>`).join('') || (people.length ? '<div class="empty">No one else by that name.</div>' : emptyBoard());
}

function renderAccount(){
  $('auth').hidden = !!token;
  if (!me) { $('profile').innerHTML = token ? '<div class="empty">Loading your account...</div>' : ''; return; }
  const rank = ranked().find(isMe)?.rank;
  $('profile').innerHTML = `
    <div class="prof">
      <div class="photo">${img(me)}
        <label class="btn">${me.photo ? 'Change photo' : 'Add a photo'}<input type="file" id="photo" accept="image/*"></label>
        ${me.photo ? '<button class="link" id="remove-photo">Remove photo</button>' : ''}
      </div>
      <div>
        <h1>${esc(me.name)}</h1>
        <span class="badge${me.listed ? ' live' : ''}">${me.listed ? 'On the leaderboard' : 'Spectator'}</span>
        ${me.banned ? '<div class="panel box">This account has been blocked from the leaderboard.</div>'
        : me.listed ? `
        <div class="panel box">
          <div class="nums"><div><b>${rank ? '#' + rank : '-'}</b><span>Rank</span></div><div><b>${me.votes}</b><span>Votes received</span></div></div>
          <p class="muted">Your username and photo are public and people can vote for you.</p>
          <button class="btn" id="delist">Leave the leaderboard</button>
        </div>` : `
        <div class="panel box">
          <h2>You're a spectator</h2>
          <p class="muted">Nobody can see you or vote for you. Join the leaderboard if you want to be voted for.</p>
          <button class="btn red" id="enlist">Join the leaderboard</button>
        </div>`}
        <div class="actions" style="margin-top:22px"><button class="btn" id="logout">Log out</button></div>
        <div class="panel box danger">
          <h2>Danger zone</h2>
          <p class="muted">Deleting removes your account, photo and votes for good.</p>
          <button class="btn" id="delete">Delete account...</button>
        </div>
      </div>
    </div>`;
}

const VIEWS = {home: renderHome, board: renderBoard, vote: renderVote, shop(){}, account: renderAccount};

function render(){
  VIEWS[view]();
  $('who').textContent = me ? me.name : 'Log in';
  tick();
}

function moveInk(){
  const b = document.querySelector(`nav [data-go="${view}"]`);
  $('ink').style.width = b.offsetWidth + 'px';
  $('ink').style.transform = `translateX(${b.offsetLeft}px)`;
}

let enterTimer;
function go(next){
  closeModal();
  $('nudge').hidden = true;
  view = next;
  document.querySelectorAll('.view').forEach(v => { v.classList.toggle('on', v.id === view); v.classList.remove('enter'); });
  document.querySelectorAll('nav button').forEach(b => b.dataset.go === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  const el = $(view);
  el.scrollTop = 0;
  render();
  el.classList.add('enter');
  clearTimeout(enterTimer);
  enterTimer = setTimeout(() => el.classList.remove('enter'), 1200);
  moveInk();
}

/* ---------- Timers ---------- */
const pad = n => String(Math.floor(n)).padStart(2, '0');
const clock = ms => `${pad(ms / 36e5)}:${pad(ms % 36e5 / 6e4)}:${pad(ms % 6e4 / 1000)}`;
function tick(){
  $('timer').textContent = canVote() ? 'Ready' : 'Next in ' + clock(nextVoteAt() - Date.now());
  const bar = $('timer').closest('.status');
  bar.classList.toggle('ready', canVote());
  bar.style.setProperty('--p', canVote() ? 1 : Math.max(0, 1 - (nextVoteAt() - Date.now()) / COOLDOWN).toFixed(5));
  const c = $('event-clock');
  if (c) {
    const left = Math.max(0, new Date(CONFIG.event.ends) - Date.now());
    c.textContent = `${Math.floor(left / 864e5)}d ${clock(left % 864e5)}`;
  }
}

/* ---------- Pop-ups ---------- */
let opened = null;
function showModal(html){ $('modal').innerHTML = html; $('scrim').classList.add('on'); }
function closeModal(){ opened = null; $('scrim').classList.remove('on'); }

function profileSheet(name){
  const p = ranked().find(p => p.name === name); if (!p) return closeModal();
  opened = name;
  showModal(`<div class="sheet"><div class="portrait${champ(p)}">${img(p)}</div><div class="pad">
    <h1>${esc(p.name)}</h1>
    <div class="nums"><div><b>#${p.rank}</b><span>Rank</span></div><div><b>${p.votes}</b><span>Votes</span></div><div><b>+${p.week}</b><span>This week</span></div></div>
    <div class="actions">${voteButton(p)}</div>
    ${isMe(p) ? '' : `<div><button class="link" data-report="${esc(p.name)}">Report this profile</button></div>`}
  </div></div>`);
}

function reportSheet(name){
  opened = null;
  showModal(`<form class="pad" id="report-form" data-name="${esc(name)}">
    <h2>Report ${esc(name)}</h2>
    <select id="reason" aria-label="Reason">
      <option value="fake">Fake, or not their own photo</option><option value="underage">Looks under 18</option>
      <option value="offensive">Offensive content</option><option value="other">Something else</option>
    </select>
    <button class="btn red">Send report</button></form>`);
}

function enlistSheet(){
  showModal(`<form class="pad" id="enlist-form">
    <h2>Join the leaderboard</h2>
    <p class="muted">This makes your username${me.photo ? ' and photo' : ''} public. Anyone can see you and vote for you.</p>
    <label class="check"><input type="checkbox" required>I am 18 or older.</label>
    <label class="check"><input type="checkbox" required>Any photo I use is of me, and I agree to being ranked publicly.</label>
    <div class="actions"><button class="btn red">Yes, put me on the board</button><button type="button" class="link" data-close>Stay a spectator</button></div>
  </form>`);
}

function delistSheet(){
  showModal(`<div class="pad">
    <h2>Leave the leaderboard?</h2>
    <p class="muted">You disappear from the board and nobody can vote for you. Your ${me.votes} ${unit(me.votes)} are kept in case you come back.</p>
    <div class="actions"><button class="btn red" data-close>Stay on the board</button><button class="btn" id="delist-yes">Yes, take me off</button></div>
  </div>`);
}

// Deleting takes three deliberate steps
function deleteSheet(){
  showModal(`<div class="pad">
    <h2>Delete your account?</h2>
    <p class="muted">Step 1 of 2. Your account, photo and votes are removed for good. This can't be undone.</p>
    <div class="actions"><button class="btn red" data-close>Keep my account</button><button class="btn" id="delete-next">Continue</button></div>
  </div>`);
}
function deleteConfirm(){
  showModal(`<form class="pad" id="delete-form">
    <h2>Confirm deletion</h2>
    <p class="muted">Step 2 of 2. Type your username <b>${esc(me.name)}</b> and your password.</p>
    <input id="del-name" placeholder="Username" aria-label="Username" autocomplete="off" required>
    <input id="del-pass" type="password" placeholder="Password" aria-label="Password" autocomplete="current-password" required>
    <div class="actions"><button class="btn" id="del-submit" disabled>Delete forever</button><button type="button" class="btn red" data-close>Keep my account</button></div>
    <p class="error" role="alert"></p>
  </form>`);
  $('del-name').oninput = () => $('del-submit').disabled = $('del-name').value !== me.name;
}

// A random id for this browser, so it can answer the poll once
function deviceId(){
  let id = store.get('device');
  if (!id) {
    id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
    store.set('device', id);
  }
  return id;
}

const POLL = 'next-update-1';        // use a new name here and in the server to ask a new question
const pollDone = () => store.get('poll') === POLL;

function pollSheet(){
  opened = null;
  if (pollDone()) return showModal(`<div class="pad"><h2>Thanks for voting</h2>
    <p class="muted">Your answer is in. It helps decide what comes in the next update.</p>
    <div class="actions"><button class="btn" data-close>Close</button></div></div>`);
  showModal(`<form class="pad" id="poll-form">
    <h2>What should we add next?</h2>
    <p class="muted">Pick one. Everyone can answer once. Nothing is for sale yet.</p>
    <label class="poll-option"><b><input type="radio" name="choice" value="cosmetics" required>Exclusive tags and frames</b>
      <span>Special badges next to your name and custom frames around your photo, so your profile stands out on the leaderboard. Looks only: they don't change votes or rank.</span></label>
    <label class="poll-option"><b><input type="radio" name="choice" value="boosts">Buying votes and boosts</b>
      <span>Buy extra votes to give whenever you like, or a boost that makes every vote for a profile count double for a while. These do change the ranking.</span></label>
    <button class="btn red">Send my answer</button>
  </form>`);
}

function rulesSheet(){
  showModal(`<div class="pad">
    <h2>Privacy &amp; rules</h2>
    <p>You must be 18 or older to be on the leaderboard. Only upload photos of yourself. No nudity, hate or harassment. Profiles that break the rules are removed.</p>
    <p class="muted">We store your username, a scrambled version of your password, your photo if you add one, votes, your answer to polls and the launch headcount (with a random id for your browser). To limit abuse we keep a scrambled version of your IP address for up to two days. Your browser keeps your login and vote timer. Delete your account any time on the Account page.</p>
    <p class="muted">Questions or removal requests: ${esc(CONFIG.contact)}</p>
  </div>`);
}

let toastTimer;
function toast(msg){
  $('toast').textContent = msg;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 2600);
}

/* ---------- Actions ---------- */
let busy = false;
async function run(task){
  if (busy) return;
  busy = true;
  try { await task(); }
  catch (e) { toast(e.message); }
  finally { busy = false; }
}

const cast = name => run(async () => {
  if (!canVote()) return;
  try {
    const {nextVoteAt} = await api('/api/vote', {method: 'POST', body: {name}});
    store.set('vote', {at: nextVoteAt - COOLDOWN});
    if (me) me.nextVoteAt = nextVoteAt;
  } catch (e) {
    if (e.data?.nextVoteAt) store.set('vote', {at: e.data.nextVoteAt - COOLDOWN});
    render();
    throw e;
  }
  const p = people.find(p => p.name === name);
  if (p) { p.votes++; p.week++; }
  render();
  if (opened) profileSheet(opened);
  document.querySelectorAll(`.view.on [data-open="${CSS.escape(name)}"]`).forEach(x => (x.closest('.card') || x).classList.add('flash'));
  toast(`Voted for ${name}`);
  if (!token) $('nudge').hidden = false;
});

// Crop to 4:5 and shrink in the browser before uploading
function shrink(file){
  return new Promise((resolve, reject) => {
    const im = new Image(), url = URL.createObjectURL(file);
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = 480; c.height = 600;
      const k = Math.max(480 / im.width, 600 / im.height);
      c.getContext('2d').drawImage(im, (480 - im.width * k) / 2, (600 - im.height * k) / 2, im.width * k, im.height * k);
      URL.revokeObjectURL(url);
      c.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not read that photo.')), 'image/jpeg', .82);
    };
    im.onerror = () => reject(new Error('That file is not a photo this browser can read.'));
    im.src = url;
  });
}

async function account(path, options){
  me = await api(path, options);
  closeModal();
  await refresh();
}

document.addEventListener('change', e => {
  if (e.target.id !== 'photo' || !e.target.files[0]) return;
  run(async () => {
    await account('/api/photo', {method: 'PUT', body: await shrink(e.target.files[0])});
    toast('Photo saved');
  });
});

document.addEventListener('submit', e => {
  e.preventDefault();
  const form = e.target;
  if (form.id === 'form') run(async () => {
    const name = $('user').value.trim(), button = $('submit');
    button.disabled = true;
    $('form-error').textContent = '';
    try {
      const res = await api('/api/' + mode, {method: 'POST', body: {name, key: await passwordKey(name, $('pass').value)}});
      token = res.token; me = res.me;
      store.set('token', token);
      form.reset();
      showPassword(false);
      await refresh();
      toast(mode === 'register' ? 'Account created. You are a spectator.' : 'Welcome back');
    } catch (error) {
      $('form-error').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  else if (form.id === 'enlist-form') run(async () => {
    await account('/api/listing', {method: 'POST', body: {listed: true, adult: true}});
    toast('You are on the leaderboard');
  });
  else if (form.id === 'poll-form') run(async () => {
    try {
      await api('/api/poll', {method: 'POST', body: {choice: new FormData(form).get('choice'), device: deviceId()}});
    } catch (error) {
      if (!error.data?.answered) throw error;
    }
    store.set('poll', POLL);
    pollSheet();
  });
  else if (form.id === 'report-form') run(async () => {
    await api('/api/report', {method: 'POST', body: {name: form.dataset.name, reason: $('reason').value}});
    closeModal();
    toast('Thanks, we will take a look');
  });
  else if (form.id === 'delete-form') run(async () => {
    if ($('del-name').value !== me.name) return;
    try {
      await api('/api/account', {method: 'DELETE', body: {key: await passwordKey(me.name, $('del-pass').value)}});
    } catch (error) {
      form.querySelector('.error').textContent = error.message;
      return;
    }
    closeModal();
    signedOut();
    await refresh();
    toast('Your account is deleted');
  });
});

function showPassword(show){
  $('pass').type = show ? 'text' : 'password';
  $('show-pass').textContent = show ? 'Hide' : 'Show';
  $('show-pass').setAttribute('aria-pressed', show);
}

const CLICKS = {
  'show-pass': () => showPassword($('pass').type === 'password'),
  'im-in': () => imIn(),
  enlist: enlistSheet,
  delist: delistSheet,
  'delist-yes': () => run(async () => {
    await account('/api/listing', {method: 'POST', body: {listed: false}});
    toast('You are a spectator again');
  }),
  'remove-photo': () => run(async () => {
    await account('/api/photo', {method: 'DELETE'});
    toast('Photo removed');
  }),
  logout: () => run(async () => {
    await api('/api/logout', {method: 'POST'}).catch(() => {});
    signedOut();
    toast('Logged out');
  }),
  delete: deleteSheet,
  'delete-next': deleteConfirm,
  retry: () => run(refresh),
  rules: rulesSheet,
  poll: pollSheet,
  close: closeModal,
  'nudge-close': () => $('nudge').hidden = true
};

document.addEventListener('click', e => {
  const t = e.target.closest('[data-vote],[data-report],[data-go],[data-close],[data-open],button[id]');
  if (!t) return;
  const d = t.dataset;
  if (d.vote) cast(d.vote);
  else if (d.report) reportSheet(d.report);
  else if (d.go) go(d.go);
  else if ('close' in d) closeModal();
  else if (d.open) profileSheet(d.open);
  else CLICKS[t.id]?.();
});

$('scrim').onclick = e => { if (e.target === $('scrim')) closeModal(); };
addEventListener('keydown', e => {
  if (e.key === 'Escape') closeModal();
  if (e.key === 'Enter' && e.target.matches('div[data-open]')) profileSheet(e.target.dataset.open);
});
$('search').oninput = renderBoard;
$('vsearch').oninput = renderVote;
$('sort').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  sort = b.dataset.s;
  $('sort').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
  renderBoard();
};
$('mode').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  mode = b.dataset.m;
  $('mode').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
  const creating = mode === 'register';
  $('submit').textContent = creating ? 'Create account' : 'Log in';
  $('pass').autocomplete = creating ? 'new-password' : 'current-password';
  $('pass').placeholder = creating ? 'Password (8+ characters)' : 'Password';
  $('norecover').hidden = !creating;
  $('form-error').textContent = '';
};

/* ---------- Launch countdown ---------- */
// The server decides when the site opens; this screen only shows it
let launchAt = Date.parse(CONFIG.launchAt || '') || 0;
let skew = 0;                // server clock minus this device's clock
let coming = null, started = false, asked = 0;
const GOALS = [50, 100, 250, 500, 1000, 2500, 5000, 10000];
const timeLeft = () => launchAt - (Date.now() + skew);

function syncGate(){
  const left = timeLeft(), shut = left > 0;
  document.body.classList.toggle('prelaunch', shut);
  $('gate').hidden = !shut;
  document.querySelectorAll('header, main').forEach(el => el.inert = shut);
  if (!shut) {
    if (!started) { started = true; go('home'); refresh(); }
    return;
  }
  started = false;
  $('cd-d').textContent = Math.floor(left / 864e5);
  $('cd-h').textContent = pad(left % 864e5 / 36e5);
  $('cd-m').textContent = pad(left % 36e5 / 6e4);
  $('cd-s').textContent = pad(left % 6e4 / 1000);
  if (Date.now() - asked > 30000) checkLaunch();
}

async function checkLaunch(){
  asked = Date.now();
  try {
    const data = await api('/api/launch');
    launchAt = data.launchAt;
    skew = data.now - Date.now();
    showComing(data.coming);
    syncGate();
  } catch {}
}

function showComing(n){
  if (Number.isFinite(n)) coming = n;
  const done = !!store.get('coming');
  $('im-in').disabled = done;
  $('im-in').textContent = done ? "You're counted in" : "I'll be there";
  if (coming === null) return;
  const goal = GOALS.find(g => g > coming) || (Math.floor(coming / 10000) + 1) * 10000;
  $('coming').textContent = coming;
  $('coming-text').textContent = coming === 1 ? 'person will be there' : 'people will be there';
  $('meter').style.width = coming / goal * 100 + '%';
  $('goal').textContent = `Next goal: ${goal}`;
}

const imIn = () => run(async () => {
  const data = await api('/api/coming', {method: 'POST', body: {device: deviceId()}});
  store.set('coming', true);
  showComing(data.coming);
});

function setUpGate(){
  $('tiktok').href = CONFIG.tiktok || 'https://www.tiktok.com/@royalmog6';
  if (launchAt) {
    const options = {weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'};
    $('local').textContent = 'Your time: ' + new Date(launchAt).toLocaleString('en-GB', options);
  }
  showComing();
  syncGate();
  checkLaunch();
}

/* ---------- Champion sparkles ---------- */
const PAD = 24;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
function around(w, h, pos){
  let d = ((pos % 1) + 1) % 1 * 2 * (w + h);
  if (d < w) return [d, 0];
  if ((d -= w) < h) return [w, d];
  if ((d -= h) < w) return [w - d, h];
  return [0, h - (d - w)];
}
let lastPaint = 0;
function paint(ms){
  requestAnimationFrame(paint);
  if (ms - lastPaint < 32) return;
  lastPaint = ms;
  const t = ms / 1000;
  document.querySelectorAll('.view.on .champ, .scrim.on .champ').forEach(el => {
    const box = el.getBoundingClientRect();
    if (box.bottom < 0 || box.top > innerHeight) return;
    let c = el.querySelector(':scope > canvas.fx');
    if (!c) { c = document.createElement('canvas'); c.className = 'fx'; el.append(c); }
    const w = el.offsetWidth, h = el.offsetHeight, d = Math.min(devicePixelRatio || 1, 1.5);
    const cw = w + PAD * 2, ch = h + PAD * 2;
    if (c.width !== Math.round(cw * d) || c.height !== Math.round(ch * d)) {
      c.width = Math.round(cw * d); c.height = Math.round(ch * d);
      c.style.cssText = `width:${cw}px;height:${ch}px;left:${-PAD - el.clientLeft}px;top:${-PAD - el.clientTop}px`;
    }
    const g = c.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, cw, ch);
    g.translate(PAD, PAD);
    g.fillStyle = '#ffe08a';
    for (let i = 0; i < 7; i++) {
      const phase = t * .45 + i * .29;
      const [x, y] = around(w, h, i * .381 + Math.floor(phase) * .23);
      const r = Math.sin((phase % 1) * Math.PI) * 8;
      g.beginPath();
      g.moveTo(x, y - r); g.quadraticCurveTo(x, y, x + r, y); g.quadraticCurveTo(x, y, x, y + r);
      g.quadraticCurveTo(x, y, x - r, y); g.quadraticCurveTo(x, y, x, y - r);
      g.fill();
    }
  });
}
if (!calm) requestAnimationFrame(paint);

/* ---------- Start ---------- */
// Put a Logo-1.png next to index.html and it replaces the text logo
const logo = new Image();
logo.onload = () => { logo.alt = 'MogHub'; $('logo').replaceWith(logo); moveInk(); };
logo.src = 'Logo-1.png';

$('year').textContent = new Date().getFullYear();
let wasLocked = false;
setInterval(() => {
  if (!$('gate').hidden) syncGate();
  tick();
  if (wasLocked && canVote()) render();
  wasLocked = !canVote();
}, 1000);
addEventListener('resize', moveInk);
addEventListener('focus', () => { if (started && !busy && view !== 'account' && !$('scrim').classList.contains('on')) refresh(); });
document.fonts?.ready.then(moveInk);
go('home');
setUpGate();
