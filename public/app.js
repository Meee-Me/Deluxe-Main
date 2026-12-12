// Deluxe Main's page: sign in, create an account, continue to a Deluxe website,
// and the account home with every Deluxe website.
//
// The password never leaves this page: it is hashed here (PBKDF2-SHA256 with the
// account's salt, the same way Deluxe Drive always did, so older Drive accounts
// still sign in) and only that hash is sent.

const SESSION_KEY = 'deluxe.main.session';
const API = String(window.DELUXE_MAIN_API || '').replace(/\/+$/, '');
const ITERATIONS = 120000;
const $ = (selector) => document.querySelector(selector);

let session = loadSession();
let creating = false;
const params = new URLSearchParams(location.search);
const connecting = /\/connect$/.test(location.pathname.replace(/\/+$/, '')) && params.get('return');
let connectInfo = null;

/* ---------------- helpers ---------------- */

function loadSession() {
  try {
    const value = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (value && value.token && value.exp > Date.now()) return value;
  } catch (error) {
    /* storage blocked */
  }
  return null;
}

function saveSession(value) {
  session = value;
  try {
    if (value) localStorage.setItem(SESSION_KEY, JSON.stringify(value));
    else localStorage.removeItem(SESSION_KEY);
  } catch (error) {
    /* storage blocked: signed in for this visit only */
  }
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (session) headers.Authorization = `Bearer ${session.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  let data;
  // The hop to the server now and then answers 502/503/504 with no JSON (the request never arrived), so try again twice.
  for (let attempt = 0; ; attempt++) {
    try {
      response = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
    } catch (error) {
      throw new Error('Deluxe Main could not be reached. Check your connection.');
    }
    data = await response.json().catch(() => null);
    if (data || attempt >= 2 || ![502, 503, 504].includes(response.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
  }
  data = data || {};
  if (response.status === 401 && session && !path.startsWith('/api/auth/login')) {
    if (data.code === 'unauthorized') saveSession(null);
  }
  if (!response.ok) {
    const error = new Error(data.error || `Deluxe Main answered ${response.status}.`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
function fromHex(value) {
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return out;
}
const makeSalt = () => hex(crypto.getRandomValues(new Uint8Array(16)));
async function hashPassword(password, salt) {
  if (!window.crypto || !crypto.subtle) throw new Error('This browser cannot hash passwords securely. Open Deluxe Main over https.');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), { name: 'PBKDF2' }, false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: fromHex(salt), iterations: ITERATIONS, hash: 'SHA-256' }, key, 256);
  return hex(new Uint8Array(bits));
}
async function hashFor(name, password) {
  const { salt } = await api('/api/accounts/find', { method: 'POST', body: { name } });
  return hashPassword(password, salt);
}

// Each screen glides in when it appears.
function show(id) {
  for (const section of ['loading', 'auth', 'connect', 'home']) {
    const el = $(`#${section}`);
    const showing = section === id;
    if (showing && el.hidden) {
      el.classList.remove('enter');
      void el.offsetWidth;
      el.classList.add('enter');
    }
    el.hidden = !showing;
  }
  const user = session && session.user;
  $('#top-user').hidden = !user || id === 'home';
  if (user) $('#top-user').textContent = `Signed in as ${user.name}`;
}

function setError(el, message) {
  el.textContent = message || '';
  el.hidden = !message;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// A small form in a dialog. Resolves with the field values, or null.
function ask({ title, text = '', fields = [], ok = 'OK', danger = false, submit }) {
  const dialog = $('#dialog');
  $('#dialog-title').textContent = title;
  $('#dialog-text').textContent = text;
  $('#dialog-text').hidden = !text;
  const box = $('#dialog-fields');
  box.innerHTML = '';
  const inputs = fields.map((field) => {
    const label = document.createElement('label');
    label.textContent = field.label;
    const input = document.createElement('input');
    input.type = field.type || 'text';
    input.value = field.value || '';
    if (field.autocomplete) input.autocomplete = field.autocomplete;
    label.append(input);
    box.append(label);
    return input;
  });
  const okButton = $('#dialog-ok');
  okButton.textContent = ok;
  okButton.className = `btn ${danger ? 'danger' : 'primary'}`;
  setError($('#dialog-error'), '');

  return new Promise((resolve) => {
    const form = $('#dialog-form');
    const finish = (value) => {
      form.onsubmit = null;
      $('#dialog-cancel').onclick = null;
      dialog.close();
      resolve(value);
    };
    form.onsubmit = async (event) => {
      event.preventDefault();
      const values = inputs.map((input) => input.value);
      okButton.disabled = true;
      try {
        if (submit) await submit(values);
        finish(values);
      } catch (error) {
        setError($('#dialog-error'), error.message);
      } finally {
        okButton.disabled = false;
      }
    };
    $('#dialog-cancel').onclick = () => finish(null);
    dialog.oncancel = () => finish(null);
    dialog.showModal();
    if (inputs[0]) inputs[0].focus();
  });
}

/* ---------------- sign in / create account ---------------- */

function drawAuth() {
  $('.seg').dataset.mode = creating ? 'create' : 'signin';
  $('#seg-signin').setAttribute('aria-selected', String(!creating));
  $('#seg-create').setAttribute('aria-selected', String(creating));
  $('#auth-title').textContent = creating ? 'Create your Deluxe account' : 'Welcome back';
  $('#auth-submit').textContent = creating ? 'Create account' : 'Sign in';
  $('#auth-confirm-row').hidden = !creating;
  $('#auth-hint').hidden = !creating;
  $('#auth-password').autocomplete = creating ? 'new-password' : 'current-password';
  $('#auth-switch-text').textContent = creating ? 'Already have an account?' : 'New here?';
  $('#auth-switch').textContent = creating ? 'Sign in' : 'Create a Deluxe account';
  $('#auth-lead').textContent = creating
    ? 'Deluxe accounts are made only here. Use it to sign in to every Deluxe website.'
    : 'One Deluxe account for every Deluxe website. Older Deluxe Drive accounts sign in here too.';
}

$('#seg-signin').onclick = () => { if (creating) $('#auth-switch').click(); };
$('#seg-create').onclick = () => { if (!creating) $('#auth-switch').click(); };

// Show / hide a password.
for (const peek of document.querySelectorAll('.peek')) {
  peek.onclick = () => {
    const input = document.getElementById(peek.dataset.for);
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    peek.textContent = showing ? 'Show' : 'Hide';
    peek.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    input.focus();
  };
}

// A short message at the bottom of the screen.
let toastTimer = null;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

// The icon tile for a Deluxe website.
function tile(appId, name, big = false) {
  const el = document.createElement('span');
  el.className = `app-tile${big ? ' big' : ''} ic-${appId}`;
  el.textContent = String(name || '?').replace(/^Deluxe\s+/, '').slice(0, 1);
  return el;
}

$('#auth-switch').onclick = () => {
  creating = !creating;
  setError($('#auth-error'), '');
  drawAuth();
};

$('#auth-form').onsubmit = async (event) => {
  event.preventDefault();
  const name = $('#auth-name').value.trim().replace(/\s+/g, ' ');
  const password = $('#auth-password').value;
  const error = $('#auth-error');
  setError(error, '');
  if (!name || !password) return setError(error, 'Type your name and password.');
  if (creating) {
    if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,22}[A-Za-z0-9]$/.test(name)) {
      return setError(error, 'Use 3 to 24 letters, numbers, spaces, dots, dashes or underscores for the name.');
    }
    if (password.length < 8) return setError(error, 'Use at least 8 characters for the password.');
    if (password !== $('#auth-confirm').value) return setError(error, 'The two passwords are not the same.');
  }

  const submit = $('#auth-submit');
  submit.disabled = true;
  submit.textContent = creating ? 'Creating…' : 'Signing in…';
  try {
    let data;
    if (creating) {
      const salt = makeSalt();
      data = await api('/api/accounts', { method: 'POST', body: { name, salt, hash: await hashPassword(password, salt) } });
    } else {
      data = await api('/api/auth/login', { method: 'POST', body: { name, hash: await hashFor(name, password) } });
    }
    saveSession({ token: data.token, user: data.user, exp: Date.now() + data.expiresIn * 1000 });
    $('#auth-password').value = '';
    $('#auth-confirm').value = '';
    await route();
  } catch (failure) {
    setError(error, failure.message);
  } finally {
    submit.disabled = false;
    drawAuth();
  }
};

/* ---------------- continue to a website ---------------- */

async function drawConnect() {
  const error = $('#connect-error');
  setError(error, '');
  try {
    connectInfo = await api('/api/connect/check', { method: 'POST', body: { return: params.get('return'), app: params.get('app') || '' } });
  } catch (failure) {
    if (!session) return route();
    $('#connect-title').textContent = 'This website cannot use Deluxe Main';
    $('#connect-lead').textContent = '';
    setError(error, failure.message);
    $('#connect-go').hidden = true;
    show('connect');
    return;
  }
  // A website this account already said yes to continues straight away.
  if (connectInfo.approved) return approve();
  $('#connect-dot').replaceWith(Object.assign(tile(connectInfo.app, connectInfo.name, true), { id: 'connect-dot' }));
  $('#connect-title').textContent = `Continue to ${connectInfo.name}`;
  $('#connect-lead').textContent = `${connectInfo.name} (${connectInfo.origin.replace(/^https?:\/\//, '')}) will know your name and keep what it saves for you in your Deluxe account. Signed in as ${session.user.name}.`;
  $('#connect-go').hidden = false;
  show('connect');
}

async function approve() {
  const button = $('#connect-go');
  button.disabled = true;
  try {
    const { redirect } = await api('/api/connect/approve', { method: 'POST', body: { return: params.get('return'), app: params.get('app') || '' } });
    location.replace(redirect);
  } catch (failure) {
    button.disabled = false;
    setError($('#connect-error'), failure.message);
    show('connect');
  }
}

$('#connect-go').onclick = approve;
$('#connect-other').onclick = async () => {
  await signOut();
  route();
};
// Back to the website without an account: it keeps what you do in that browser.
function continueAsGuest() {
  try {
    const back = new URL(params.get('return'));
    back.hash = 'deluxe_guest=1';
    location.href = back.toString();
  } catch (error) {
    location.href = './';
  }
}
$('#connect-cancel').onclick = continueAsGuest;
$('#auth-guest').onclick = continueAsGuest;

/* ---------------- home ---------------- */

// Websites that are exclusive to Deluxe (the server can also mark one with exclusive: true).
const EXCLUSIVE = new Set(['edit', 'max']);
const isExclusive = (app) => app.exclusive === true || EXCLUSIVE.has(app.id);
// Deluxe chatbots: AI assistants that sign in with Deluxe Main (the server marks one with category: 'chatbots').
// They are shown first on the home page, above every other section.
const CHATBOTS = new Set(['advocate']);
const isChatbot = (app) => app.category === 'chatbots' || CHATBOTS.has(app.id);
// Deluxe Games: games that sign in with Deluxe Main (the server can also mark one with category: 'games').
const GAMES = new Set(['kickoff']);
const isGame = (app) => app.category === 'games' || GAMES.has(app.id);

// Deluxe Dev Apps: tools for building and hosting sites (the server can also mark one with category: 'dev').
const DEV = new Set(['workspace']);
const isDev = (app) => app.category === 'dev' || DEV.has(app.id);

// Draws a list of Deluxe website links into a grid.
function drawApps(apps, list) {
  apps.innerHTML = '';
  for (const app of list) {
    const link = document.createElement('a');
    link.className = `app${app.url ? '' : ' off'}`;
    if (app.url) link.href = app.url;
    link.target = '_blank';
    link.rel = 'noopener';
    link.style.animationDelay = `${apps.children.length * 60}ms`;
    const dot = tile(app.id, app.name);
    const text = document.createElement('div');
    const title = document.createElement('b');
    title.textContent = app.name;
    const about = document.createElement('span');
    about.className = 'muted';
    about.textContent = app.url ? app.about : 'Address not set yet';
    text.append(title, about);
    const go = document.createElement('span');
    go.className = 'go';
    go.setAttribute('aria-hidden', 'true');
    go.textContent = '→';
    link.append(dot, text, go);
    apps.append(link);
  }
}

async function drawHome() {
  let account;
  try {
    account = await api('/api/account');
  } catch (failure) {
    if (!session) return route();
    $('#home-title').textContent = 'Deluxe Main could not load your account';
    $('#home-lead').textContent = failure.message;
    show('home');
    return;
  }
  session.user = account.user;
  session.exp = Date.now() + 180 * 24 * 60 * 60 * 1000;
  saveSession(session);
  $('#home-title').textContent = `Hello, ${account.user.name}`;
  $('#home-avatar').textContent = (account.user.name || 'D').trim().charAt(0).toUpperCase();
  $('#home-mail').textContent = `${account.user.handle}@deluxemail.com`;
  $('#home-mail').hidden = false;
  $('#acct-name').textContent = account.user.name;
  $('#acct-handle').textContent = `${account.user.handle}@deluxemail.com`;
  const total = account.usage.reduce((sum, row) => sum + Number(row.bytes || 0), 0);
  $('#acct-usage').textContent = account.usage.length
    ? `${formatBytes(total)} across ${account.usage.length} website${account.usage.length === 1 ? '' : 's'} (files are counted in Deluxe Drive)`
    : 'Nothing saved yet';

  // Most Deluxe websites are listed together. The ones made only for Deluxe get their own place.
  const chatbots = account.apps.filter(isChatbot);
  const rest = account.apps.filter((app) => !isChatbot(app));
  const dev = rest.filter(isDev);
  const exclusive = rest.filter((app) => isExclusive(app) && !isDev(app));
  const games = rest.filter((app) => isGame(app) && !isExclusive(app) && !isDev(app));
  drawApps($('#apps-chatbots'), chatbots);
  drawApps($('#apps'), rest.filter((app) => !isExclusive(app) && !isGame(app) && !isDev(app)));
  drawApps($('#apps-dev'), dev);
  drawApps($('#apps-exclusive'), exclusive);
  drawApps($('#apps-games'), games);
  for (const id of ['chatbots-title', 'chatbots-note', 'apps-chatbots']) $('#' + id).hidden = !chatbots.length; // no chatbots: no empty heading
  for (const id of ['dev-title', 'dev-note', 'apps-dev']) $('#' + id).hidden = !dev.length;
  for (const id of ['exclusive-title', 'exclusive-note', 'apps-exclusive']) $('#' + id).hidden = !exclusive.length;
  for (const id of ['games-title', 'games-note', 'apps-games']) $('#' + id).hidden = !games.length;

  const list = $('#sessions');
  list.innerHTML = '';
  if (!account.signedIn.length) {
    const empty = document.createElement('p');
    empty.className = 'muted empty';
    empty.textContent = 'None yet. Open a Deluxe website and tap Sign in with Deluxe Main.';
    list.append(empty);
  }
  for (const entry of account.signedIn) {
    const row = document.createElement('div');
    row.className = 'row';
    const site = document.createElement('div');
    site.className = 'site';
    const text = document.createElement('div');
    const title = document.createElement('b');
    title.textContent = entry.name;
    const seen = document.createElement('p');
    seen.className = 'muted';
    seen.textContent = entry.lastSeen ? `Last used ${new Date(entry.lastSeen).toLocaleString()}` : '';
    text.append(title, seen);
    site.append(tile(entry.app, entry.name), text);
    const button = document.createElement('button');
    button.className = 'btn small ghost';
    button.type = 'button';
    button.textContent = 'Sign out';
    button.onclick = async () => {
      button.disabled = true;
      try {
        await api(`/api/account/sessions/${encodeURIComponent(entry.app)}`, { method: 'DELETE' });
        toast(`Signed out of ${entry.name}`);
        drawHome();
      } catch (failure) {
        button.disabled = false;
        toast(failure.message);
      }
    };
    row.append(site, button);
    list.append(row);
  }
  show('home');
}

$('#acct-rename').onclick = () =>
  ask({
    title: 'Change your name',
    text: 'Your Deluxe Mail address stays the same.',
    fields: [{ label: 'Name', value: session.user.name }],
    ok: 'Save',
    submit: async ([name]) => {
      await api('/api/account', { method: 'PATCH', body: { name } });
    },
  }).then((done) => {
    if (!done) return;
    toast('Name saved');
    drawHome();
  });

$('#acct-password').onclick = () =>
  ask({
    title: 'Change your password',
    fields: [
      { label: 'Current password', type: 'password', autocomplete: 'current-password' },
      { label: 'New password (8 or more characters)', type: 'password', autocomplete: 'new-password' },
      { label: 'New password again', type: 'password', autocomplete: 'new-password' },
    ],
    ok: 'Change password',
    submit: async ([current, next, again]) => {
      if (next.length < 8) throw new Error('Use at least 8 characters.');
      if (next !== again) throw new Error('The two new passwords are not the same.');
      const currentHash = await hashFor(session.user.name, current);
      const salt = makeSalt();
      await api('/api/account/password', { method: 'POST', body: { currentHash, salt, hash: await hashPassword(next, salt) } });
    },
  }).then((done) => {
    if (!done) return;
    toast('Password changed');
    drawHome();
  });

$('#acct-delete').onclick = () =>
  ask({
    title: 'Delete your Deluxe account?',
    text: 'This deletes the account, everything every Deluxe website saved for it, and all its files in Deluxe Drive. It cannot be undone.',
    fields: [{ label: 'Type your password to confirm', type: 'password', autocomplete: 'current-password' }],
    ok: 'Delete everything',
    danger: true,
    submit: async ([password]) => {
      const hash = await hashFor(session.user.name, password);
      await api('/api/account/delete', { method: 'POST', body: { hash } });
    },
  }).then((done) => {
    if (!done) return;
    saveSession(null);
    route();
  });

async function signOut() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch (error) {
    /* signed out here either way */
  }
  saveSession(null);
}

$('#sign-out').onclick = async () => {
  await signOut();
  route();
};

/* ---------------- 60-second codes for another device ---------------- */

// On the new device: type the code from a signed-in device.
$('#code-toggle').onclick = () => {
  const form = $('#code-form');
  form.hidden = !form.hidden;
  $('#code-toggle').setAttribute('aria-expanded', String(!form.hidden));
  if (!form.hidden) $('#code-input').focus();
};

$('#code-form').onsubmit = async (event) => {
  event.preventDefault();
  const error = $('#code-error');
  setError(error, '');
  const code = $('#code-input').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 12) return setError(error, 'The code has 12 letters and numbers, like ABCD-EFGH-JKLM.');
  const button = $('#code-submit');
  button.disabled = true;
  try {
    const data = await api('/api/auth/device', { method: 'POST', body: { code } });
    saveSession({ token: data.token, user: data.user, exp: Date.now() + data.expiresIn * 1000 });
    $('#code-input').value = '';
    toast(`Signed in as ${data.user.name}`);
    await route();
  } catch (failure) {
    setError(error, failure.message);
  } finally {
    button.disabled = false;
  }
};

// A whole code pasted in signs in straight away.
$('#code-input').addEventListener('input', () => {
  if ($('#code-input').value.toUpperCase().replace(/[^A-Z0-9]/g, '').length === 12) $('#code-form').requestSubmit();
});

// On the signed-in device: show a code, with a 60-second countdown.
let codeTimer = null;
let codeLeft = 0;
async function makeDeviceCode() {
  clearInterval(codeTimer);
  $('#code-show').textContent = '····-····-····';
  $('#code-note').textContent = 'Making a code…';
  try {
    const { code, expiresIn } = await api('/api/account/device-code', { method: 'POST' });
    $('#code-show').textContent = code;
    codeLeft = expiresIn;
    const bar = $('#code-bar');
    bar.style.transition = 'none';
    bar.style.transform = 'scaleX(1)';
    void bar.offsetWidth;
    bar.style.transition = `transform ${expiresIn}s linear`;
    bar.style.transform = 'scaleX(0)';
    const tick = () => {
      $('#code-note').textContent = codeLeft > 0 ? `Works once, for ${codeLeft} more second${codeLeft === 1 ? '' : 's'}.` : 'This code ran out. Tap New code.';
      if (codeLeft <= 0) {
        clearInterval(codeTimer);
        $('#code-show').textContent = '····-····-····';
      }
      codeLeft -= 1;
    };
    tick();
    codeTimer = setInterval(tick, 1000);
  } catch (failure) {
    $('#code-note').textContent = failure.message;
  }
}

$('#device-code').onclick = () => {
  $('#code-dialog').showModal();
  makeDeviceCode();
};
$('#code-new').onclick = makeDeviceCode;
$('#code-close').onclick = () => $('#code-dialog').close();
$('#code-dialog').addEventListener('close', () => clearInterval(codeTimer));
$('#code-show').onclick = async () => {
  const code = $('#code-show').textContent;
  if (!/[A-Z0-9]{4}-/.test(code)) return;
  try {
    await navigator.clipboard.writeText(code);
    toast('Code copied');
  } catch (error) {
    /* copying is not allowed here; the code is on screen */
  }
};

/* ---------------- which screen ---------------- */

async function route() {
  if (!session) {
    $('#auth-for').hidden = !connecting;
    $('#auth-guest').hidden = !connecting;
    $('#auth-guest-or').hidden = !connecting;
    if (connecting) {
      let site = 'a Deluxe website';
      try {
        site = new URL(params.get('return')).host;
      } catch (error) {
        /* shown as "a Deluxe website" */
      }
      $('#auth-for').textContent = `Sign in to continue to ${site}`;
    }
    drawAuth();
    show('auth');
    return;
  }
  if (connecting) return drawConnect();
  return drawHome();
}

route();
