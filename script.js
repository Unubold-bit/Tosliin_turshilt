'use strict';

/* ============================================================
   SUPABASE ТОХИРГОО — Project Settings → API хэсгээс хуулж энд тавина
   ============================================================ */
const SUPABASE_URL = 'YOUR_SUPABASE_URL';            // жишээ: https://abcdxyz.supabase.co
const SUPABASE_ANON_KEY = 'YOUR_SUPABASE_ANON_KEY';  // «anon public» түлхүүр (service_role-ийг ХЭЗЭЭ Ч энд бүү тавь)
const BUCKET = 'photos';                              // supabase.sql-ээр үүсгэсэн Storage bucket
const sb = SUPABASE_URL.startsWith('https://') && !SUPABASE_ANON_KEY.startsWith('YOUR_')
  ? supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

/* ===================== Тохиргоо ===================== */
const MAX_PHOTO_AGE_H = 3;          // энэ цагаас хуучин зургийг хүлээн авахгүй (хуучин зургийн эрсдэл)
const MAX_SIDE = 960;               // зургийг багасгах дээд хэмжээ (px) — localStorage хэмнэнэ

// 1-1 … 4-4 (4 курс × 4 бүлэг)
const CLASSES = [];
for (let y = 1; y <= 4; y++) for (let g = 1; g <= 4; g++) CLASSES.push(`${y}-${g}`);

// ДЕМО хуваарь: 1=Даваа … 5=Баасан. Бодит хуваарийг энд солино.
const SCHEDULE = {
  1: ['1-1', '2-1', '3-1', '4-1'], 2: ['1-2', '2-2', '3-2', '4-2'],
  3: ['1-3', '2-3', '3-3', '4-3'], 4: ['1-4', '2-4', '3-4', '4-4'],
  5: ['1-1', '2-2', '3-3', '4-4']
};
const DAYS = ['Ням', 'Даваа', 'Мягмар', 'Лхагва', 'Пүрэв', 'Баасан', 'Бямба'];

// «Цэвэр» гэдгийг тодорхой шалгуураар тодорхойлно (судалгааны шаардлага)
const CHECKLIST = [
  'Шал цэвэрхэн, хог байхгүй', 'Хогийн сав хоосон', 'Самбар арчсан',
  'Ширээ, сандал эмх цэгцтэй', 'Цонх, тавиур тоосгүй'
];
const STATUS = { pending: '⏳ Хүлээгдэж байна', approved: '✔ Зөвшөөрсөн', returned: '↩ Буцаасан · дахин цэвэрлэх' };

/* ===================== Туслах функц ===================== */
const $ = (s) => document.querySelector(s);
const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => { d = new Date(d); return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

// DOM үүсгэгч: textContent ашигладаг тул хэрэглэгчийн текстээс XSS гарахгүй
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  n.append(...kids.filter((x) => x != null));
  return n;
}

let toastTimer;
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, 4500);
}

function djb2(str) { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return String(h); }

/* ===================== Хадгалалт ===================== */
let records = [];     // Supabase-ээс татсан мөрүүдийн кэш
let session = null;   // нэвтэрсэн хэрэглэгчийн төлөв (санах ойд)
let reviewId = null;

/* ===================== Өгөгдлийн сан (Supabase) ===================== */
const ready = () => { if (!sb) throw authError('NOT_CONFIGURED'); };
// DB-ийн мөрийг UI-ийн хэрэглэдэг хэлбэрт хөрвүүлнэ (render код өөрчлөгдөхгүй)
const fromRow = (r) => ({
  id: r.id, cls: r.class_name, name: r.student_name, by: r.student_username, ts: r.created_at,
  img: r.image_url, hash: r.hash, status: r.status, checks: r.checks || [], comment: r.comment || '',
  reviewedAt: r.reviewed_at, reviewedBy: r.reviewed_by
});

const DB = {
  // Сурагчид зөвхөн өөрийнхөө мөр, багшид бүгд. Хуучин → шинэ дарааллаар буцаана.
  async list(username) {
    ready();
    let q = sb.from('submissions').select('*').order('created_at', { ascending: false }).limit(300);
    if (username) q = q.eq('student_username', username);
    const { data, error } = await q;
    if (error) throw error;
    return data.reverse().map(fromRow);
  },
  async hashExists(hash) {
    ready();
    const { data, error } = await sb.from('submissions').select('id').eq('hash', hash).limit(1);
    if (error) throw error;
    return data.length > 0;
  },
  // Зургийг Storage-д байршуулж, мөрийг хүснэгтэд нэмнэ. created_at-ийг сервер тавина.
  async create({ cls, name, by, img, hash }) {
    ready();
    const blob = await (await fetch(img)).blob();
    const path = `${cls}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const up = await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' });
    if (up.error) throw up.error;
    const url = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    const { error } = await sb.from('submissions')
      .insert({ class_name: cls, student_name: name, student_username: by, image_url: url, hash });
    if (error) throw error;
  },
  // Зөвхөн «pending» мөрийг шийднэ. Өөр багш өмнө нь шийдсэн бол CONFLICT.
  async review(id, { status, checks, comment, by }) {
    ready();
    const { data, error } = await sb.from('submissions')
      .update({ status, checks, comment, reviewed_at: new Date().toISOString(), reviewed_by: by })
      .eq('id', id).eq('status', 'pending').select('id');
    if (error) throw error;
    if (!data.length) throw authError('CONFLICT');
  }
};

/* ---- Татах + бодит цагийн синк (realtime) ---- */
let channel = null, debounce = null, poller = null;
async function refresh(quiet = false) {
  if (!sb || !session) return;
  try {
    records = await DB.list(session.user.role === 'student' ? session.user.username : null);
    render();
  } catch { if (!quiet) toast('Мэдээлэл татаж чадсангүй. Интернэтээ шалгана уу.', true); }
}
function startSync() {
  if (!sb || channel) return;
  channel = sb.channel('submissions-sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'submissions' },
      () => { clearTimeout(debounce); debounce = setTimeout(() => refresh(true), 400); })
    .subscribe();
  poller = setInterval(() => refresh(true), 30000); // realtime тасарвал нөөц шинэчлэл
}
function stopSync() {
  if (channel) { sb.removeChannel(channel); channel = null; }
  clearInterval(poller); clearTimeout(debounce);
}

/* ===================== Нэвтрэлт (Auth) ===================== */
const SESSION_KEY = 'cleanlog.session';
const SESSION_HOURS = 8;   // «Намайг сана» сонгоогүй: sessionStorage, ийм хугацаанд хүчинтэй
const REMEMBER_DAYS = 7;   // «Намайг сана» сонгосон: localStorage
const MAX_FAILS = 5, LOCK_SEC = 30; // клиент талын саатуулалт (жинхэнэ хамгаалалт серверт байна)
const ROLE_LABEL = { student: 'Жижүүр сурагч', teacher: 'Жижүүр багш' };
const authError = (code) => Object.assign(new Error(code), { code });

// ДЕМО хэрэглэгчид. Нууц үг энд ил байгаа нь зөвхөн mock; бодит системд серверт хэшлэгдэнэ.
const DEMO_USERS = [
  { username: 'student', password: 'Student#2026', name: 'Жижүүр сурагч (демо)', role: 'student' },
  { username: 'teacher', password: 'Teacher#2026', name: 'Жижүүр багш (демо)', role: 'teacher' }
];

/* ---- ЭНЭ ОБЪЕКТЫГ БОДИТ BACKEND-ЭЭР СОЛИНО ----
   login  → POST /api/auth/login   {username, password} → {token, user:{username,name,role}}
   logout → POST /api/auth/logout  (Authorization: Bearer <token>)
   Алдааны кодууд: 'INVALID' (нэр/нууц үг буруу), бусад нь сүлжээ/серверийн алдаа. */
const AuthAPI = {
  async login({ username, password }) {
    await new Promise((r) => setTimeout(r, 500)); // сүлжээний саатал дууриана
    const u = DEMO_USERS.find((x) => x.username === username.toLowerCase() && x.password === password);
    if (!u) throw authError('INVALID');
    const { password: _omit, ...user } = u;
    return { token: 'mock.' + Math.random().toString(36).slice(2), user };
  },
  async logout() { /* бодит API токеныг хүчингүй болгоно */ }
};

/* ---- Сешн хадгалалт ---- */
function readSession() {
  for (const store of [sessionStorage, localStorage]) {
    try {
      const s = JSON.parse(store.getItem(SESSION_KEY));
      if (s && s.user && s.exp > Date.now()) return s;
      if (s) store.removeItem(SESSION_KEY); // хугацаа дууссан
    } catch { /* хадгалалт хаалттай эсвэл эвдэрсэн */ }
  }
  return null;
}
function startSession({ token, user }, remember) {
  session = { token, user, exp: Date.now() + (remember ? REMEMBER_DAYS * 864e5 : SESSION_HOURS * 36e5) };
  try { (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, JSON.stringify(session)); } catch { /* санах ойд л үлдэнэ */ }
}
function endSession() {
  session = null;
  for (const store of [sessionStorage, localStorage]) { try { store.removeItem(SESSION_KEY); } catch { /* хоосон */ } }
}

// Хамгаалагдсан үйлдэл бүр үүнийг дуудна: нэвтэрсэн, үүрэг таарсан, хугацаа дуусаагүй эсэх
function can(neededRole) {
  if (session && session.exp <= Date.now()) { logout(true); return false; }
  return !!session && session.user.role === neededRole;
}

/* ---- Нэвтрэх форм ---- */
function validateLogin(username, password) {
  return {
    username: !username ? 'Хэрэглэгчийн нэрээ бичнэ үү.'
      : !/^[A-Za-z0-9._-]{3,32}$/.test(username) ? 'Нэр 3–32 тэмдэгт: латин үсэг, тоо, . _ - ашиглана.' : '',
    password: !password ? 'Нууц үгээ бичнэ үү.'
      : password.length < 8 ? 'Нууц үг хамгийн багадаа 8 тэмдэгт байна.' : ''
  };
}
function setStatus(msg, ok = false) {
  const s = $('#login-status');
  s.textContent = msg; s.className = 'status' + (ok ? ' ok' : '');
}
function setPwVisible(show) {
  const b = $('#pw-toggle');
  $('#l-pass').type = show ? 'text' : 'password';
  b.textContent = show ? 'Нуух' : 'Харах';
  b.setAttribute('aria-label', show ? 'Нууц үгийг нуух' : 'Нууц үгийг харах');
}

let fails = 0, lockUntil = 0;
async function onLogin(e) {
  e.preventDefault();
  const f = e.target;
  const username = f.elements.username.value.trim(), password = f.elements.password.value;
  setStatus('');
  const wait = Math.ceil((lockUntil - Date.now()) / 1000);
  if (wait > 0) { setStatus(`Олон удаа буруу оролдлоо. ${wait} секундын дараа дахин оролдоно уу.`); return; }
  if (showErrors(f, validateLogin(username, password))) return;

  const btn = $('#login-btn');
  btn.disabled = true; btn.textContent = 'Нэвтэрч байна…';
  try {
    const res = await AuthAPI.login({ username, password });
    fails = 0;
    startSession(res, f.elements.remember.checked);
    f.reset(); setPwVisible(false);
    toast(`Тавтай морилно уу, ${res.user.name}.`);
    applyAuthState(true);
  } catch (err) {
    if (err.code === 'INVALID' && ++fails >= MAX_FAILS) {
      fails = 0; lockUntil = Date.now() + LOCK_SEC * 1000;
      setStatus(`Олон удаа буруу оролдлоо. ${LOCK_SEC} секундын дараа дахин оролдоно уу.`);
    } else {
      // Аль нь буруу гэдгийг тусад нь хэлэхгүй (аюулгүй байдал)
      setStatus(err.code === 'INVALID' ? 'Нэр эсвэл нууц үг буруу байна.' : 'Серверт холбогдож чадсангүй. Дахин оролдоно уу.');
    }
    f.elements.password.value = ''; f.elements.password.focus();
  } finally {
    btn.disabled = false; btn.textContent = 'Нэвтрэх';
  }
}

function logout(expired = false) {
  const token = session && session.token;
  endSession();
  AuthAPI.logout(token);
  if ($('#review').open) $('#review').close();
  applyAuthState(true);
  if (expired) setStatus('Нэвтрэх хугацаа дууссан. Дахин нэвтэрнэ үү.'); else toast('Системээс гарлаа.');
}

/* Нэвтрэлтийн төлөвөөс UI-г нэг дор шинэчилнэ: login / сурагч / багшийн харагдац */
function applyAuthState(moveFocus) {
  const u = session && session.user;
  $('#view-login').hidden = !!u;
  $('#view-student').hidden = !(u && u.role === 'student');
  $('#view-teacher').hidden = !(u && u.role === 'teacher');
  $('#who').hidden = !u;
  if (u) {
    $('#who-name').textContent = u.name;
    $('#who-role').textContent = ROLE_LABEL[u.role];
    $('#f-who').value = u.name; // илгээгчийн нэр нэвтэрсэн хэрэглэгчээс авагдана
  }
  render();
  if (u) { startSync(); refresh(); } else { stopSync(); records = []; }
  if (moveFocus) (u ? $('#main') : $('#l-user')).focus();
}

/* ===================== Зураг боловсруулах ===================== */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')); };
    img.src = url;
  });
}

// Зургийг багасгаж, доор нь «анги · нэр · цаг» тэмдэглэгээг шатаана
async function stampPhoto(file, label) {
  const img = await loadImage(file);
  const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, c.width, c.height);
  const hash = djb2(c.toDataURL('image/jpeg', 0.5)); // тэмдэглэгээ нэмэхээс өмнөх хэш → давхардал шалгана
  const bar = Math.max(24, Math.round(c.height * 0.05));
  g.fillStyle = 'rgba(0,0,0,.65)'; g.fillRect(0, c.height - bar, c.width, bar);
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.font = `${Math.round(bar * 0.55)}px sans-serif`;
  g.fillText(label, 8, c.height - bar / 2, c.width - 16);
  return { img: c.toDataURL('image/jpeg', 0.7), hash };
}

/* ===================== Сурагчийн хэсэг ===================== */
function showErrors(form, errs) {
  let first = null;
  for (const [k, msg] of Object.entries(errs)) {
    $('#e-' + k).textContent = msg || '';
    const input = form.elements[k];
    input.setAttribute('aria-invalid', msg ? 'true' : 'false');
    if (msg && !first) first = input;
  }
  if (first) first.focus();
  return !!first;
}

async function onSubmit(e) {
  e.preventDefault();
  if (!can('student')) return;
  const f = e.target;
  const who = session.user.name, cls = f.elements.cls.value, file = f.elements.photo.files[0];
  const errs = {
    who: who ? '' : 'Нэрээ бичнэ үү.',
    cls: cls ? '' : 'Анги/бүлгээ сонгоно уу.',
    photo: file ? '' : 'Зураг сонгоно уу.'
  };
  if (file && !file.type.startsWith('image/')) errs.photo = 'Зөвхөн зураг (JPG, PNG) оруулна уу.';
  else if (file && Date.now() - file.lastModified > MAX_PHOTO_AGE_H * 36e5)
    errs.photo = `Зураг ${MAX_PHOTO_AGE_H} цагаас хуучин байна. Одоо шинээр зураг аваад оруулна уу.`;
  if (showErrors(f, errs)) return;

  const btn = $('#submit');
  btn.disabled = true; btn.textContent = 'Боловсруулж байна…';
  let stage = 'photo'; // алдаа зураг уншихад гарсан уу, сүлжээнд гарсан уу гэдгийг ялгана
  try {
    const now = new Date();
    const { img, hash } = await stampPhoto(file, `${cls} · ${who} · ${fmt(now)}`);
    stage = 'network';
    if (await DB.hashExists(hash)) throw authError('DUPLICATE');
    await DB.create({ cls, name: who, by: session.user.username, img, hash });
    f.elements.photo.value = ''; $('#preview').hidden = true;
    toast('Илгээлээ. Багш шалгана.');
    await refresh();
  } catch (err) {
    if (err.code === 'DUPLICATE' || err.code === '23505')
      showErrors(f, { who: '', cls: '', photo: 'Энэ зураг өмнө нь илгээгдсэн байна. Шинэ зураг оруулна уу.' });
    else if (stage === 'photo')
      showErrors(f, { who: '', cls: '', photo: 'Зургийг уншиж чадсангүй. Өөр зураг сонгоно уу.' });
    else
      toast(err.code === 'NOT_CONFIGURED' ? 'Supabase тохируулаагүй байна (script.js).' : 'Илгээж чадсангүй. Интернэтээ шалгаад дахин оролдоно уу.', true);
  } finally {
    btn.disabled = false; btn.textContent = 'Илгээх';
  }
}

function onPhotoChange(e) {
  const p = $('#preview'), file = e.target.files[0];
  if (p.dataset.url) URL.revokeObjectURL(p.dataset.url);
  if (file && file.type.startsWith('image/')) {
    p.dataset.url = URL.createObjectURL(file); p.src = p.dataset.url; p.hidden = false;
  } else p.hidden = true;
}

/* ===================== Харуулах (render) ===================== */
function badge(r) { return el('span', { class: 'badge ' + r.status }, STATUS[r.status]); }

function card(r, action) {
  return el('li', { class: 'item' },
    el('img', { src: r.img, alt: `${r.cls} ангийн цэвэрлэгээний зураг, ${r.name}`, loading: 'lazy' }),
    el('div', { class: 'meta' },
      el('strong', {}, `${r.cls} · ${r.name}`),
      el('span', { class: 'muted' }, fmt(r.ts)),
      badge(r),
      r.comment ? el('p', { class: 'note' }, `Багшийн тайлбар: ${r.comment}`) : null,
      action));
}

function fill(ul, items, build, emptyText) {
  ul.replaceChildren(...(items.length ? items.map(build) : [el('li', { class: 'empty' }, emptyText)]));
}

function renderStudent() {
  const now = new Date(), day = now.getDay();
  $('#today').textContent = `· ${DAYS[day]}, ${fmt(now).slice(0, 10)}`;
  const duty = SCHEDULE[day] || [];
  fill($('#duty'), duty, (c) => el('li', {}, c), 'Өнөөдөр хуваарьт жижүүр анги байхгүй (амралтын өдөр).');
  const mine = records.filter((r) => r.by === session.user.username).slice().reverse();
  fill($('#mine'), mine, (r) => card(r), 'Одоогоор илгээсэн зураг алга.');
}

function renderTeacher() {
  const count = (s) => records.filter((r) => r.status === s).length;
  $('#stats').replaceChildren(
    ...[['Хүлээгдэж буй', 'pending'], ['Зөвшөөрсөн', 'approved'], ['Буцаасан', 'returned']]
      .map(([t, s]) => el('div', { class: 'stat' }, el('b', {}, String(count(s))), t)));
  const pending = records.filter((r) => r.status === 'pending'); // хуучин нь эхэнд
  fill($('#pending'), pending, (r) =>
    card(r, el('button', { class: 'btn primary', type: 'button', onclick: () => openReview(r.id) }, 'Шалгах')),
    'Шалгах зураг алга. 🎉');
  const fc = $('#flt-cls').value, fs = $('#flt-status').value;
  const done = records.filter((r) => r.status !== 'pending' && (!fc || r.cls === fc) && (!fs || r.status === fs))
    .sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt));
  fill($('#history'), done, (r) => card(r), 'Шалгасан түүх хоосон байна.');
}

function render() {
  if (!session) return;
  session.user.role === 'student' ? renderStudent() : renderTeacher();
}

/* ===================== Багшийн шалгалт ===================== */
function openReview(id) {
  if (!can('teacher')) return;
  const r = records.find((x) => x.id === id);
  if (!r) return;
  reviewId = id;
  $('#rv-img').src = r.img; $('#rv-img').alt = `${r.cls} ангийн цэвэрлэгээний зураг`;
  $('#rv-meta').textContent = `${r.cls} · ${r.name} · ${fmt(r.ts)}`;
  const box = $('#rv-checks');
  box.replaceChildren(box.firstElementChild, ...CHECKLIST.map((t) =>
    el('label', {}, el('input', { type: 'checkbox', value: t }), t)));
  $('#rv-comment').value = ''; $('#rv-err').textContent = '';
  $('#review').showModal();
}

async function decide(status) {
  if (!can('teacher')) return;
  const r = records.find((x) => x.id === reviewId);
  if (!r) return;
  const checks = [...document.querySelectorAll('#rv-checks input:checked')].map((i) => i.value);
  const comment = $('#rv-comment').value.trim();
  const err = $('#rv-err');
  if (status === 'approved' && checks.length < CHECKLIST.length) { err.textContent = 'Бүх шалгуур хангагдаагүй тул зөвшөөрөх боломжгүй. «Буцаах» сонгоно уу.'; return; }
  if (status === 'returned' && !comment) { err.textContent = 'Буцаах шалтгаанаа тайлбарт бичнэ үү.'; $('#rv-comment').focus(); return; }
  const buttons = document.querySelectorAll('#review .actions .btn');
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await DB.review(r.id, { status, checks, comment, by: session.user.username });
    $('#review').close();
    toast(status === 'approved' ? 'Зөвшөөрлөө.' : 'Буцаалаа. Анги дахин цэвэрлэнэ.');
    await refresh();
  } catch (e) {
    if (e.code === 'CONFLICT') { err.textContent = 'Энэ зургийг өөр хүн аль хэдийн шалгасан байна.'; refresh(true); }
    else err.textContent = 'Шийдвэрийг хадгалж чадсангүй. Дахин оролдоно уу.';
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
}

/* ===================== Эхлүүлэх ===================== */
function init() {
  for (const sel of [$('#f-cls'), $('#flt-cls')]) CLASSES.forEach((c) => sel.append(el('option', { value: c }, c)));
  $('#login-form').addEventListener('submit', onLogin);
  $('#pw-toggle').addEventListener('click', () => setPwVisible($('#l-pass').type === 'password'));
  $('#logout').addEventListener('click', () => logout());
  // Өөр tab-аас гарвал энэ tab-д ч гаргана
  window.addEventListener('storage', (e) => {
    if (e.key === SESSION_KEY && !e.newValue && session && !sessionStorage.getItem(SESSION_KEY)) { session = null; applyAuthState(true); }
  });
  $('#form').addEventListener('submit', onSubmit);
  $('#f-photo').addEventListener('change', onPhotoChange);
  $('#flt-cls').addEventListener('change', renderTeacher);
  $('#flt-status').addEventListener('change', renderTeacher);
  $('#rv-ok').addEventListener('click', () => decide('approved'));
  $('#rv-back').addEventListener('click', () => decide('returned'));
  $('#rv-close').addEventListener('click', () => $('#review').close());
  if (!sb) {
    setStatus('Supabase тохируулаагүй байна: script.js-ийн дээд хэсэгт SUPABASE_URL, SUPABASE_ANON_KEY-ээ оруулна уу.');
    toast('Supabase тохируулаагүй байна.', true);
  }
  session = readSession();
  applyAuthState(false);
}
init();
