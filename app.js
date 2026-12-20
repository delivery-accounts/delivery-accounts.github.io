/* ============================================================
   متابعة شغل التوصيل — المنطق المشترك لكل الصفحات
   ============================================================ */
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBfEWk9qQS1mYmB58FIE3LcpYd215I1q24",
  authDomain: "delivery-shifts-tracker.firebaseapp.com",
  projectId: "delivery-shifts-tracker",
  storageBucket: "delivery-shifts-tracker.firebasestorage.app",
  messagingSenderId: "1062244072937",
  appId: "1:1062244072937:web:70ac5d0e4d950259a2df78"
};
const GOOGLE_CLIENT_ID = '1062244072937-b4bfm2ttuo25i9jm1q2b4adqo5dpn9jv.apps.googleusercontent.com';
const CACHE_PREFIX = 'delivery_cache_v3_';
const OWNER_KEY = 'delivery_owner_uid';
const OLD_KEYS = { ENTRIES: 'delivery_entries_v2', SETTINGS: 'delivery_settings_v2', OIL: 'delivery_oil_v2' };
const THEME_KEY = 'delivery_theme_v3';

let auth = null, db = null, user = null, unsub = null, pushTimer = null, googleReady = false, dataReady = false;
let lastUid = null;

let state = {
  entries: [],
  oil: { lastChangeDate: todayISO(), targetDays: 20, cost: 250 },
  settings: { lastOrderPrice: 25, company: '', displayName: '', background: 'none', photo: '' },
  openDay: null
};

/* ---------- أدوات ---------- */
function $(id) { return document.getElementById(id); }
function todayISO(d) {
  const now = d ? new Date(d) : new Date();
  const off = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - off).toISOString().slice(0, 10);
}
function diffDaysISO(a, b) {
  if (!a || !b) return 0;
  const [sy, sm, sd] = a.split('-').map(Number);
  const [ey, em, ed] = b.split('-').map(Number);
  return Math.max(0, Math.floor((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86400000));
}
function fmt(n) { return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }); }
function fmtTime(iso) {
  if (!iso) return '-';
  try { return new Date(iso).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }); } catch (e) { return '-'; }
}
function fmtDate(iso) {
  if (!iso) return '-';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
let toastTimer = null;
function toast(msg) {
  const t = $('toast'); if (!t) return;
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
}
function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }

/* ---------- المظهر ---------- */
function applyTheme() {
  const dark = localStorage.getItem(THEME_KEY) === 'dark';
  document.documentElement.classList.toggle('dark', dark);
}
function setTheme(dark) {
  localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
  applyTheme();
  const btn = $('themeToggle');
  if (btn) btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
}
function applyBackground() {
  const bg = (state.settings && state.settings.background) || 'none';
  const b = document.body;
  b.style.backgroundImage = '';
  b.style.backgroundSize = '';
  b.style.backgroundAttachment = '';
  b.style.backgroundPosition = '';
  if (bg === 'sunset') b.style.backgroundImage = 'linear-gradient(160deg,#fff7ed 0%,#ffe4e6 45%,#e0e7ff 100%)';
  else if (bg === 'night') b.style.backgroundImage = 'linear-gradient(160deg,#0f172a 0%,#1e293b 55%,#0f172a 100%)';
  else if (bg === 'mint') b.style.backgroundImage = 'linear-gradient(160deg,#ecfdf5 0%,#f0fdfa 50%,#eff6ff 100%)';
  else if (bg && bg.indexOf('data:image') === 0) {
    b.style.backgroundImage = 'url(' + bg + ')';
    b.style.backgroundSize = 'cover';
    b.style.backgroundPosition = 'center';
    b.style.backgroundAttachment = 'fixed';
  }
}

/* ---------- الحالة العامة للصفحة ---------- */
function showGate() {
  const g = $('gate'), a = $('app');
  if (g) g.classList.remove('hidden');
  if (a) a.classList.add('hidden');
}
function hideGate() {
  const g = $('gate'), a = $('app');
  if (g) g.classList.add('hidden');
  if (a) a.classList.remove('hidden');
}
function showLoading(txt) {
  const l = $('gateMsg'); if (l) l.textContent = txt || 'بنحمّل بياناتك…';
}

/* ---------- البيانات ---------- */
function cacheKey() { return CACHE_PREFIX + (user ? user.uid : 'anon'); }
function loadCache() {
  try {
    const raw = localStorage.getItem(cacheKey());
    if (raw) applyData(JSON.parse(raw));
  } catch (e) {}
}
function saveCache() {
  try { localStorage.setItem(cacheKey(), JSON.stringify(state)); } catch (e) {}
}
function applyData(d) {
  if (!d) return;
  state.entries = Array.isArray(d.entries) ? d.entries : [];
  if (d.oil) state.oil = Object.assign({ lastChangeDate: todayISO(), targetDays: 20, cost: 250 }, d.oil);
  if (d.settings) state.settings = Object.assign({ lastOrderPrice: 25, company: '', displayName: '', background: 'none', photo: '' }, d.settings);
  state.openDay = d.openDay || null;
}
let lastSaveAt = 0;

function save() {
  lastSaveAt = Date.now();
  saveCache();
  if (user && db) {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(pushCloud, 500);
  }
}
async function pushCloud() {
  if (!user || !db) return;
  try {
    await db.collection('users').doc(user.uid).set({
      entries: state.entries,
      oil: state.oil,
      settings: state.settings,
      openDay: state.openDay,
      schema: 3,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
    localStorage.setItem(OWNER_KEY, user.uid);
  } catch (e) {
    console.warn(e);
    toast('تعذر الحفظ على حسابك — بياناتك محفوظة على الجهاز');
  }
}

/* ---------- الحساب ---------- */
function initCloud() {
  buildGate();
  if (!window.firebase) { showGate(); showLoading('تعذر تحميل الموقع، جرّب تحديث الصفحة'); return; }
  try {
    firebase.initializeApp(FIREBASE_CONFIG);
    auth = firebase.auth();
    db = firebase.firestore();
    auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(function (e) { console.warn('persistence', e); })
      .then(function () { auth.onAuthStateChanged(onAuth); });
  } catch (e) { console.warn(e); }
  renderGoogleButton();
}
function resetState() {
  state = {
    entries: [],
    oil: { lastChangeDate: todayISO(), targetDays: 20, cost: 250 },
    settings: { lastOrderPrice: 25, company: '', displayName: '', background: 'none', photo: '' },
    openDay: null
  };
}

async function onAuth(u) {
  user = u || null;
  if (unsub) { unsub(); unsub = null; }
  dataReady = false;
  const sp = $('gateSplash'), gv = $('gateViews');
  if (sp) sp.classList.add('hidden');
  if (gv) gv.classList.remove('hidden');
  if (user && user.uid !== lastUid) resetState();
  lastUid = user ? user.uid : null;
  if (!user) {
    resetState();
    showGate(); buildGate(); showView('login'); renderGoogleButton();
    return;
  }
  loadCache();
  try {
    const ref = db.collection('users').doc(user.uid);
    const snap = await ref.get();
    if (!snap.exists) {
      migrateLocalData();
      await ref.set({
        entries: state.entries, oil: state.oil, settings: state.settings, openDay: state.openDay,
        schema: 3,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      localStorage.setItem(OWNER_KEY, user.uid);
    } else {
      applyData(snap.data());
    }
    const deviceOwner = localStorage.getItem(OWNER_KEY);
    if (deviceOwner !== user.uid && migrateLocalData()) {
      await ref.set({ entries: state.entries, oil: state.oil, settings: state.settings }, { merge: true });
    }
    localStorage.setItem(OWNER_KEY, user.uid);
    if (!state.settings.displayName && user.displayName) state.settings.displayName = user.displayName;
    if (!state.settings.photo && user.photoURL) state.settings.photo = user.photoURL;
    dataReady = true;
    hideGate();
    applyBackground();
    renderAll();
    save();
    unsub = ref.onSnapshot(function (s) {
      if (!s.exists || !dataReady) return;
      if (s.metadata && s.metadata.hasPendingWrites) return;
      if (Date.now() - lastSaveAt < 3000) return;
      applyData(s.data());
      renderAll();
    }, function () {});
  } catch (e) {
    console.warn(e);
    toast('تعذر الاتصال بحسابك — جرّب تحديث الصفحة');
    showGate(); showLoading('تعذر الاتصال بحسابك. جرّب تحديث الصفحة.');
  }
}
function migrateLocalData() {
  try {
    const rawE = localStorage.getItem(OLD_KEYS.ENTRIES);
    const rawS = localStorage.getItem(OLD_KEYS.SETTINGS);
    const rawO = localStorage.getItem(OLD_KEYS.OIL);
    let moved = false;
    if (rawE) {
      const arr = JSON.parse(rawE);
      if (Array.isArray(arr) && arr.length) {
        const seen = {};
        state.entries.forEach(function (e) { seen[(e.date || '') + '|' + (e.startAt || '') + '|' + (e.type || 'shift')] = 1; });
        arr.forEach(function (e) {
          if (!e) return;
          const k = (e.date || '') + '|' + (e.startAt || '') + '|' + (e.type || 'shift');
          if (seen[k]) return;
          seen[k] = 1;
          state.entries.push(e);
          moved = true;
        });
      }
    }
    if (rawS) {
      const st = JSON.parse(rawS);
      if (st && st.lastOrderPrice && num(st.lastOrderPrice) > 0 && (!state.settings.lastOrderPrice || num(state.settings.lastOrderPrice) === 25)) {
        state.settings.lastOrderPrice = num(st.lastOrderPrice) || 25;
        moved = true;
      }
      if (st && st.company && !state.settings.company) state.settings.company = st.company;
    }
    if (rawO) {
      const o = JSON.parse(rawO);
      if (o && o.lastChangeDate && !state.oil.migratedFromOld) {
        state.oil.targetDays = Math.max(1, num(o.targetDays) || 20);
        state.oil.cost = Math.max(0, num(o.cost) || 250);
        state.oil.lastChangeDate = o.lastChangeDate;
        state.oil.migratedFromOld = true;
        moved = true;
      }
    }
    if (moved) setTimeout(function () { toast('تم نقل بياناتك القديمة لحسابك ✅'); }, 900);
    return moved;
  } catch (e) { console.warn(e); return false; }
}

/* ---------- واجهة الدخول ---------- */
const LOGO_SVG = '<svg class="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"/></svg>';
const FAIL_KEY = 'delivery_login_fails';
let pendingGoogleCred = null, pendingEmail = '';

function buildGate() {
  const g = $('gate');
  if (!g || g.dataset.built === '1') return;
  g.dataset.built = '1';
  const inputCls = 'w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-left';
  const labelCls = 'block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5';
  const btnCls = 'w-full py-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-extrabold disabled:opacity-60';
  g.innerHTML =
    '<div class="w-full max-w-sm bg-white dark:bg-slate-900 rounded-3xl p-6 shadow-xl border border-slate-200/80 dark:border-slate-800 text-center max-h-[94vh] overflow-y-auto">' +
      '<div class="w-14 h-14 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-orange-500 to-orange-600 flex items-center justify-center text-white shadow-md shadow-orange-500/25">' + LOGO_SVG + '</div>' +
      '<h1 class="text-lg font-extrabold mb-1">حسابات طلبات (الدليفري)</h1>' +
      '<p class="text-xs text-slate-500 dark:text-slate-400 mb-4">متابعة الشفتات والبنزين والتحويش والزيت</p>' +
      '<div id="gateSplash" class="py-8 text-center text-xs font-bold text-slate-500 dark:text-slate-400">بنحمّل بياناتك…</div>' +
      '<div id="authMsg" class="hidden text-[11px] font-bold mb-3 px-3 py-2 rounded-xl text-right"></div>' +
      '<div id="gateViews" class="hidden">' +
      '<div id="viewLogin" class="text-right">' +
        '<label class="' + labelCls + '">اسم المستخدم أو الإيميل</label>' +
        '<input id="loginId" type="text" autocomplete="username" dir="ltr" class="' + inputCls + ' mb-3">' +
        '<label class="' + labelCls + '">كلمة المرور</label>' +
        '<input id="loginPw" type="password" autocomplete="current-password" dir="ltr" class="' + inputCls + ' mb-2">' +
        '<div class="text-left mb-3"><button type="button" id="linkForgot" class="text-[11px] font-bold text-orange-600 dark:text-orange-400">هل نسيت كلمة السر؟</button></div>' +
        '<button type="button" id="btnLogin" class="' + btnCls + '">دخول</button>' +
        '<div class="flex items-center gap-3 my-4"><span class="flex-1 h-px bg-slate-200 dark:bg-slate-700"></span><span class="text-[11px] text-slate-400 font-bold">أو</span><span class="flex-1 h-px bg-slate-200 dark:bg-slate-700"></span></div>' +
        '<div class="flex flex-col items-center gap-2"><div id="gsiWrap" class="flex justify-center"></div><span class="text-[11px] text-slate-500 dark:text-slate-400 font-bold">الدخول بجوجل</span></div>' +
        '<button type="button" id="linkSignup" class="mt-4 w-full text-[11px] font-bold text-slate-600 dark:text-slate-300">معندكش حساب؟ <span class="text-orange-600 dark:text-orange-400">إنشاء حساب</span></button>' +
      '</div>' +
      '<div id="viewSignup" class="hidden text-right">' +
        '<p class="text-sm font-extrabold text-slate-800 dark:text-white mb-3">إنشاء حساب جديد</p>' +
        '<label class="' + labelCls + '">اسم المستخدم</label>' +
        '<input id="suUser" type="text" autocomplete="username" dir="auto" placeholder="مثال: محمد" class="' + inputCls + ' mb-3">' +
        '<label class="' + labelCls + '">الإيميل</label>' +
        '<input id="suEmail" type="email" autocomplete="email" dir="ltr" class="' + inputCls + ' mb-3">' +
        '<label class="' + labelCls + '">كلمة المرور</label>' +
        '<input id="suPw" type="password" autocomplete="new-password" dir="ltr" class="' + inputCls + ' mb-3">' +
        '<label class="' + labelCls + '">تأكيد كلمة المرور</label>' +
        '<input id="suPw2" type="password" autocomplete="new-password" dir="ltr" class="' + inputCls + ' mb-3">' +
        '<button type="button" id="btnSignup" class="' + btnCls + '">إنشاء الحساب</button>' +
        '<button type="button" id="linkLoginFromSignup" class="mt-3 w-full text-[11px] font-bold text-slate-600 dark:text-slate-300">عندي حساب بالفعل — <span class="text-orange-600 dark:text-orange-400">دخول</span></button>' +
      '</div>' +
      '<div id="viewReset" class="hidden text-right">' +
        '<p class="text-sm font-extrabold text-slate-800 dark:text-white mb-1">نسيت كلمة السر</p>' +
        '<p class="text-[11px] text-slate-500 dark:text-slate-400 mb-3">اكتب إيميلك أو اسم المستخدم، ونبعتلك لينك على الإيميل تحدد منه كلمة سر جديدة.</p>' +
        '<label class="' + labelCls + '">الإيميل أو اسم المستخدم</label>' +
        '<input id="rsId" type="text" dir="ltr" class="' + inputCls + ' mb-3">' +
        '<button type="button" id="btnReset" class="' + btnCls + '">ابعتلي اللينك</button>' +
        '<button type="button" id="linkLoginFromReset" class="mt-3 w-full text-[11px] font-bold text-slate-600 dark:text-slate-300">رجوع لصفحة الدخول</button>' +
      '</div>' +
      '<div id="viewLink" class="hidden text-right">' +
        '<p class="text-sm font-extrabold text-slate-800 dark:text-white mb-1">ربط جوجل بحسابك</p>' +
        '<p class="text-[11px] text-slate-500 dark:text-slate-400 mb-3">الإيميل ده عليه حساب بكلمة سر. اكتب كلمة السر مرة واحدة عشان نربط جوجل بنفس الحساب وبياناتك تفضل زي ما هي.</p>' +
        '<label class="' + labelCls + '">كلمة المرور</label>' +
        '<input id="lkPw" type="password" autocomplete="current-password" dir="ltr" class="' + inputCls + ' mb-3">' +
        '<button type="button" id="btnLink" class="' + btnCls + '">اربط جوجل بحسابي</button>' +
        '<button type="button" id="linkLoginFromLink" class="mt-3 w-full text-[11px] font-bold text-slate-600 dark:text-slate-300">رجوع</button>' +
      '</div>' +
      '<p class="text-[10px] leading-5 text-slate-400 dark:text-slate-500 mt-4">بياناتك محفوظة على حسابك وخاصة بيك لوحدك، ومحدش تاني يقدر يشوفها.</p>' +
      '</div>' +
    '</div>';
  bindAuthUI();
}

function msg(text, kind) {
  const el = $('authMsg');
  if (!el) return;
  if (!text) { el.classList.add('hidden'); return; }
  el.textContent = text;
  el.className = 'text-[11px] font-bold mb-3 px-3 py-2 rounded-xl text-right ' +
    (kind === 'ok' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300');
}
function showView(name) {
  ['Login', 'Signup', 'Reset', 'Link'].forEach(function (v) {
    const el = $('view' + v);
    if (el) el.classList.toggle('hidden', v.toLowerCase() !== name);
  });
  msg('');
  if (name === 'login') renderGoogleButton();
}
function busy(id, on) { const b = $(id); if (b) { b.disabled = !!on; b.textContent = on ? 'لحظة…' : b.dataset.label; } }

function bindAuthUI() {
  const on = function (id, fn) { const el = $(id); if (el) el.addEventListener('click', fn); };
  on('linkForgot', function () { showView('reset'); });
  on('linkSignup', function () { showView('signup'); });
  on('linkLoginFromSignup', function () { showView('login'); });
  on('linkLoginFromReset', function () { showView('login'); });
  on('linkLoginFromLink', function () { pendingGoogleCred = null; showView('login'); });
  on('btnLogin', doLogin);
  on('btnSignup', doSignup);
  on('btnReset', doReset);
  on('btnLink', doLink);
  ['loginPw', 'suPw2', 'lkPw'].forEach(function (id) {
    const el = $(id);
    if (el) el.addEventListener('keydown', function (e) { if (e.key === 'Enter') { if (id === 'loginPw') doLogin(); else if (id === 'suPw2') doSignup(); else doLink(); } });
  });
  ['btnLogin', 'btnSignup', 'btnReset', 'btnLink'].forEach(function (id) {
    const b = $(id); if (b) b.dataset.label = b.textContent;
  });
}

function authErr(e) {
  const c = (e && e.code) || '';
  const map = {
    'auth/invalid-email': 'الإيميل مش مكتوب صح',
    'auth/missing-email': 'اكتب الإيميل',
    'auth/user-not-found': 'مفيش حساب بالإيميل ده',
    'auth/wrong-password': 'كلمة السر غلط',
    'auth/invalid-credential': 'الإيميل أو كلمة السر غلط',
    'auth/invalid-login-credentials': 'الإيميل أو كلمة السر غلط',
    'auth/email-already-in-use': 'الإيميل ده متسجل قبل كده',
    'auth/weak-password': 'كلمة السر ضعيفة — ٨ حروف على الأقل',
    'auth/too-many-requests': 'محاولات كتير — استنى شوية وجرب تاني',
    'auth/network-request-failed': 'النت واقع — جرب تاني',
    'auth/user-disabled': 'الحساب ده متوقف',
    'auth/missing-password': 'اكتب كلمة السر',
    'auth/operation-not-allowed': 'الدخول بالإيميل مش مفعّل دلوقتي',
    'auth/account-exists-with-different-credential': 'الإيميل ده متسجل بطريقة تانية'
  };
  return map[c] || 'حصلت مشكلة — جرب تاني';
}

function fails() { try { return JSON.parse(localStorage.getItem(FAIL_KEY) || '{}'); } catch (e) { return {}; } }
function noteFail() {
  const f = fails(); const now = Date.now();
  f.n = (f.n || 0) + 1;
  if (f.n >= 5) { f.until = now + 60000; f.n = 0; }
  try { localStorage.setItem(FAIL_KEY, JSON.stringify(f)); } catch (e) {}
}
function lockLeft() { const f = fails(); return (f.until && f.until > Date.now()) ? Math.ceil((f.until - Date.now()) / 1000) : 0; }
function clearFails() { try { localStorage.removeItem(FAIL_KEY); } catch (e) {} }

let signupPhoto = '';
let avatarInput = null;

function pickAvatar() {
  if (!avatarInput) {
    avatarInput = document.createElement('input');
    avatarInput.type = 'file';
    avatarInput.accept = 'image/*';
    avatarInput.style.display = 'none';
    avatarInput.addEventListener('change', onAvatarFile);
    document.body.appendChild(avatarInput);
  }
  avatarInput.value = '';
  avatarInput.click();
}

function onAvatarFile(ev) {
  const f = ev.target.files && ev.target.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = function () {
    const img = new Image();
    img.onload = function () {
      const side = Math.min(img.width, img.height);
      const cv = document.createElement('canvas');
      cv.width = 256; cv.height = 256;
      cv.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
      const data = cv.toDataURL('image/jpeg', 0.8);
      if (data.length > 300000) { toast('الصورة كبيرة، جرّب صورة أصغر'); return; }
      state.settings.photo = data;
      save(); renderAll();
      toast('تم تغيير الصورة ✅');
    };
    img.src = String(reader.result);
  };
  reader.readAsDataURL(f);
}


function onSignupPhoto(ev) {
  const f = ev.target.files && ev.target.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = function () {
    const img = new Image();
    img.onload = function () {
      const side = Math.min(img.width, img.height);
      const cv = document.createElement('canvas');
      cv.width = 256; cv.height = 256;
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
      const data = cv.toDataURL('image/jpeg', 0.8);
      if (data.length > 300000) { msg('الصورة كبيرة، جرّب صورة أصغر', 'err'); return; }
      signupPhoto = data;
      const btn = $('suPhotoBtn');
      if (btn) btn.innerHTML = '<img src="' + data + '" class="w-16 h-16 object-cover" alt="">';
      const lbl = $('suPhotoLabel');
      if (lbl) lbl.textContent = 'تغيير الصورة';
    };
    img.src = String(reader.result);
  };
  reader.readAsDataURL(f);
}

function usernameKey(v) { return String(v || '').trim().toLowerCase(); }
function validUsername(v) { return /^[\p{L}\p{N} ._]{3,20}$/u.test(String(v || '').trim()); }

async function resolveLoginId(v) {
  const val = String(v || '').trim();
  if (!val) return null;
  if (val.indexOf('@') > 0) return val;
  if (!db) return null;
  try {
    const snap = await db.collection('usernames').doc(usernameKey(val)).get();
    if (snap.exists && snap.data() && snap.data().email) return snap.data().email;
  } catch (e) { console.warn(e); }
  return null;
}

async function doLogin() {
  const idv = ($('loginId') || {}).value || '';
  const pw = ($('loginPw') || {}).value || '';
  if (!String(idv).trim()) return msg('اكتب اسم المستخدم أو الإيميل', 'err');
  if (!pw) return msg('اكتب كلمة السر', 'err');
  const left = lockLeft();
  if (left) return msg('محاولات كتير غلط — استنى ' + left + ' ثانية وجرب تاني', 'err');
  busy('btnLogin', true);
  try {
    const email = await resolveLoginId(idv);
    if (!email) { noteFail(); busy('btnLogin', false); return msg('مفيش حساب بالاسم ده', 'err'); }
    await auth.signInWithEmailAndPassword(email, pw);
    clearFails();
  } catch (e) { console.warn(e); noteFail(); msg(authErr(e), 'err'); }
  busy('btnLogin', false);
}

async function doSignup() {
  const u = String(($('suUser') || {}).value || '').trim();
  const em = String(($('suEmail') || {}).value || '').trim();
  const p1 = ($('suPw') || {}).value || '';
  const p2 = ($('suPw2') || {}).value || '';
  if (!validUsername(u)) return msg('اسم المستخدم من ٣ لـ ٢٠ حرف — عربي أو إنجليزي أو أرقام، والمسافة والنقطة والشرطة السفلية مسموحين', 'err');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return msg('اكتب إيميل صح', 'err');
  if (!p1 || p1.length < 8) return msg('كلمة السر ٨ حروف على الأقل', 'err');
  if (p1 !== p2) return msg('كلمتين السر مش زي بعض', 'err');
  busy('btnSignup', true);
  try {
    let taken = false;
    try { const snap = await db.collection('usernames').doc(usernameKey(u)).get(); taken = snap.exists; } catch (e) {}
    if (taken) { busy('btnSignup', false); return msg('اسم المستخدم ده محجوز، جرب غيره', 'err'); }
    const cred = await auth.createUserWithEmailAndPassword(em, p1);
    try { await cred.user.updateProfile({ displayName: u }); } catch (e) {}
    if (!state.settings.displayName) { state.settings.displayName = u; }
    save();
    try {
      await db.collection('usernames').doc(usernameKey(u)).set({ email: em.toLowerCase(), uid: cred.user.uid, createdAt: new Date().toISOString() });
    } catch (e) { console.warn(e); }
    clearFails();
  } catch (e) { console.warn(e); msg(authErr(e), 'err'); }
  busy('btnSignup', false);
}

async function doReset() {
  const v = String(($('rsId') || {}).value || '').trim();
  if (!v) return msg('اكتب الإيميل أو اسم المستخدم', 'err');
  busy('btnReset', true);
  try {
    const email = await resolveLoginId(v);
    if (!email) { busy('btnReset', false); return msg('مفيش حساب بالبيانات دي', 'err'); }
    await auth.sendPasswordResetEmail(email, { url: location.origin + '/reset.html' });
    msg('بعتنالك لينك على إيميلك. افتحه من الموبايل أو الكمبيوتر وحدد كلمة سر جديدة.', 'ok');
  } catch (e) { console.warn(e); msg(authErr(e), 'err'); }
  busy('btnReset', false);
}

async function doLink() {
  const pw = ($('lkPw') || {}).value || '';
  if (!pw) return msg('اكتب كلمة السر', 'err');
  if (!pendingGoogleCred || !pendingEmail) return msg('جرّب تدخل بجوجل تاني', 'err');
  busy('btnLink', true);
  try {
    const res = await auth.signInWithEmailAndPassword(pendingEmail, pw);
    await res.user.linkWithCredential(pendingGoogleCred);
    pendingGoogleCred = null;
    msg('تم ربط جوجل بحسابك ✅', 'ok');
  } catch (e) { console.warn(e); msg(authErr(e), 'err'); }
  busy('btnLink', false);
}

/* ---------- زرار جوجل ---------- */
function renderGoogleButton() {
  const wrap = $('gsiWrap');
  if (!wrap) return;
  if (!(window.google && google.accounts && google.accounts.id)) { setTimeout(renderGoogleButton, 700); return; }
  if (!googleReady) {
    google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: onCredential, ux_mode: 'popup', auto_select: false, cancel_on_tap_outside: true });
    googleReady = true;
  }
  wrap.innerHTML = '';
  google.accounts.id.renderButton(wrap, { type: 'icon', theme: 'outline', size: 'large', shape: 'circle', locale: 'ar' });
}
function onCredential(resp) {
  if (!resp || !resp.credential || !auth) { msg('تعذر تسجيل الدخول بجوجل', 'err'); return; }
  const cred = firebase.auth.GoogleAuthProvider.credential(resp.credential);
  auth.signInWithCredential(cred).catch(function (e) {
    console.warn(e);
    if (e && e.code === 'auth/account-exists-with-different-credential') {
      pendingGoogleCred = cred;
      pendingEmail = (e.email || (e.customData && e.customData.email) || '').toLowerCase();
      showView('link');
      msg('الإيميل ' + pendingEmail + ' عليه حساب بكلمة سر. اكتب كلمة السر مرة واحدة عشان نربط جوجل بنفس الحساب.', 'ok');
    } else {
      msg(authErr(e), 'err');
    }
  });
}
function signOutNow() {
  if (!auth) return;
  if (window.google && google.accounts && google.accounts.id) { try { google.accounts.id.disableAutoSelect(); } catch (e) {} }
  auth.signOut().then(function () { toast('تم تسجيل الخروج'); showGate(); buildGate(); showView('login'); renderGoogleButton(); });
}

/* ---------- حسابات ---------- */
function sumTotals(list) {
  let o = 0, income = 0, fuel = 0, savings = 0, oilCost = 0, extra = 0;
  (list || []).forEach(function (e) {
    if (e.type === 'oil') { oilCost += num(e.oilCost); return; }
    const inc = num(e.income) || (num(e.orders) * num(e.price || (state.settings && state.settings.lastOrderPrice) || 0));
    o += num(e.orders); income += inc; fuel += num(e.fuel); savings += num(e.savings); extra += num(e.extra);
  });
  return { orders: o, income: income, fuel: fuel, savings: savings, extra: extra, oilCost: oilCost, net: income - fuel - savings - extra - oilCost };
}
function periodEntries(period) {
  const t = todayISO();
  const month = t.slice(0, 7);
  return state.entries.filter(function (e) {
    if (!e.date || e.date > t) return false;
    if (period === 'month') return e.date.slice(0, 7) === month;
    return diffDaysISO(e.date, t) <= 6;
  });
}
function shiftEntries() { return state.entries.filter(function (e) { return e.type !== 'oil'; }); }
function openDayInfo() {
  if (!state.openDay || !state.openDay.startAt) return null;
  const start = new Date(state.openDay.startAt);
  const hours = Math.max(0, (Date.now() - start.getTime()) / 3600000);
  return { start: start, hours: hours, date: state.openDay.date || todayISO(start), stale: diffDaysISO(state.openDay.date || todayISO(start), todayISO()) > 0 };
}

/* ---------- يوم العمل ---------- */
function startDay() {
  if (state.openDay) return;
  state.openDay = { date: todayISO(), startAt: new Date().toISOString(), orders: 0, price: num(state.settings.lastOrderPrice) || 25, fuel: 0, savings: 0, hours: null };
  save(); renderAll(); toast('بدأ يوم جديد ✅');
}
function updateOpenDay(field, value) {
  if (!state.openDay) return;
  state.openDay[field] = num(value);
  save();
}
function endDay() {
  const info = openDayInfo();
  if (!state.openDay || !info) return;
  const endAt = new Date();
  let hours = num(state.openDay.hours);
  if (!hours || hours <= 0) hours = Math.round(info.hours * 10) / 10;
  const orders = num(state.openDay.orders), price = num(state.openDay.price), fuel = num(state.openDay.fuel), savings = num(state.openDay.savings);
  const income = orders * price;
  state.entries.push({
    type: 'shift',
    id: 'd' + Date.now() + Math.random().toString(36).slice(2, 6),
    date: state.openDay.date || todayISO(info.start),
    startAt: state.openDay.startAt,
    endAt: endAt.toISOString(),
    orders: orders, price: price, hours: hours, fuel: fuel, savings: savings,
    income: income, net: income - fuel - savings, oilCost: 0
  });
  if (price > 0) state.settings.lastOrderPrice = price;
  state.openDay = null;
  save(); renderAll();
  toast('تم إنهاء اليوم وتسجيله في السجل ✅');
}

/* ---------- الرسم ---------- */
function renderAll() {
  const ae = document.activeElement;
  if (ae && ae.tagName === 'INPUT' && ae.id && /^(openOrders|openPrice|openFuel|openSavings|endHours)$/.test(ae.id)) return;
  const page = currentView;
  setNavActive(page);
  if (page === 'home') renderHome();
  else if (page === 'shifts') renderShifts();
  else if (page === 'history') renderHistory();
  else if (page === 'oil') renderOil();
  else if (page === 'settings') renderSettings();
}
const VIEWS = {
  home: { title: 'الرئيسية', sub: 'التقرير الكامل' },
  shifts: { title: 'الشفتات', sub: 'تسجيل يوم الشغل' },
  history: { title: 'السجل', sub: 'كل الأيام المسجلة' },
  oil: { title: 'الزيت والبنزين', sub: 'المتابعة والمصاريف' },
  settings: { title: 'الإعدادات', sub: 'حسابك والشكل والخصوصية' }
};
let currentView = 'home';

function route() {
  let v = (location.hash || '#home').replace('#', '');
  if (!VIEWS[v]) v = 'home';
  currentView = v;
  document.querySelectorAll('[data-view]').forEach(function (sec) {
    sec.classList.toggle('hidden', sec.getAttribute('data-view') !== v);
  });
  const t = $('pageTitle'), sb = $('pageSub');
  if (t) t.textContent = VIEWS[v].title;
  if (sb) sb.textContent = VIEWS[v].sub;
  setNavActive(v);
  try { window.scrollTo(0, 0); } catch (e) {}
  if (dataReady) renderAll();
}

function setNavActive(page) {
  document.querySelectorAll('[data-nav]').forEach(function (a) {
    const on = a.getAttribute('data-nav') === page;
    a.className = on
      ? 'flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl text-orange-600 dark:text-orange-400 font-extrabold text-[11px]'
      : 'flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl text-slate-500 dark:text-slate-400 font-bold text-[11px]';
  });
}
function openDayBannerHtml(withButton) {
  const info = openDayInfo();
  if (!info) return '';
  return '<div class="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-2xl p-3.5 flex items-start gap-2.5">' +
    '<span class="text-lg">⏳</span><div class="flex-1 min-w-0">' +
    '<p class="text-xs font-extrabold text-amber-900 dark:text-amber-200">يوم مفتوح من ' + fmtDate(info.date) + '</p>' +
    '<p class="text-[11px] text-amber-800/80 dark:text-amber-300/80">بدأ ' + fmtTime(state.openDay.startAt) + ' • مستمر بقاله ' + info.hours.toFixed(1) + ' ساعة' + (info.stale ? ' — ناسي تقفله؟' : '') + '</p>' +
    '</div>' + (withButton ? '<button onclick="openEndDay()" class="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold shrink-0">إنهاء اليوم</button>' : '') + '</div>';
}

/* ===== الرئيسية ===== */
function renderHome() {
  const t = sumTotals(state.entries);
  const p = sumTotals(periodEntries(state.period || '7days'));
  const set = function (id, v) { const el = $(id); if (el) el.textContent = v; };
  set('totalNet', fmt(t.net)); set('totalIncome', fmt(t.income)); set('totalOrders', fmt(t.orders));
  set('totalSavings', fmt(t.savings)); set('totalFuel', fmt(t.fuel));
  set('periodOrders', fmt(p.orders)); set('periodGross', fmt(p.income) + ' ج.م'); set('periodNet', fmt(p.net) + ' ج.م');
  set('periodFuel', fmt(p.fuel) + ' ج.م'); set('periodSavings', fmt(p.savings) + ' ج.م'); set('periodOilCost', fmt(p.oilCost) + ' ج.م');
  set('periodHours', fmt(periodEntries(state.period || '7days').reduce(function (a, e) { return a + num(e.hours); }, 0)));
  const b = $('homeOpenBanner'); if (b) b.innerHTML = openDayBannerHtml(true);
  const cnt = $('homeShiftsCount'); if (cnt) cnt.textContent = shiftEntries().length;
  const last = shiftEntries().slice().sort(function (a, b2) { return String(b2.date).localeCompare(String(a.date)); })[0];
  const lastEl = $('homeLastDay');
  if (lastEl) lastEl.textContent = last ? (fmtDate(last.date) + ' • ' + fmt(last.income) + ' ج.م') : 'لسه مفيش أيام مسجلة';
  const nameEl = $('homeName');
  if (nameEl) nameEl.textContent = state.settings.displayName || (user && user.displayName) || 'صاحب الحساب';
  const av = $('homeAvatar');
  if (av) {
    const nm = state.settings.displayName || (user && user.displayName) || '';
    const ph = state.settings.photo || (user && user.photoURL) || '';
    av.innerHTML = ph ? ('<img src="' + ph + '" class="w-12 h-12 object-cover" alt="">') : (nm ? nm.trim().charAt(0) : '؟');
  }
  const compEl = $('homeCompany');
  if (compEl) compEl.textContent = state.settings.company ? state.settings.company : 'مفيش شركة محددة';
}

/* ===== الشفتات ===== */
function renderShifts() {
  const box = $('shiftBox'); if (!box) return;
  const info = openDayInfo();
  if (!info) {
    box.innerHTML = '<div class="text-center py-6">' +
      '<p class="text-sm font-extrabold text-slate-800 dark:text-white mb-1">مفيش يوم شغال دلوقتي</p>' +
      '<p class="text-[11px] text-slate-500 dark:text-slate-400 mb-4">لما تبدأ الشغل دوس «ابدأ اليوم». اليوم بيفضل مفتوح لحد ما تدوس «إنهاء اليوم».</p>' +
      '<button onclick="startDay()" class="px-6 py-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-extrabold shadow-sm mb-5">ابدأ اليوم</button>' +
      '<div class="text-right border-t border-slate-200 dark:border-slate-700 pt-4">' +
      '<label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">سعر الأوردر الافتراضي (ج.م)</label>' +
      '<div class="flex gap-2">' +
      '<input id="prePrice" type="number" inputmode="decimal" min="0" step="0.5" value="' + num(state.settings.lastOrderPrice || 25) + '" class="flex-1 px-3.5 py-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-base font-bold focus:outline-none focus:ring-2 focus:ring-orange-500">' +
      '<button onclick="saveDefaultPrice()" class="px-4 py-3 rounded-xl bg-slate-800 dark:bg-slate-700 text-white text-xs font-extrabold">حفظ</button>' +
      '</div><p class="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">بيتحط تلقائي في كل شفت جديد، وتقدر تغيّره في الشفت نفسه.</p></div></div>';
    return;
  }
  const o = state.openDay;
  box.innerHTML =
    '<div class="flex items-center justify-between mb-3"><div>' +
    '<p class="text-sm font-extrabold text-slate-800 dark:text-white">اليوم مفتوح</p>' +
    '<p class="text-[11px] text-slate-500 dark:text-slate-400">بدأ ' + fmtTime(o.startAt) + ' • ' + fmtDate(info.date) + '</p></div>' +
    '<span class="text-xs font-extrabold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">' + info.hours.toFixed(1) + ' ساعة</span></div>' +
    (info.stale ? '<div class="mb-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-[11px] font-bold text-amber-800 dark:text-amber-300">اليوم ده مفتوح من ' + fmtDate(info.date) + ' — لسه مفتوح زي ما هو. دوس إنهاء اليوم لما تخلص.</div>' : '') +
    '<p class="text-[11px] text-slate-500 dark:text-slate-400 mb-4 text-right">لما تخلص الشغل دوس «إنهاء اليوم» وهتلاقي خانة تحط فيها عدد الأوردرات وسعر الأوردر والبنزين والتحويش، وتشوف الدخل والصافي قبل ما تأكد.</p>' +
    '<button onclick="openEndDay()" class="w-full py-3.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-extrabold shadow-sm">إنهاء اليوم وتسجيله في السجل</button>';
}

function field(label, id, val) {
  return '<div><label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">' + label + '</label>' +
    '<input id="' + id + '" type="number" inputmode="decimal" min="0" step="0.5" value="' + num(val) + '" class="w-full px-3.5 py-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-base font-bold focus:outline-none focus:ring-2 focus:ring-orange-500"></div>';
}
function saveDefaultPrice() {
  const el = $('prePrice');
  const v = num(el && el.value);
  if (!v || v <= 0) { toast('اكتب سعر أكبر من صفر'); return; }
  state.settings.lastOrderPrice = v;
  save(); renderAll();
  toast('تم حفظ سعر الأوردر ✅');
}

function updateLiveIncome() {
  const o = state.openDay; if (!o) return;
  const inc = num(o.orders) * num(o.price);
  const a = $('liveIncome'), b = $('liveCalc');
  if (a) a.textContent = fmt(inc) + ' ج.م';
  if (b) b.textContent = fmt(num(o.orders)) + ' أوردر × ' + fmt(num(o.price)) + ' ج.م';
}

function bindOpenDayInputs() {
  [['openOrders', 'orders'], ['openPrice', 'price'], ['openFuel', 'fuel'], ['openSavings', 'savings'], ['endHours', 'hours']].forEach(function (p) {
    const el = $(p[0]); if (!el) return;
    el.addEventListener('input', function () { updateOpenDay(p[1], el.value); if (p[1] === 'orders' || p[1] === 'price') updateLiveIncome(); });
  });
}

function openEndDay() {
  if (!state.openDay) return;
  const o = state.openDay, info = openDayInfo();
  const set = function (id, v) { const el = $(id); if (el) el.value = v; };
  set('endOrders', num(o.orders) || '');
  set('endPrice', num(o.price) || num(state.settings.lastOrderPrice) || 25);
  set('endFuel', num(o.fuel) || '');
  set('endSavings', num(o.savings) || '');
  set('endExtra', num(o.extra) || '');
  set('endHoursVal', num(o.hours) > 0 ? num(o.hours) : (info ? Math.round(info.hours * 10) / 10 : 0));
  const m = $('endDayModal');
  if (m) m.classList.remove('hidden');
  updateEndPreview();
  const first = $('endOrders'); if (first) setTimeout(function () { first.focus(); }, 150);
}

function closeEndDay() {
  const m = $('endDayModal');
  if (m) m.classList.add('hidden');
}

function updateEndPreview() {
  const g = function (id) { const el = $(id); return el ? num(el.value) : 0; };
  const income = g('endOrders') * g('endPrice');
  const net = income - g('endFuel') - g('endSavings') - g('endExtra');
  const incEl = $('endIncome'), netEl = $('endNet'), calcEl = $('endCalc');
  if (incEl) incEl.textContent = fmt(income) + ' ج.م';
  if (netEl) netEl.textContent = fmt(net) + ' ج.م';
  if (calcEl) calcEl.textContent = fmt(g('endOrders')) + ' أوردر × ' + fmt(g('endPrice')) + ' ج.م';
}

function confirmEndDay() {
  const o = state.openDay;
  if (!o) { closeEndDay(); return; }
  const info = openDayInfo();
  const g = function (id) { const el = $(id); return el ? num(el.value) : 0; };
  const orders = g('endOrders'), price = g('endPrice'), fuel = g('endFuel'), savings = g('endSavings'), extra = g('endExtra');
  let hours = g('endHoursVal');
  if (!hours || hours <= 0) hours = info ? Math.round(info.hours * 10) / 10 : 0;
  const income = orders * price;
  state.entries.push({
    type: 'shift',
    id: 'd' + Date.now() + Math.random().toString(36).slice(2, 6),
    date: o.date || (info ? todayISO(info.start) : todayISO()),
    startAt: o.startAt,
    endAt: new Date().toISOString(),
    orders: orders, price: price, hours: hours, fuel: fuel, savings: savings, extra: extra,
    income: income, net: income - fuel - savings - extra, oilCost: 0
  });
  if (price > 0) state.settings.lastOrderPrice = price;
  state.openDay = null;
  save(); renderAll(); closeEndDay();
  toast('تم إنهاء اليوم وتسجيله في السجل ✅');
}

/* ===== السجل ===== */
function renderHistory() {
  const list = $('historyList'); if (!list) return;
  const arr = state.entries.slice().sort(function (a, b) {
    const da = a.endAt || a.date, dbv = b.endAt || b.date;
    return String(dbv).localeCompare(String(da));
  });
  if (!arr.length) { list.innerHTML = '<p class="text-center text-xs text-slate-500 py-8">مفيش أيام مسجلة لحد دلوقتي</p>'; return; }
  list.innerHTML = arr.map(function (e) {
    if (e.type === 'oil') {
      return '<div class="bg-white dark:bg-slate-900 rounded-2xl p-3.5 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between">' +
        '<div><p class="text-xs font-extrabold text-amber-700 dark:text-amber-400">تغيير زيت</p><p class="text-[11px] text-slate-500">' + fmtDate(e.date) + '</p></div>' +
        '<div class="flex items-center gap-3"><span class="text-sm font-black text-amber-700 dark:text-amber-300">' + fmt(e.oilCost) + ' ج.م</span>' +
        '<button onclick="deleteEntry(\'' + e.id + '\')" class="text-slate-400 hover:text-rose-600 text-lg">🗑️</button></div></div>';
    }
    return '<div class="bg-white dark:bg-slate-900 rounded-2xl p-3.5 border border-slate-200/80 dark:border-slate-800 fade-in">' +
      '<div class="flex items-start justify-between mb-2"><div><p class="text-xs font-extrabold text-slate-800 dark:text-white">' + fmtDate(e.date) + '</p>' +
      '<p class="text-[11px] text-slate-500 dark:text-slate-400">' + (e.startAt ? fmtTime(e.startAt) + ' ← ' + fmtTime(e.endAt) : '') + ' • ' + fmt(e.hours) + ' ساعة</p></div>' +
      '<button onclick="deleteEntry(\'' + e.id + '\')" class="text-slate-400 hover:text-rose-600 text-lg">🗑️</button></div>' +
      '<div class="grid grid-cols-4 gap-1.5 text-center">' +
      cell('الدخل', fmt(e.income), 'slate') + cell('البنزين', fmt(e.fuel), 'rose') + cell('التحويش', fmt(e.savings), 'sky') + cell('الصافي', fmt(e.net), 'emerald') +
      '</div><p class="text-[11px] text-slate-500 dark:text-slate-400 mt-2">' + fmt(e.orders) + ' أوردر × ' + fmt(e.price) + ' ج.م' +
      (num(e.extra) > 0 ? ' • مصاريف تانية ' + fmt(e.extra) + ' ج.م' : '') + '</p></div>';
  }).join('');
}
function cell(label, val, color) {
  const map = { slate: 'bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-white', rose: 'bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300', sky: 'bg-sky-50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300', emerald: 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300' };
  return '<div class="rounded-xl p-1.5 ' + map[color] + '"><p class="text-[10px] font-bold opacity-70">' + label + '</p><p class="text-xs font-black">' + val + '</p></div>';
}
function deleteEntry(id) {
  if (!confirm('تحذف اليوم ده من السجل؟')) return;
  state.entries = state.entries.filter(function (e) { return e.id !== id; });
  save(); renderAll(); toast('اتحذف من السجل');
}

/* ===== الزيت والبنزين ===== */
function renderOil() {
  const el = $('oilBox'); if (!el) return;
  const o = state.oil;
  const elapsed = diffDaysISO(o.lastChangeDate, todayISO());
  const target = Math.max(1, num(o.targetDays) || 20);
  const remaining = target - elapsed;
  const pct = Math.min(100, Math.round((elapsed / target) * 100));
  const fuelTotal = sumTotals(shiftEntries()).fuel;
  el.innerHTML =
    '<div class="flex items-center justify-between mb-3"><div><p class="text-sm font-extrabold text-slate-800 dark:text-white">متابعة تغيير الزيت</p>' +
    '<p class="text-[11px] text-slate-500 dark:text-slate-400">آخر تغيير: ' + fmtDate(o.lastChangeDate) + ' • التكلفة ' + fmt(o.cost) + ' ج.م</p></div>' +
    '<span class="text-xs font-extrabold px-2.5 py-1 rounded-full ' + (remaining <= 0 ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300') + '">' + (remaining <= 0 ? 'مستحق' : 'باقي ' + remaining + ' يوم') + '</span></div>' +
    '<div class="w-full h-3 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden mb-2"><div class="h-full ' + (remaining <= 0 ? 'bg-rose-500' : 'bg-emerald-500') + ' rounded-full" style="width:' + pct + '%"></div></div>' +
    '<p class="text-[11px] text-slate-500 dark:text-slate-400 mb-3">مر ' + elapsed + ' يوم من أصل ' + target + ' يوم</p>' +
    '<div class="flex flex-wrap gap-2 mb-4">' +
    '<button onclick="logOil()" class="flex-1 py-2.5 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold">تم تغيير الزيت (' + fmt(o.cost) + ' ج)</button>' +
    '<button onclick="toggleOilSettings()" class="py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold">إعدادات الزيت</button></div>' +
    '<div id="oilSettings" class="hidden grid grid-cols-2 gap-3 mb-4">' +
    '<div><label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">تاريخ آخر تغيير</label><input id="oilDate" type="date" value="' + o.lastChangeDate + '" class="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold"></div>' +
    '<div><label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">كل كام يوم</label><input id="oilTarget" type="number" min="1" value="' + target + '" class="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold"></div>' +
    '<div><label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">تكلفة التغيير (ج.م)</label><input id="oilCost" type="number" min="0" value="' + num(o.cost) + '" class="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold"></div>' +
    '<div class="flex items-end"><button onclick="saveOilSettings()" class="w-full py-2.5 rounded-xl bg-slate-800 dark:bg-slate-700 text-white text-xs font-extrabold">حفظ</button></div></div>' +
    '<div class="bg-white dark:bg-slate-900 rounded-2xl p-3.5 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between">' +
    '<span class="text-xs font-bold text-slate-600 dark:text-slate-300">إجمالي البنزين اللي دفعته</span>' +
    '<span class="text-base font-black text-rose-600 dark:text-rose-400">' + fmt(fuelTotal) + ' ج.م</span></div>';
}
function toggleOilSettings() { const el = $('oilSettings'); if (el) el.classList.toggle('hidden'); }
function saveOilSettings() {
  const d = $('oilDate'), t = $('oilTarget'), c = $('oilCost');
  if (d && d.value) state.oil.lastChangeDate = d.value;
  if (t) state.oil.targetDays = Math.max(1, num(t.value) || 20);
  if (c) state.oil.cost = Math.max(0, num(c.value) || 250);
  save(); renderAll(); toast('تم حفظ إعدادات الزيت');
}
function logOil() {
  if (!confirm('تسجيل تغيير زيت بقيمة ' + fmt(state.oil.cost) + ' جنيه؟')) return;
  const today = todayISO();
  state.entries.push({ type: 'oil', id: 'o' + Date.now(), date: today, oilCost: num(state.oil.cost), orders: 0, price: 0, hours: 0, fuel: 0, savings: 0, income: 0, net: 0 });
  state.oil.lastChangeDate = today;
  save(); renderAll(); toast('تم تسجيل تغيير الزيت ✅');
}

/* ===== الإعدادات ===== */
function renderSettings() {
  const box = $('settingsBox'); if (!box) return;
  const s = state.settings;
  const photo = s.photo || (user && user.photoURL) || '';
  const name = s.displayName || (user && user.displayName) || '';
  box.innerHTML =
    '<div class="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800">' +
    '<div class="flex items-center gap-3 mb-4">' +
    '<button type="button" onclick="pickAvatar()" aria-label="تغيير الصورة" class="relative w-14 h-14 shrink-0">' +
    '<span class="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center text-xl font-black text-slate-500">' +
    (photo ? '<img src="' + photo + '" class="w-14 h-14 object-cover" alt="">' : (name ? name.charAt(0) : '؟')) + '</span>' +
    '<span class="absolute -bottom-1 -left-1 w-5 h-5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 shadow-sm"><svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h1.5l1-1.5h7l1 1.5H19a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"/><circle cx="12" cy="13" r="3" stroke-width="2"/></svg></span>' +
    '</button>' +
    '<div class="min-w-0"><p class="text-sm font-extrabold text-slate-800 dark:text-white truncate">' + (name || 'بدون اسم') + '</p>' +
    '<p class="text-[11px] text-slate-500 dark:text-slate-400 truncate">' + ((user && user.email) || '') + '</p></div></div>' +
    '<label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">اسمك في البرنامج</label>' +
    '<input id="setName" type="text" value="' + esc(name) + '" placeholder="اكتب اسمك" class="w-full px-3.5 py-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold mb-3 focus:outline-none focus:ring-2 focus:ring-orange-500">' +
    '<label class="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">الشركة أو الشغل اللي بتشتغل فيه</label>' +
    '<input id="setCompany" type="text" value="' + esc(s.company || '') + '" placeholder="مثال: طلبات" class="w-full px-3.5 py-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold mb-3 focus:outline-none focus:ring-2 focus:ring-orange-500">' +
    '<div class="flex items-center justify-between py-2"><span class="text-xs font-bold text-slate-600 dark:text-slate-300">صورة شخصية (اختيارية)</span>' +
    '<div class="flex gap-2"><button onclick="useGooglePhoto()" class="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-bold">استخدم صورة جوجل</button>' +
    '<button onclick="removePhoto()" class="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-bold">شيلها</button></div></div>' +
    '<button onclick="saveProfile()" class="w-full mt-2 py-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-extrabold">حفظ البيانات</button></div>' +

    '<div class="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800">' +
    '<p class="text-sm font-extrabold text-slate-800 dark:text-white mb-3">الشكل</p>' +
    '<div class="flex items-center justify-between mb-3"><span class="text-xs font-bold text-slate-600 dark:text-slate-300">الوضع الغامق</span>' +
    '<button id="darkToggle" onclick="toggleDark()" class="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-bold">تبديل</button></div>' +
    '<p class="text-xs font-bold text-slate-600 dark:text-slate-300 mb-2">صورة الخلفية</p>' +
    '<div class="grid grid-cols-4 gap-2">' +
    bgBtn('none', 'بدون') + bgBtn('sunset', 'غروب') + bgBtn('mint', 'نعناع') + bgBtn('night', 'ليل') +
    '</div>' +
    '<label class="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mt-3 mb-1.5">أو ارفع صورة من جهازك</label>' +
    '<input id="bgFile" type="file" accept="image/*" class="w-full text-[11px] text-slate-600 dark:text-slate-300">' +
    '</div>' +

    '<div class="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800">' +
    '<p class="text-sm font-extrabold text-slate-800 dark:text-white mb-2">الخصوصية والسياسات</p>' +
    '<div class="text-[11px] leading-6 text-slate-600 dark:text-slate-400 space-y-2">' +
    '<p>الموقع ده بيحسبلك شغلك اليومي: الأوردرات، الدخل، البنزين، التحويش، ومتابعة تغيير الزيت.</p>' +
    '<p>عشان تدخل، بنستخدم حسابك على جوجل — بناخد اسمك وإيميلك وصورتك بس، ومش بنشوف إيميلاتك ولا أي حاجة تانية.</p>' +
    '<p>بيانات شغلك بتتخزن على حسابك في قاعدة بيانات آمنة، وكل مستخدم بيشوف بياناته هو بس — محدش تاني يقدر يفتحها.</p>' +
    '<p>مفيش أي إعلانات، ومفيش بيع بيانات، ومفيش مشاركة مع أي طرف تاني.</p>' +
    '<p>تقدر تسجل خروج في أي وقت من هنا، وبياناتك بتفضل محفوظة على حسابك.</p></div>' +
    '<button onclick="signOutNow()" class="w-full mt-3 py-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-sm font-extrabold">تسجيل الخروج</button>' +
    '</div>';
  const bgf = $('bgFile');
  if (bgf) bgf.addEventListener('change', onBgFile);
}
function esc(s) { return String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
function bgBtn(key, label) {
  const on = (state.settings.background || 'none') === key;
  return '<button onclick="setBg(\'' + key + '\')" class="py-2 rounded-xl text-[11px] font-bold border ' + (on ? 'border-orange-500 text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/30' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300') + '">' + label + '</button>';
}
function setBg(key) {
  state.settings.background = key;
  save(); applyBackground(); renderSettings();
}
function toggleDark() { setTheme(!document.documentElement.classList.contains('dark')); renderSettings(); }
function saveProfile() {
  const n = $('setName'), c = $('setCompany');
  if (n) state.settings.displayName = n.value.trim();
  if (c) state.settings.company = c.value.trim();
  save(); renderAll(); toast('تم حفظ بياناتك ✅');
}
function useGooglePhoto() {
  if (user && user.photoURL) { state.settings.photo = user.photoURL; save(); renderSettings(); toast('تم استخدام صورة جوجل'); }
  else toast('مفيش صورة على حسابك');
}
function removePhoto() { state.settings.photo = ''; save(); renderSettings(); toast('تم شيل الصورة'); }
function onBgFile(ev) {
  const f = ev.target.files && ev.target.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = function () {
    const img = new Image();
    img.onload = function () {
      const max = 900;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      const data = cv.toDataURL('image/jpeg', 0.72);
      if (data.length > 400000) { toast('الصورة كبيرة، جرّب صورة أصغر'); return; }
      state.settings.background = data;
      save(); applyBackground(); renderSettings(); toast('تم تغيير الخلفية ✅');
    };
    img.src = String(reader.result);
  };
  reader.readAsDataURL(f);
}

/* ---------- التشغيل ---------- */
applyTheme();
document.addEventListener('DOMContentLoaded', function () {
  initCloud();
  window.addEventListener('hashchange', route);
  route();
  const tt = $('themeToggle');
  if (tt) tt.addEventListener('click', function () { setTheme(!document.documentElement.classList.contains('dark')); renderAll(); });
  document.querySelectorAll('[data-period]').forEach(function (b) {
    b.addEventListener('click', function () {
      state.period = b.getAttribute('data-period');
      document.querySelectorAll('[data-period]').forEach(function (x) {
        const on = x === b;
        x.className = on ? 'px-3 py-1.5 rounded-lg text-xs font-bold bg-orange-500 text-white shadow-sm transition' : 'px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 transition';
      });
      renderAll();
    });
  });
});
