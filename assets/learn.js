/* Novapex course player.
   One page app at /learn/app. Hash routes:
     #/            welcome page (new learners) or your path, with every lesson listed
     #/start       pick goal, level and tracks
     #/l/<id>      a lesson
     #/playbook    everything the learner has written
     #/cert        Foundations certificate
     #/cert/pro    Pro certificate (Foundations + Pro level, paid)
     #/join        save progress / sign in
     #/in/<link>   redeem a sign-in link
     #/unlock      the full course and coaching
     #/admin       owner only: learners and unlocking
   Progress lives in localStorage and, once signed in, in the account
   (POST /api/learn action=save). Lessons come from /api/learn action=lesson,
   which only sends paid lessons to paid accounts.                           */
(function () {
  'use strict';

  var API = '/api/learn';
  var LS_TOKEN = 'np_learn_token', LS_PROG = 'np_learn_progress', LS_VOICE = 'np_learn_voice';
  var FOUNDATION = ['m1', 'm2', 'm3'];
  var RANKS = [[0, 'Starter'], [150, 'Apprentice'], [400, 'Practitioner'], [800, 'Strategist'], [1500, 'Pro']];

  var $app = document.getElementById('app');
  var S = { token: null, me: null, outline: null, p: null, cache: {}, saveT: null, voice: false };

  /* ---------- tiny helpers ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function el(html) { var d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }
  function qs(s, r) { return (r || document).querySelector(s); }
  function qsa(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function stripTags(h) { var d = document.createElement('div'); d.innerHTML = h; return (d.textContent || '').replace(/\s+/g, ' ').trim(); }
  function track(name, params) { try { if (window.gtag) window.gtag('event', name, params || {}); } catch (e) {} }
  function icon(n) {
    var p = {
      check: '<path d="M4 12.5 L9.5 18 L20 6.5"/>', lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
      play: '<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
      sound: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>', mute: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/>',
      book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/>', flame: '<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-7 1 1 2 2 3 4 0-3 0-5 0-7z"/>',
      list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="3"/>', film: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9v6l5-3z" fill="currentColor"/>',
      star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.5 2.9 1-6.1L3.2 9.5l6.1-.9z"/>', clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
      soon: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12"/>', arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>', back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
      award: '<circle cx="12" cy="9" r="6"/><path d="M8.5 14 7 21l5-3 5 3-1.5-7"/>', user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'
    }[n] || '';
    return '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  }

  /* ---------- API ---------- */
  function api(action, data) {
    var body = Object.assign({ action: action }, data || {});
    if (S.token && !body.token) body.token = S.token;
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { j._status = r.status; return j; }); })
      .catch(function () { return { _status: 0, error: 'network' }; });
  }

  /* ---------- progress ---------- */
  function blank() { return { v: 1, done: {}, pos: {}, xp: 0, days: [], wb: {}, got: {}, vid: {}, prefs: null, tasks: {} }; }
  function loadLocal() { try { return Object.assign(blank(), JSON.parse(localStorage.getItem(LS_PROG) || '{}')); } catch (e) { return blank(); } }
  function merge(a, b) {
    // Combine two progress records (local and account). Never loses work.
    a = Object.assign(blank(), a || {}); b = Object.assign(blank(), b || {});
    var o = blank();
    o.done = Object.assign({}, b.done, a.done);
    o.got = Object.assign({}, b.got, a.got);
    o.tasks = Object.assign({}, b.tasks, a.tasks);
    o.vid = Object.assign({}, b.vid, a.vid);
    o.pos = Object.assign({}, b.pos, a.pos);
    o.wb = Object.assign({}, b.wb);
    Object.keys(a.wb).forEach(function (k) { if (a.wb[k] && (!o.wb[k] || a.wb[k].length > o.wb[k].length)) o.wb[k] = a.wb[k]; });
    o.xp = Math.max(a.xp || 0, b.xp || 0);
    o.days = Array.from(new Set((a.days || []).concat(b.days || []))).sort().slice(-120);
    o.prefs = a.prefs || b.prefs;
    o.certName = a.certName || b.certName;
    o.pv = 2; if (b.pv !== 2) o.pos = Object.assign({}, a.pv === 2 ? a.pos : {}); if (a.pv !== 2) o.pos = Object.assign({}, b.pv === 2 ? b.pos : {});
    return o;
  }
  function freshen(p) { if (p.pv !== 2) { p.pos = {}; p.pv = 2; } return p; }
  function save(now) {
    localStorage.setItem(LS_PROG, JSON.stringify(S.p));
    if (!S.token) return;
    clearTimeout(S.saveT);
    S.saveT = setTimeout(function () { api('save', { progress: S.p }); }, now ? 0 : 1200);
  }
  function addXP(key, n) {
    if (S.p.got[key]) return 0;
    S.p.got[key] = 1; S.p.xp += n;
    var t = today(); if (S.p.days.indexOf(t) === -1) S.p.days.push(t);
    save(); renderXP();
    return n;
  }
  function streak() {
    var set = {}; (S.p.days || []).forEach(function (d) { set[d] = 1; });
    var d = new Date(), n = 0;
    if (!set[today()]) d.setDate(d.getDate() - 1);
    for (;;) {
      var k = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
      if (!set[k]) break; n++; d.setDate(d.getDate() - 1);
    }
    return n;
  }
  function rank(xp) { var r = RANKS[0]; RANKS.forEach(function (x) { if (xp >= x[0]) r = x; }); var nx = RANKS[RANKS.indexOf(r) + 1]; return { name: r[1], next: nx ? nx[0] : null, nextName: nx ? nx[1] : null, from: r[0] }; }

  /* ---------- outline helpers ---------- */
  function modules() { return S.outline.modules; }
  function modById(id) { return modules().filter(function (m) { return m.id === id; })[0]; }
  function lessonInfo(id) {
    for (var i = 0; i < modules().length; i++) {
      var m = modules()[i];
      for (var j = 0; j < m.lessons.length; j++) if (m.lessons[j].id === id) return { m: m, l: m.lessons[j], i: j };
    }
    return null;
  }
  function isPaid() { return !!(S.me && S.me.paid); }
  function canOpen(l) { return l.ready && (l.free || isPaid()); }
  function pathModules() {
    var prefs = S.p.prefs || { tracks: [] };
    var out = modules().filter(function (m) { return m.level === 'found'; });
    var order = prefs.tracks || [];
    order.forEach(function (t) { var m = modules().filter(function (x) { return x.track === t; })[0]; if (m) out.push(m); });
    return out.concat(modules().filter(function (m) { return m.level === 'pro'; }));
  }
  function otherTracks() {
    var on = (S.p.prefs && S.p.prefs.tracks) || [];
    return modules().filter(function (m) { return m.level === 'tracks' && on.indexOf(m.track) === -1; });
  }
  function modStats(m) {
    var done = m.lessons.filter(function (l) { return S.p.done[l.id]; }).length;
    return { done: done, total: m.lessons.length, pct: Math.round(done / m.lessons.length * 100) };
  }
  function nextLesson() {
    var ms = pathModules();
    for (var i = 0; i < ms.length; i++) for (var j = 0; j < ms[i].lessons.length; j++) {
      var l = ms[i].lessons[j];
      if (!S.p.done[l.id] && l.ready && (l.free || isPaid())) return { m: ms[i], l: l };
    }
    for (i = 0; i < ms.length; i++) for (j = 0; j < ms[i].lessons.length; j++) {
      l = ms[i].lessons[j]; if (!S.p.done[l.id] && l.ready) return { m: ms[i], l: l, locked: true };
    }
    return null;
  }
  function foundationDone() { return FOUNDATION.every(function (id) { var m = modById(id); return m && modStats(m).done === m.lessons.length; }); }
  function proMods() { return modules().filter(function (m) { return m.level === 'pro'; }); }
  function proDone() { return isPaid() && foundationDone() && proMods().every(function (m) { return modStats(m).done === m.lessons.length; }); }
  function wbFields() {
    // Every Playbook field, in course order, with its source lesson.
    var out = [];
    modules().forEach(function (m) { m.lessons.forEach(function (l) { (S.wbIndex[l.id] || []).forEach(function (f) { out.push({ m: m, l: l, key: f.key, label: f.label }); }); }); });
    return out;
  }

  /* ---------- chrome ---------- */
  function renderXP() {
    var x = qs('#lx-xp'), s = qs('#lx-streak');
    if (x) x.textContent = S.p.xp;
    if (s) s.textContent = streak();
  }
  function chrome(inner, opts) {
    opts = opts || {};
    var who = S.me ? (S.me.name || S.me.email) : null;
    return '<div class="lx-top"><div class="lx-top-in">' +
      '<a class="brand" href="/" aria-label="Novapex home"><svg viewBox="58 58 164 168" aria-hidden="true" fill="currentColor"><path d="M140,65 L215,215 L65,215 Z M194.6,210.5 L118.6,97.5 L105.4,106.5 L181.4,219.5 Z" fill-rule="evenodd"/></svg><span>NOVAPEX</span></a>' +
      '<a class="lx-crumb" href="#/">Marketing course</a>' +
      '<button class="lx-pill lx-listbtn' + (opts.nav ? ' docked' : '') + '" id="lx-listbtn" aria-expanded="false" aria-controls="lx-nav">' + icon('list') + '<span>Lessons</span></button>' +
      '<div class="lx-top-r">' +
      '<span class="lx-pill" title="Days in a row">' + icon('flame') + '<b id="lx-streak">' + streak() + '</b></span>' +
      '<span class="lx-pill" title="Experience points">' + icon('star') + '<b id="lx-xp">' + S.p.xp + '</b><small>XP</small></span>' +
      '<a class="lx-pill lx-hide-sm" href="#/playbook">' + icon('book') + '<span>Playbook</span></a>' +
      (who ? '<button class="lx-pill lx-acct" id="lx-acct">' + icon('user') + '<span class="lx-hide-sm">' + esc(who.split('@')[0]) + '</span></button>' : '<a class="btn btn-sm lx-saveb" href="#/join">Save<span class="lx-hide-sm">&nbsp;progress</span></a>') +
      '</div></div></div>' +
      '<div class="lx-shell' + (opts.nav ? ' docked' : '') + '">' + courseNav(opts.nav) + '<div class="lx-main' + (opts.narrow ? ' narrow' : '') + '">' + inner + '</div></div>';
  }
  /* ---------- lesson list: where you are, what is done, what is next ---------- */
  function num(m, i) { return m.n + '.' + (i + 1); }
  function courseNav(cur) {
    var info = cur ? lessonInfo(cur) : null, nx = nextLesson(), here = info ? info.m : nx ? nx.m : null, lvl = null;
    var all = 0, done = 0; modules().forEach(function (m) { var s = modStats(m); all += s.total; done += s.done; });
    return '<aside class="lx-nav" id="lx-nav" aria-label="Lesson list"><div class="lx-nav-h"><b>Lessons</b><small>' + done + ' of ' + all + ' done</small><button class="lx-x" id="lx-navx" aria-label="Close lesson list">' + icon('x') + '</button></div>' +
      '<div class="lx-bar"><i style="width:' + Math.round(done / all * 100) + '%"></i></div>' +
      modules().map(function (m) {
        var s = modStats(m), head = '', open = S.navOpen && m.id in S.navOpen ? S.navOpen[m.id] : m === here;
        if (m.level !== lvl) { lvl = m.level; head = '<p class="lx-nav-l">' + esc((S.outline.levels.filter(function (x) { return x.id === lvl; })[0] || {}).title) + '</p>'; }
        return head + '<details data-m="' + m.id + '"' + (open ? ' open' : '') + '><summary><b>' + m.n + '. ' + esc(m.title) + '</b><small>' + (s.done === s.total ? icon('check') : s.done + '/' + s.total) + '</small></summary><ol>' +
          m.lessons.map(function (l, i) {
            var st = l.id === cur ? 'now' : S.p.done[l.id] ? 'done' : canOpen(l) ? 'open' : 'locked';
            return '<li class="' + st + (S.p.done[l.id] ? ' ticked' : '') + '"><a href="#/l/' + l.id + '"' + (st === 'now' ? ' aria-current="page"' : '') + '><i>' + (S.p.done[l.id] ? icon('check') : st === 'locked' ? icon('lock') : num(m, i)) + '</i><span>' + esc(l.title) + (st === 'now' ? '<em>You are here</em>' : nx && nx.l.id === l.id ? '<em>Next</em>' : '') + '</span></a></li>';
          }).join('') + '</ol></details>';
      }).join('') + '</aside><div class="lx-scrim" id="lx-scrim"></div>';
  }
  function bindNav() {
    var nav = qs('#lx-nav'), btn = qs('#lx-listbtn'); if (!nav || !btn) return;
    function show(on) { document.body.classList.toggle('lx-navopen', on); btn.setAttribute('aria-expanded', on); if (on) centre(); }
    function centre() { var c = qs('li.now', nav) || qs('details[open]', nav); if (c) nav.scrollTop = Math.max(0, c.getBoundingClientRect().top - nav.getBoundingClientRect().top + nav.scrollTop - 160); }
    show(false); btn.onclick = function () { show(!document.body.classList.contains('lx-navopen')); };
    qs('#lx-navx').onclick = qs('#lx-scrim').onclick = function () { show(false); };
    qsa('a', nav).forEach(function (a) { a.addEventListener('click', function () { show(false); }); });
    qsa('details', nav).forEach(function (d) { qs('summary', d).addEventListener('click', function () { S.navOpen = S.navOpen || {}; S.navOpen[d.getAttribute('data-m')] = !d.open; }); });
    centre();
  }
  function videoTag(v, id) {
    var b = '/assets/video/' + v.id;
    return '<div class="lx-video"><video id="' + id + '" controls playsinline preload="none" poster="' + b + '.jpg"><source src="' + b + '.mp4" type="video/mp4"><track kind="captions" src="' + b + '.vtt" srclang="en" label="English"></video></div>';
  }
  function clock(s) { s = Math.round(s); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }

  function bindChrome() {
    bindNav();
    var a = qs('#lx-acct');
    if (a) a.onclick = function () {
      var m = qs('.lx-menu'); if (m) { m.remove(); return; }
      m = el('<div class="lx-menu"><p><b>' + esc(S.me.name || 'Your account') + '</b><br><small>' + esc(S.me.email) + '</small><br><small>' + (S.me.owner ? 'Owner: full access' : S.me.paid ? 'Full course' : 'Free account') + '</small></p>' +
        '<a href="#/playbook">My Playbook</a>' + (foundationDone() ? '<a href="#/cert">Foundations certificate</a>' : '') + (proDone() ? '<a href="#/cert/pro">Pro certificate</a>' : '') + '<a href="#/start">Change my interests</a>' +
        (S.me.paid ? '' : '<a href="#/unlock">Unlock the full course</a>') + (S.me.owner ? '<a href="#/admin">Learners (owner)</a>' : '') +
        '<button id="lx-out">Sign out on this device</button></div>');
      a.parentNode.appendChild(m);
      qs('#lx-out').onclick = function () { localStorage.removeItem(LS_TOKEN); localStorage.removeItem(LS_PROG); location.hash = '#/'; location.reload(); };
      setTimeout(function () { document.addEventListener('click', function off(e) { if (!m.contains(e.target) && e.target !== a) { m.remove(); document.removeEventListener('click', off); } }); }, 0);
    };
  }

  /* ---------- views ---------- */
  function ring(pct, size) {
    size = size || 44;
    return '<span class="lx-ring" style="--p:' + pct + ';width:' + size + 'px;height:' + size + 'px"><span>' + pct + '%</span></span>';
  }

  function viewDash() {
    var nx = nextLesson(), r = rank(S.p.xp), ms = S.p.prefs ? pathModules() : modules();
    var allL = 0, doneL = 0; ms.forEach(function (m) { var s = modStats(m); allL += s.total; doneL += s.done; });
    var pct = allL ? Math.round(doneL / allL * 100) : 0;
    var name = S.me && S.me.name ? S.me.name.split(' ')[0] : '';
    var fresh = !doneL && !Object.keys(S.p.pos).length, intro = S.outline.intro;
    var goal = S.p.prefs ? (S.outline.goals.filter(function (g) { return g.id === S.p.prefs.goal; })[0] || {}).title || '' : '';
    var h = fresh ? welcome(nx, name) : '<section class="lx-hero">' +
      '<div><p class="eyebrow">' + (doneL ? 'Welcome back' + (name ? ', ' + esc(name) : '') : 'Your path is ready' + (name ? ', ' + esc(name) : '')) + '</p>' +
      '<h1>' + (nx ? (doneL ? 'Pick up where you left off.' : 'Start with lesson 1.') : 'You have finished everything that is open.') + '</h1>' +
      (goal ? '<p class="sub">Goal: <b>' + esc(goal) + '</b> &middot; ' + doneL + ' of ' + allL + ' lessons on your path</p>' : '') +
      (nx ? '<a class="btn lx-go" href="#/l/' + nx.l.id + '">' + (nx.locked ? icon('lock') : icon('play')) + '<span>' + (nx.locked ? 'Next: ' : '') + esc(nx.l.title) + '</span><small>' + nx.l.mins + ' min</small></a>' : '') +
      '</div><div class="lx-hero-stats">' + ring(pct, 96) +
      '<div><p class="lx-rank">' + icon('award') + ' ' + r.name + '</p>' +
      (r.next ? '<div class="lx-bar"><i style="width:' + Math.min(100, Math.round((S.p.xp - r.from) / (r.next - r.from) * 100)) + '%"></i></div><small>' + (r.next - S.p.xp) + ' XP to ' + r.nextName + '</small>' : '<small>Top rank</small>') +
      '<p class="lx-streakline">' + icon('flame') + ' ' + streak() + '-day streak</p></div></div></section>';

    if (!S.token) h += '<div class="lx-note">' + icon('user') + '<span>Your progress is only saved on this device. <a href="#/join">Save it to your account</a> so you can carry on from any phone or laptop.</span></div>';
    if (proDone()) h += '<div class="lx-note good">' + icon('award') + '<span>You finished the Pro level. <a href="#/cert/pro">Get your Pro certificate</a>.</span></div>';
    else if (foundationDone()) h += '<div class="lx-note good">' + icon('award') + '<span>You finished Foundations. <a href="#/cert">Get your certificate</a>.</span></div>';

    if (!fresh && !S.p.prefs) h += '<div class="lx-note">' + icon('star') + '<span>Tell us your goal and we will put the right skill tracks on your path. <a href="#/start">Choose my interests</a></span></div>';
    h += '<h2 class="lx-h2" id="lessons">' + (S.p.prefs ? 'Your path' : 'All the lessons') + ' <small>' + doneL + ' of ' + allL + ' done' + (intro && !fresh ? ' &middot; <a href="#/intro">How this course works</a>' : '') + '</small></h2><div class="lx-mods">' + ms.map(function (m) { return modCard(m); }).join('') + '</div>';
    var others = S.p.prefs ? otherTracks() : [];
    if (others.length) h += '<h2 class="lx-h2">More skill tracks <small>First lesson of each is free</small></h2><div class="lx-mods">' + others.map(function (m) { return modCard(m, true); }).join('') + '</div>';
    if (!isPaid()) h += upsellCard();
    $app.innerHTML = chrome(h); bindChrome();
    qsa('[data-addtrack]').forEach(function (b) {
      b.onclick = function () { if (!S.p.prefs) S.p.prefs = { goal: null, level: null, tracks: [] }; S.p.prefs.tracks.push(b.getAttribute('data-addtrack')); save(); viewDash(); };
    });
    qsa('.lx-mod-h').forEach(function (b) { b.onclick = function () { b.parentNode.classList.toggle('open'); }; });
  }

  function welcome(nx, name) {
    var v = S.outline.intro, vids = modules().some(function (m) { return m.lessons.some(function (l) { return l.video; }); });
    return '<section class="lx-hero lx-welcome"><div><p class="eyebrow">Welcome' + (name ? ', ' + esc(name) : '') + '</p><h1>Learn marketing, one short lesson at a time.</h1>' +
      '<p class="sub">Start with lesson 1 and go in order. Foundations is ' + FOUNDATION.length + ' free modules. After that, pick the skills you want.</p>' +
      '<div class="lx-wcta">' + (nx ? '<a class="btn lx-go" href="#/l/' + nx.l.id + '">' + icon('play') + '<span>Start lesson 1</span><small>' + nx.l.mins + ' min</small></a>' : '') +
      '<a class="btn ghost" href="#/start">' + (S.p.prefs ? 'Change my interests' : 'Choose my interests') + '</a></div></div>' + (v ? videoTag(v, 'lx-intro') : '') + '</section>' +
      '<ol class="lx-how">' + [[vids ? 'film' : 'play', 'Watch', vids ? 'A one-minute animated video explains the idea.' : 'Meet the idea in a minute.'], ['book', 'Learn', 'A full lesson: the idea, a worked example, the steps and the mistakes to avoid.'], ['star', 'Practise', 'One or two questions to make it stick.'], ['check', 'Do', 'One small task for your own business.']].map(function (x, i) { return '<li>' + icon(x[0]) + '<b>' + (i + 1) + '. ' + x[1] + '</b><span>' + x[2] + '</span></li>'; }).join('') + '</ol>';
  }
  function viewIntro() {
    var v = S.outline.intro, nx = nextLesson(); if (!v) { location.hash = '#/'; return; }
    $app.innerHTML = chrome('<div class="lx-introp"><p class="eyebrow">Start here</p><h1>How this course works</h1>' + videoTag(v, 'lx-intro') + '<div class="lx-done-cta">' + (nx ? '<a class="btn" href="#/l/' + nx.l.id + '">' + (Object.keys(S.p.done).length ? 'Next: ' + esc(nx.l.title) : 'Start lesson 1') + '<span class="arrow" aria-hidden="true">&rarr;</span></a>' : '') + '<a class="btn ghost" href="#/">See all lessons</a></div></div>', { narrow: true }); bindChrome();
  }

  function modCard(m, extra) {
    var s = modStats(m), lvl = (S.outline.levels.filter(function (x) { return x.id === m.level; })[0] || {}).title;
    var open = !extra && (s.done < s.total) && (m.level === 'found' || m.lessons.some(function (l) { return S.p.done[l.id]; }) || m === pathModules().filter(function (x) { return modStats(x).done < x.lessons.length; })[0]);
    return '<article class="lx-mod' + (open ? ' open' : '') + (s.done === s.total ? ' complete' : '') + '">' +
      '<button class="lx-mod-h">' + ring(s.pct) + '<span class="lx-mod-t"><small>' + esc(lvl) + ' &middot; Module ' + m.n + '</small><b>' + esc(m.title) + '</b><span>' + esc(m.blurb) + '</span></span><span class="lx-chev"></span></button>' +
      '<div class="lx-mod-b"><p class="lx-outcome"><b>You finish with:</b> ' + esc(m.outcome) + '</p><ol class="lx-lessons">' +
      m.lessons.map(function (l, li) {
        var st = S.p.done[l.id] ? 'done' : !l.ready ? 'soon' : canOpen(l) ? 'open' : 'locked';
        var tag = st === 'done' ? icon('check') : st === 'soon' ? icon('soon') : st === 'locked' ? icon('lock') : icon('play');
        var lab = st === 'soon' ? '<em>Coming soon</em>' : st === 'locked' ? '<em>Full course</em>' : l.free && !isPaid() ? '<em class="free">Free</em>' : '';
        return '<li class="' + st + '"><a href="#/l/' + l.id + '"><span class="lx-st">' + tag + '</span><span class="lx-lt"><b>' + num(m, li) + '&ensp;' + esc(l.title) + '</b><small>' + esc(l.summary) + '</small></span><span class="lx-lm">' + lab + '<small>' + (l.video ? icon('film') : '') + l.mins + ' min</small></span></a></li>';
      }).join('') + '</ol>' +
      (extra ? '<button class="btn btn-sm ghost" data-addtrack="' + m.track + '">Add to my path</button>' : '') + '</div></article>';
  }

  function upsellCard() {
    var pr = S.outline.pricing;
    return '<section class="lx-upsell"><div><p class="eyebrow">Full course</p><h2>Go from beginner to pro.</h2>' +
      '<p>Every lesson in every skill track, the Pro level with brand and a full marketing plan, new lessons as they are released, and the Pro certificate.</p>' +
      '<a class="btn" href="#/unlock">See what you unlock' + '<span class="arrow" aria-hidden="true">&rarr;</span></a></div>' +
      '<ul class="ticks"><li>' + icon('check') + '<span>9 skill tracks, 54 lessons</span></li><li>' + icon('check') + '<span>Brand, positioning and a full marketing plan</span></li><li>' + icon('check') + '<span>Your Playbook grows into a real plan</span></li><li>' + icon('check') + '<span>Optional 1-on-1 coaching</span></li></ul></section>';
  }

  /* ---------- onboarding ---------- */
  function viewStart() {
    var o = S.outline, prefs = S.p.prefs ? JSON.parse(JSON.stringify(S.p.prefs)) : { goal: null, level: null, tracks: [] };
    var step = 0;
    var levels = [['new', 'Brand new', 'I have never really done marketing.'], ['some', 'I have tried', 'I post or run a page, but I am not sure what works.'], ['work', 'I do it for work', 'Marketing is part of my job or my business.']];
    function draw() {
      var h = '<div class="lx-onb"><div class="lx-dots">' + [0, 1, 2].map(function (i) { return '<i class="' + (i <= step ? 'on' : '') + '"></i>'; }).join('') + '</div>';
      if (step === 0) {
        h += '<p class="eyebrow">Step 1 of 3</p><h1>What do you want marketing to do for you?</h1><p class="sub">We will build your path around it. You can change it later.</p><div class="lx-choices">' +
          o.goals.map(function (g) { return '<button class="lx-choice' + (prefs.goal === g.id ? ' on' : '') + '" data-goal="' + g.id + '"><b>' + esc(g.title) + '</b></button>'; }).join('') + '</div>';
      } else if (step === 1) {
        h += '<p class="eyebrow">Step 2 of 3</p><h1>Where are you starting from?</h1><p class="sub">Everyone does Foundations. It is short, and even pros find gaps.</p><div class="lx-choices">' +
          levels.map(function (l) { return '<button class="lx-choice' + (prefs.level === l[0] ? ' on' : '') + '" data-level="' + l[0] + '"><b>' + l[1] + '</b><span>' + l[2] + '</span></button>'; }).join('') + '</div>';
      } else {
        h += '<p class="eyebrow">Step 3 of 3</p><h1>Pick the skills you want.</h1><p class="sub">We picked some for your goal. Choose as many as you like. The first lesson of every track is free.</p><div class="lx-choices grid">' +
          o.tracks.map(function (t) { return '<button class="lx-choice' + (prefs.tracks.indexOf(t.id) !== -1 ? ' on' : '') + '" data-track="' + t.id + '"><b>' + esc(t.title) + '</b><span>' + esc(t.line) + '</span></button>'; }).join('') + '</div>';
      }
      var ok = step === 0 ? prefs.goal : step === 1 ? prefs.level : prefs.tracks.length;
      h += '<div class="lx-onb-nav">' + (step ? '<button class="btn ghost" id="lx-back">Back</button>' : '<span></span>') + '<button class="btn" id="lx-next"' + (ok ? '' : ' disabled') + '>' + (step === 2 ? 'Build my path' : 'Next') + '<span class="arrow" aria-hidden="true">&rarr;</span></button></div></div>';
      $app.innerHTML = chrome(h, { narrow: true }); bindChrome();
      qsa('[data-goal]').forEach(function (b) { b.onclick = function () { prefs.goal = b.getAttribute('data-goal'); var g = o.goals.filter(function (x) { return x.id === prefs.goal; })[0]; if (!S.p.prefs) prefs.tracks = g.tracks.slice(); draw(); }; });
      qsa('[data-level]').forEach(function (b) { b.onclick = function () { prefs.level = b.getAttribute('data-level'); draw(); }; });
      qsa('[data-track]').forEach(function (b) { b.onclick = function () { var t = b.getAttribute('data-track'), i = prefs.tracks.indexOf(t); if (i === -1) prefs.tracks.push(t); else prefs.tracks.splice(i, 1); draw(); }; });
      var bk = qs('#lx-back'); if (bk) bk.onclick = function () { step--; draw(); };
      qs('#lx-next').onclick = function () {
        if (step < 2) { step++; draw(); return; }
        S.p.prefs = prefs; save(true); track('course_path_built', { goal: prefs.goal, level: prefs.level, tracks: prefs.tracks.join(',') });
        location.hash = '#/';
      };
    }
    draw();
  }

  /* ---------- lesson player ---------- */
  function viewLesson(id) {
    var info = lessonInfo(id);
    if (!info) { location.hash = '#/'; return; }
    if (!info.l.ready) return viewSoon(info);
    if (!canOpen(info.l)) return viewLocked(info);
    $app.innerHTML = chrome('<div class="lx-loading">Loading lesson&hellip;</div>', { narrow: true, nav: id }); bindChrome();
    var got = S.cache[id] ? Promise.resolve(S.cache[id]) : api('lesson', { id: id }).then(function (r) {
      if (r._status === 402) return 'locked';
      if (r._status !== 200) return null;
      S.cache[id] = r; return r;
    });
    got.then(function (L) {
      if (L === 'locked') return viewLocked(info);
      if (!L) { $app.innerHTML = chrome('<div class="lx-empty"><h2>Could not load this lesson.</h2><p>Check your connection and try again.</p><a class="btn" href="#/l/' + id + '">Try again</a></div>', { narrow: true, nav: id }); bindChrome(); return; }
      player(info, L);
    });
  }

  function player(info, L) {
    var steps = L.steps, i = Math.min(S.p.pos[L.id] || 0, steps.length - 1);
    if (S.p.done[L.id]) i = 0;
    var hasV = !!L.video, total = steps.length + (hasV ? 1 : 0);
    if (hasV && i === 0) i = -1;   // step -1 is the video
    track('course_lesson_open', { lesson: L.id });

    function frame(inner, canGo, label) {
      var at = i + (hasV ? 1 : 0), pct = Math.round(at / total * 100), t = i < 0 ? 'watch' : steps[i].t;
      var stage = t === 'watch' ? 0 : t === 'lesson' ? 1 : t === 'write' || t === 'task' ? 3 : 2;
      return '<div class="lx-player">' +
        '<div class="lx-pbar"><a class="lx-x" href="#/" aria-label="Close lesson">' + icon('x') + '</a><div class="lx-bar big"><i style="width:' + pct + '%"></i></div>' +
        '<button class="lx-voice' + (S.voice ? ' on' : '') + '" id="lx-voice" aria-label="Read aloud" title="Read this lesson aloud">' + icon(S.voice ? 'sound' : 'mute') + '</button></div>' +
        '<div class="lx-lhead"><p>Module ' + info.m.n + ': ' + esc(info.m.title) + ' &middot; Lesson ' + (info.i + 1) + ' of ' + info.m.lessons.length + '</p><h1>' + esc(L.title) + '</h1></div>' +
        '<div class="lx-where"><ol class="lx-stages">' + ['Watch', 'Learn', 'Practise', 'Do'].map(function (n, x) { return !x && !hasV ? '' : '<li class="' + (x === stage ? 'on' : '') + '"' + (x === stage ? ' aria-current="step"' : '') + '>' + n + '</li>'; }).join('') + '</ol><span>' + (at + 1) + ' / ' + total + '</span></div>' +
        '<div class="lx-card" id="lx-card">' + inner + '</div>' +
        '<div class="lx-foot"><button class="btn ghost" id="lx-prev"' + (at ? '' : ' hidden') + '>' + icon('back') + '</button><span class="lx-fb" id="lx-fb"></span><button class="btn" id="lx-go"' + (canGo ? '' : ' disabled') + '>' + (label || 'Continue') + '</button></div></div>';
    }

    function go() {
      S.p.pos[L.id] = i + 1; save();
      if (i + 1 >= steps.length) return finish();   // the last step is always the task or the Playbook answer
      i++; draw();
    }

    function drawVideo() {
      stopVoice();
      $app.innerHTML = chrome(frame(videoTag(L.video, 'lx-vid') + '<p class="lx-vnote">' + esc(info.l.summary) + ' <b>' + clock(L.video.dur) + '</b></p>', true, 'Continue to the lesson'), { narrow: true, nav: L.id }); bindChrome();
      var v = qs('#lx-vid'), btn = qs('#lx-go'), vb = qs('#lx-voice'); vb.hidden = true;
      v.onplay = function () { track('course_video_play', { lesson: L.id }); };
      v.onended = function () { S.p.vid[L.id] = 1; var g = addXP(L.id + ':vid', 5); save(); qs('#lx-fb').textContent = g ? 'Watched +' + g + ' XP' : 'Watched'; qs('#lx-fb').className = 'lx-fb good'; btn.classList.add('pulse'); };
      btn.onclick = function () { v.pause(); i = 0; draw(); };
      document.onkeydown = null; window.scrollTo(0, 0);
    }

    function draw() {
      if (i < 0) return drawVideo();
      stopVoice();
      var s = steps[i], k = L.id + ':' + i;
      var html = '', canGo = true, label = 'Continue';
      if (s.t === 'lesson') {
        html = '<div class="lx-lesson"><p class="lx-kind">' + icon('book') + ' The lesson &middot; ' + (L.read || 3) + ' min read</p>' + s.sections.map(function (x, n) {
          return '<section><h2>' + esc(x.h) + (x.vo ? '<button class="lx-say" data-vo="' + n + '" aria-label="Listen to this part">' + icon('sound') + '<span>Listen</span></button>' : '') + '</h2><div class="lx-body">' + x.body + '</div>' +
            (x.img ? '<img loading="lazy" width="1280" height="720" src="/assets/video/' + x.img.id + '.webp" alt="' + esc(x.img.alt) + '">' : '') + '</section>';
        }).join('') + (s.points.length ? '<section class="lx-keep"><h2>Remember this</h2><ul class="lx-recap">' + s.points.map(function (p) { return '<li>' + icon('check') + '<span>' + p + '</span></li>'; }).join('') + '</ul></section>' : '') + '<p class="lx-made">Palesa, Thabo, Neo and Lineo are made-up characters. Their numbers are examples, not promises.</p></div>';
        label = i + 1 < steps.length ? (/^(write|task)$/.test(steps[i + 1].t) ? 'Now try it yourself' : 'Now practise') : 'Finish lesson';
      }
      else if (s.t === 'read') html = '<h2>' + esc(s.h) + '</h2><div class="lx-body">' + s.body + '</div>';
      else if (s.t === 'example') html = '<h2>' + esc(s.h) + '</h2><div class="lx-ex"><div class="bad"><small>Before</small><p>' + s.bad + '</p></div><div class="good"><small>After</small><p>' + s.good + '</p></div></div><p class="lx-why">' + s.why + '</p>';
      else if (s.t === 'quiz') { html = '<p class="lx-kind">Quick check</p><h2 class="q">' + s.q + '</h2><div class="lx-opts">' + s.options.map(function (o, n) { return '<button class="lx-opt" data-n="' + n + '"><span>' + o.a + '</span></button>'; }).join('') + '</div>'; canGo = false; }
      else if (s.t === 'multi') { html = '<p class="lx-kind">Tick all that apply</p><h2 class="q">' + s.q + '</h2><div class="lx-opts multi">' + s.options.map(function (o, n) { return '<button class="lx-opt" data-n="' + n + '"><i></i><span>' + o.a + '</span></button>'; }).join('') + '</div><p class="lx-why" hidden>' + s.why + '</p>'; label = 'Check'; }
      else if (s.t === 'sort') { html = '<p class="lx-kind">Sort it</p><h2 class="q">' + s.q + '</h2><div class="lx-sort">' + s.items.map(function (it, n) { return '<div class="lx-si" data-n="' + n + '"><span>' + it.a + '</span><div class="lx-sb"><button data-b="0">' + esc(s.buckets[0]) + '</button><button data-b="1">' + esc(s.buckets[1]) + '</button></div></div>'; }).join('') + '</div><p class="lx-why" hidden>' + s.why + '</p>'; label = 'Check'; canGo = false; }
      else if (s.t === 'order') { html = '<p class="lx-kind">Put it in order</p><h2 class="q">' + s.q + '</h2><ol class="lx-picked" id="lx-picked"></ol><div class="lx-pool" id="lx-pool"></div><p class="lx-why" hidden>' + s.why + '</p>'; label = 'Check'; canGo = false; }
      else if (s.t === 'flip') { html = '<p class="lx-kind">Think first</p><h2 class="q">' + s.q + '</h2><div class="lx-flip" id="lx-flip"><div class="front"><p>' + s.front + '</p><button class="btn btn-sm ghost" id="lx-reveal">Reveal</button></div><div class="back"><p>' + s.back + '</p></div></div>'; canGo = false; }
      else if (s.t === 'write') {
        var v = S.p.wb[s.key] || '';
        html = '<p class="lx-kind">' + icon('book') + ' Goes into your Playbook</p><h2 class="q">' + s.q + '</h2><p class="lx-hint">' + s.hint + '</p>' +
          '<label class="vh" for="lx-ta">Your answer</label><textarea id="lx-ta" rows="5" placeholder="Write your answer here. It saves as you type.">' + esc(v) + '</textarea>' +
          '<details class="lx-eg"><summary>See an example</summary><p>' + s.example + '</p></details>' +
          '<div class="lx-checks"><p>Check your answer:</p>' + s.checks.map(function (c) { return '<label><input type="checkbox"> <span>' + c + '</span></label>'; }).join('') + '</div>';
        label = 'Save and continue'; canGo = v.trim().length >= 15;
      }
      else if (s.t === 'task') { var tk = S.p.tasks[L.id]; html = '<p class="lx-kind">Do this today</p><h2>Your task</h2><div class="lx-task"><p>' + s.text + '</p><label><input type="checkbox" id="lx-tk"' + (tk ? ' checked' : '') + '> <span>I will do this (or I have done it)</span></label></div>'; }
      else if (s.t === 'recap') { html = '<p class="lx-kind">Lesson recap</p><h2>What to remember</h2><ul class="lx-recap">' + s.points.map(function (p) { return '<li>' + icon('check') + '<span>' + p + '</span></li>'; }).join('') + '</ul>'; label = 'Finish lesson'; }

      $app.innerHTML = chrome(frame(html, canGo, label), { narrow: true, nav: L.id }); bindChrome();
      var card = qs('#lx-card'), btn = qs('#lx-go'), fb = qs('#lx-fb');
      qs('#lx-prev').onclick = function () { if (i > (hasV ? -1 : 0)) { i--; draw(); } };
      qs('#lx-voice').onclick = function () { S.voice = !S.voice; localStorage.setItem(LS_VOICE, S.voice ? '1' : ''); if (!S.voice) stopVoice(); draw(); };
      function flash(t, good) { fb.textContent = t; fb.className = 'lx-fb ' + (good ? 'good' : 'bad'); }

      if (s.t === 'lesson') {
        qs('#lx-voice').hidden = true;
        qsa('.lx-say', card).forEach(function (b) {
          b.onclick = function () {
            var on = b.classList.contains('on'); stopVoice(); qsa('.lx-say', card).forEach(function (x) { x.classList.remove('on'); }); if (on) return;
            b.classList.add('on'); AUDIO = new Audio('/assets/voice/' + s.sections[+b.getAttribute('data-vo')].vo + '.mp3'); AUDIO.onended = function () { b.classList.remove('on'); }; AUDIO.play().catch(function () { b.classList.remove('on'); });
          };
        });
        btn.onclick = function () { addXP(k, 15); go(); };
      }
      if (/^(quiz|multi|sort|order)$/.test(s.t)) { var sk = el('<button class="lx-skip" type="button">Skip</button>'); qs('.lx-foot').insertBefore(sk, btn); sk.onclick = go; }
      if (s.t === 'read' || s.t === 'example' || s.t === 'recap') { btn.onclick = function () { addXP(k, 2); go(); }; }
      if (s.t === 'quiz') {
        var tries = 0;
        qsa('.lx-opt', card).forEach(function (b) {
          b.onclick = function () {
            var on = +b.getAttribute('data-n'), o = s.options[on], oclip = s.vo && s.vo.opts ? s.vo.opts[on] : null; tries++;
            qsa('.lx-opt', card).forEach(function (x) { x.classList.remove('picked'); });
            var w = b.querySelector('.lx-w'); if (!w) { w = el('<small class="lx-w"></small>'); b.appendChild(w); }
            w.innerHTML = o.why; b.classList.add(o.ok ? 'right' : 'wrong', 'picked');
            if (o.ok) { var g = addXP(k, tries === 1 ? 10 : 4); flash(tries === 1 ? 'Spot on' + (g ? ' +' + g + ' XP' : '') : 'Got it' + (g ? ' +' + g + ' XP' : ''), true); btn.disabled = false; qsa('.lx-opt', card).forEach(function (x) { x.disabled = true; }); speak(o.why, oclip); }
            else { flash('Not quite. Read why, then try again.', false); speak(o.why, oclip); }
          };
        });
        btn.onclick = go;
      }
      if (s.t === 'multi') {
        var checked = false;
        qsa('.lx-opt', card).forEach(function (b) { b.onclick = function () { if (!checked) b.classList.toggle('on'); }; });
        btn.onclick = function () {
          if (checked) return go();
          checked = true; var allRight = true;
          qsa('.lx-opt', card).forEach(function (b) {
            var o = s.options[+b.getAttribute('data-n')], on = b.classList.contains('on');
            if (on && o.ok) b.classList.add('right'); else if (on && !o.ok) { b.classList.add('wrong'); allRight = false; } else if (!on && o.ok) { b.classList.add('missed'); allRight = false; }
            b.disabled = true;
          });
          qs('.lx-why', card).hidden = false; speak(stripTags(s.why), s.vo && s.vo.why);
          var g = addXP(k, allRight ? 10 : 4); flash(allRight ? 'All correct' + (g ? ' +' + g + ' XP' : '') : 'Close. Green ones were right, dashed ones you missed.', allRight);
          btn.textContent = 'Continue';
        };
      }
      if (s.t === 'sort') {
        var picks = {}, checkedS = false;
        qsa('.lx-si', card).forEach(function (row) {
          qsa('button', row).forEach(function (b) {
            b.onclick = function () {
              if (checkedS) return;
              qsa('button', row).forEach(function (x) { x.classList.remove('on'); }); b.classList.add('on');
              picks[row.getAttribute('data-n')] = +b.getAttribute('data-b');
              btn.disabled = Object.keys(picks).length < s.items.length;
            };
          });
        });
        btn.onclick = function () {
          if (checkedS) return go();
          checkedS = true; var right = 0;
          qsa('.lx-si', card).forEach(function (row) { var n = +row.getAttribute('data-n'), ok = picks[n] === s.items[n].b; if (ok) right++; row.classList.add(ok ? 'right' : 'wrong'); if (!ok) row.querySelector('[data-b="' + s.items[n].b + '"]').classList.add('should'); });
          qs('.lx-why', card).hidden = false; speak(stripTags(s.why), s.vo && s.vo.why);
          var all = right === s.items.length, g = addXP(k, all ? 10 : 4);
          flash(right + ' of ' + s.items.length + ' right' + (g ? ' +' + g + ' XP' : ''), all); btn.textContent = 'Continue';
        };
      }
      if (s.t === 'order') {
        var pool = shuffle(s.items.map(function (t, n) { return n; })), picked = [], checkedO = false;
        if (pool.every(function (v, n) { return v === n; })) pool.reverse();
        var drawO = function () {
          qs('#lx-picked').innerHTML = picked.map(function (n, x) { return '<li data-n="' + n + '"><b>' + (x + 1) + '</b><span>' + s.items[n] + '</span></li>'; }).join('');
          qs('#lx-pool').innerHTML = pool.filter(function (n) { return picked.indexOf(n) === -1; }).map(function (n) { return '<button data-n="' + n + '">' + s.items[n] + '</button>'; }).join('');
          qsa('#lx-pool button').forEach(function (b) { b.onclick = function () { picked.push(+b.getAttribute('data-n')); drawO(); }; });
          qsa('#lx-picked li').forEach(function (li) { li.onclick = function () { if (checkedO) return; picked.splice(picked.indexOf(+li.getAttribute('data-n')), 1); drawO(); }; });
          btn.disabled = picked.length < s.items.length && !checkedO;
        };
        drawO();
        btn.onclick = function () {
          if (checkedO) return go();
          checkedO = true; var right = 0;
          qsa('#lx-picked li').forEach(function (li, x) { var ok = +li.getAttribute('data-n') === x; if (ok) right++; li.classList.add(ok ? 'right' : 'wrong'); });
          if (right < s.items.length) qs('#lx-pool').innerHTML = '<p class="lx-answer"><b>Right order:</b> ' + s.items.map(function (t, x) { return (x + 1) + '. ' + stripTags(t); }).join(' &rarr; ') + '</p>';
          qs('.lx-why', card).hidden = false; speak(stripTags(s.why), s.vo && s.vo.why);
          var all = right === s.items.length, g = addXP(k, all ? 10 : 4);
          flash(all ? 'Perfect order' + (g ? ' +' + g + ' XP' : '') : right + ' of ' + s.items.length + ' in the right place', all); btn.textContent = 'Continue';
        };
      }
      if (s.t === 'flip') {
        qs('#lx-reveal').onclick = function () { qs('#lx-flip').classList.add('turned'); btn.disabled = false; addXP(k, 3); speak(stripTags(s.back), s.vo && s.vo.back); };
        btn.onclick = go;
      }
      if (s.t === 'write') {
        var ta = qs('#lx-ta');
        ta.oninput = function () { S.p.wb[s.key] = ta.value; save(); btn.disabled = ta.value.trim().length < 15; };
        var sent = false;
        btn.onclick = function () { if (sent) return; sent = true; S.p.wb[s.key] = ta.value; var g = addXP(k, ta.value.trim().length >= 40 ? 15 : 8); if (g) flash('Saved to your Playbook +' + g + ' XP', true); setTimeout(go, g ? 450 : 0); };
        var skip = el('<button class="lx-skip" type="button">Skip for now</button>'); qs('.lx-foot').insertBefore(skip, btn); skip.onclick = go;
      }
      if (s.t === 'task') {
        qs('#lx-tk').onchange = function (e) { S.p.tasks[L.id] = e.target.checked ? today() : null; save(); if (e.target.checked) { var g = addXP(k, 5); if (g) flash('+' + g + ' XP', true); } };
        btn.onclick = go;
      }
      document.onkeydown = function (e) { if (e.key === 'Enter' && !e.shiftKey && document.activeElement.tagName !== 'TEXTAREA' && !btn.disabled) { e.preventDefault(); btn.click(); } };
      if (S.voice) speak(stepText(s), s.vo && s.vo.main);
      window.scrollTo(0, 0);
    }

    function finish() {
      stopVoice(); document.onkeydown = null;
      var first = !S.p.done[L.id];
      S.p.done[L.id] = Date.now(); S.p.pos[L.id] = 0;
      var bonus = addXP(L.id + ':done', 20); save(true);
      track('course_lesson_done', { lesson: L.id });
      var ms = modStats(info.m), modDone = first && ms.done === ms.total;
      var nx = nextLesson();
      var h = '<div class="lx-done"><div class="lx-burst">' + (modDone ? icon('award') : icon('check')) + '</div>' +
        '<p class="eyebrow">' + (modDone ? 'Module complete' : 'Lesson complete') + '</p><h1>' + (modDone ? esc(info.m.badge) + ' earned.' : 'Nice work.') + '</h1>' +
        '<p class="sub">' + (bonus ? '+' + bonus + ' XP for finishing. ' : '') + 'You have ' + S.p.xp + ' XP and a ' + streak() + '-day streak.</p>' +
        (modDone ? '<p class="lx-outcome"><b>You now have:</b> ' + esc(info.m.outcome) + '</p>' : '') +
        (FOUNDATION.indexOf(info.m.id) !== -1 && foundationDone() && modDone ? '<a class="btn ghost" href="#/cert">' + icon('award') + ' Get your Foundations certificate</a>' : '') +
        (info.m.level === 'pro' && proDone() && modDone ? '<a class="btn ghost" href="#/cert/pro">' + icon('award') + ' Get your Pro certificate</a>' : '') +
        '<div class="lx-done-cta">' + (nx ? '<a class="btn" href="#/l/' + nx.l.id + '">' + (nx.locked ? icon('lock') + ' ' : '') + 'Next: ' + esc(nx.l.title) + '<span class="arrow" aria-hidden="true">&rarr;</span></a>' : '') +
        '<a class="btn ghost" href="#/">Back to your path</a></div></div>';
      if (!S.token) h += '<div class="lx-save">' + saveForm('Keep your progress', 'You have done ' + Object.keys(S.p.done).length + ' lesson' + (Object.keys(S.p.done).length > 1 ? 's' : '') + '. Add your email so it is saved to your account and works on any device. No password.') + '</div>';
      $app.innerHTML = chrome(h, { narrow: true, nav: L.id }); bindChrome(); bindSave();
      window.scrollTo(0, 0);
      if (S.voice) speak('Lesson complete. Nice work.', S.outline.voice && S.outline.voice.done);
    }
    draw();
  }

  function viewLocked(info) {
    $app.innerHTML = chrome('<div class="lx-lock"><div class="lx-burst lock">' + icon('lock') + '</div><p class="eyebrow">' + esc(info.m.title) + '</p><h1>' + esc(info.l.title) + '</h1><p class="sub">' + esc(info.l.summary) + '</p>' +
      '<p>This lesson is part of the full course. ' + (S.me ? '' : 'Already bought it? <a href="#/join">Sign in</a>.') + '</p><div class="lx-done-cta"><a class="btn" href="#/unlock">Unlock the full course<span class="arrow" aria-hidden="true">&rarr;</span></a><a class="btn ghost" href="#/">Back to your path</a></div></div>', { narrow: true, nav: info.l.id });
    bindChrome(); track('course_paywall_seen', { lesson: info.l.id });
  }
  function viewSoon(info) {
    $app.innerHTML = chrome('<div class="lx-lock"><div class="lx-burst soon">' + icon('clock') + '</div><p class="eyebrow">Coming soon</p><h1>' + esc(info.l.title) + '</h1><p class="sub">' + esc(info.l.summary) + '</p>' +
      '<p>This lesson is being made. The course is in early access: new lessons open here as soon as they are ready, and full-course members get every one.</p><div class="lx-done-cta"><a class="btn ghost" href="#/">Back to your path</a></div></div>', { narrow: true });
    bindChrome();
  }

  /* ---------- voice (generic for now; recorded audio can replace it) ---------- */
  var VOICE = null;
  function pickVoice() {
    if (!('speechSynthesis' in window)) return;
    var vs = speechSynthesis.getVoices();
    VOICE = vs.filter(function (v) { return /en-ZA/i.test(v.lang); })[0] || vs.filter(function (v) { return /en-GB/i.test(v.lang) && /female|libby|sonia|hazel|serena|google/i.test(v.name); })[0] || vs.filter(function (v) { return /^en/i.test(v.lang); })[0] || null;
  }
  if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  function stepText(s) {
    if (s.t === 'read') return s.h + '. ' + stripTags(s.body);
    if (s.t === 'example') return s.h + '. Before: ' + stripTags(s.bad) + '. After: ' + stripTags(s.good) + '. ' + stripTags(s.why);
    if (s.t === 'quiz' || s.t === 'multi' || s.t === 'sort' || s.t === 'order' || s.t === 'flip') return stripTags(s.q);
    if (s.t === 'write') return stripTags(s.q) + ' ' + stripTags(s.hint);
    if (s.t === 'task') return 'Your task. ' + stripTags(s.text);
    if (s.t === 'recap') return 'What to remember. ' + s.points.map(stripTags).join('. ');
    return '';
  }
  /* The teacher's voice. Recorded clips (clip = file id under /assets/voice/)
     play when the lesson has them; otherwise the browser reads the text. */
  var AUDIO = null;
  function speak(t, clip) {
    if (!S.voice || !t) return;
    stopVoice();
    if (clip) {
      AUDIO = new Audio('/assets/voice/' + clip + '.mp3');
      AUDIO.play().catch(function () { AUDIO = null; tts(t); });
      return;
    }
    tts(t);
  }
  function tts(t) {
    if (!('speechSynthesis' in window)) return;
    var u = new SpeechSynthesisUtterance(stripTags(t)); if (VOICE) u.voice = VOICE; u.rate = 1; u.pitch = 1;
    speechSynthesis.speak(u);
  }
  function stopVoice() {
    if (AUDIO) { AUDIO.pause(); AUDIO = null; }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  /* ---------- join / sign in ---------- */
  function saveForm(title, line) {
    return '<form class="lx-join" id="lx-join"><h2>' + esc(title) + '</h2><p class="sub">' + line + '</p>' +
      '<label class="vh" for="lx-name">Your first name</label><input id="lx-name" name="name" placeholder="First name" autocomplete="given-name" value="' + esc(S.me ? S.me.name : '') + '">' +
      '<label class="vh" for="lx-email">Your email</label><input id="lx-email" name="email" type="email" required placeholder="Email address" autocomplete="email">' +
      '<button class="btn" type="submit">Save my progress<span class="arrow" aria-hidden="true">&rarr;</span></button><p class="lx-fine">No password. We will also send you course updates and the odd marketing tip. You can leave any time. <a href="/privacy">Privacy</a></p><p class="lx-msg" id="lx-msg" hidden></p></form>';
  }
  function bindSave(after) {
    var f = qs('#lx-join'); if (!f) return;
    f.onsubmit = function (e) {
      e.preventDefault();
      var b = f.querySelector('button'), msg = qs('#lx-msg');
      b.disabled = true; b.textContent = 'Saving...';
      api('enrol', { email: f.email.value, name: f.name.value, src: 'course-app' }).then(function (r) {
        b.disabled = false; b.textContent = 'Save my progress';
        if (r.token) {
          S.token = r.token; localStorage.setItem(LS_TOKEN, r.token); S.me = r.me;
          S.p = merge(S.p, r.me.progress); save(true);
          track(r.isNew ? 'course_signup' : 'course_signin', {});
          if (after) after(); else route();
        } else if (r.linkSent) {
          msg.hidden = false; msg.className = 'lx-msg good';
          msg.innerHTML = r.wait ? 'We sent a link less than a minute ago. Check your inbox (and spam).' : '<b>Check your inbox.</b> This email has the full course, so we sent a sign-in link to it. It works for 30 minutes.';
        } else {
          msg.hidden = false; msg.className = 'lx-msg bad';
          msg.textContent = r.error === 'email' ? 'That email does not look right. Please check it.' : 'Something went wrong. Please try again in a minute.';
        }
      });
    };
  }
  function viewJoin() {
    if (S.token) { location.hash = '#/'; return; }
    $app.innerHTML = chrome('<div class="lx-joinwrap">' + saveForm('Save your progress', 'Enter your email to keep your lessons, XP and Playbook in your account. Use the same email on any device to carry on. No password.') + '</div>', { narrow: true });
    bindChrome(); bindSave(function () { location.hash = '#/'; });
  }
  function viewRedeem(link) {
    $app.innerHTML = chrome('<div class="lx-loading">Signing you in&hellip;</div>', { narrow: true });
    api('redeem', { link: link }).then(function (r) {
      if (r.token) {
        S.token = r.token; localStorage.setItem(LS_TOKEN, r.token); S.me = r.me;
        S.p = merge(S.p, r.me.progress); save(true);
        history.replaceState(null, '', '/learn/app#/'); route();
      } else {
        $app.innerHTML = chrome('<div class="lx-empty"><h2>That link has expired or was already used.</h2><p>Sign-in links work once, for 30 minutes. Ask for a new one.</p><a class="btn" href="#/join">Get a new link</a></div>', { narrow: true });
      }
      bindChrome(); bindSave();
    });
  }

  /* ---------- playbook ---------- */
  function viewPlaybook() {
    var fields = wbFields(), filled = fields.filter(function (f) { return (S.p.wb[f.key] || '').trim(); }).length;
    var h = '<div class="lx-pb-head"><div><p class="eyebrow">Your Playbook</p><h1>Your marketing plan, written as you learn.</h1><p class="sub">Every exercise you write in a lesson lands here. ' + filled + ' of ' + fields.length + ' sections filled. Edit anything, any time.</p></div>' +
      '<div class="lx-pb-act"><button class="btn ghost btn-sm" id="lx-copy">Copy all</button><button class="btn btn-sm" onclick="window.print()">Print or save as PDF</button></div></div>';
    var last = null;
    fields.forEach(function (f) {
      if (f.m !== last) { h += '<h2 class="lx-h2">' + esc(f.m.title) + '</h2>'; last = f.m; }
      var v = S.p.wb[f.key] || '', open = canOpen(f.l);
      h += '<div class="lx-pb-item"><div class="lx-pb-t"><b>' + esc(f.label) + '</b><a href="#/l/' + f.l.id + '">' + esc(f.l.title) + '</a></div>' +
        (v || open ? '<textarea data-key="' + f.key + '" rows="3" placeholder="Not written yet. Do the lesson, or write it here.">' + esc(v) + '</textarea>' : '<p class="lx-pb-lock">' + icon('lock') + ' Part of the full course</p>') + '</div>';
    });
    $app.innerHTML = chrome('<div class="lx-pb">' + h + '</div>'); bindChrome();
    qsa('.lx-pb textarea').forEach(function (t) { t.oninput = function () { S.p.wb[t.getAttribute('data-key')] = t.value; save(); }; });
    qs('#lx-copy').onclick = function () {
      var txt = 'MY MARKETING PLAYBOOK\n\n' + fields.filter(function (f) { return S.p.wb[f.key]; }).map(function (f) { return f.label.toUpperCase() + '\n' + S.p.wb[f.key]; }).join('\n\n');
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { qs('#lx-copy').textContent = 'Copied'; }, function () { prompt('Copy your Playbook:', txt); });
    };
  }

  /* ---------- certificate ---------- */
  function viewCert(pro) {
    if (pro && !proDone()) {
      var leftP = (foundationDone() ? 0 : 1) + proMods().reduce(function (n, m) { return n + (m.lessons.length - modStats(m).done); }, 0);
      $app.innerHTML = chrome('<div class="lx-empty"><h2>Finish Foundations and the Pro level to get your Pro certificate.</h2><p>' + (isPaid() ? leftP + ' lesson' + (leftP === 1 ? '' : 's') + ' to go in the Pro level' + (foundationDone() ? '' : ', plus Foundations') + '.' : 'The Pro level is part of the full course.') + '</p><a class="btn" href="' + (isPaid() ? '#/' : '#/unlock') + '">' + (isPaid() ? 'Back to your path' : 'Unlock the full course') + '</a></div>', { narrow: true }); bindChrome(); return;
    }
    if (!pro && !foundationDone()) {
      var left = FOUNDATION.reduce(function (n, id) { var m = modById(id); return n + (m.lessons.length - modStats(m).done); }, 0);
      $app.innerHTML = chrome('<div class="lx-empty"><h2>Finish Foundations to get your certificate.</h2><p>' + left + ' lesson' + (left === 1 ? '' : 's') + ' to go.</p><a class="btn" href="#/">Back to your path</a></div>', { narrow: true }); bindChrome(); return;
    }
    var name = S.p.certName || (S.me && S.me.name) || '';
    var last = 0; (pro ? FOUNDATION.map(modById).concat(proMods()) : FOUNDATION.map(modById)).forEach(function (m) { m.lessons.forEach(function (l) { last = Math.max(last, S.p.done[l.id] || 0); }); });
    var date = new Date(last || Date.now()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    var code = (pro ? 'NPX-P-' : 'NPX-F-') + (S.me ? btoa(S.me.email).replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase() : 'LOCAL') + '-' + String(last).slice(-4);
    $app.innerHTML = chrome('<div class="lx-cert-tools"><label for="lx-cn">Name on the certificate</label><input id="lx-cn" value="' + esc(name) + '" placeholder="Your full name"><button class="btn btn-sm" onclick="window.print()">Print or save as PDF</button>' +
      '<a class="btn btn-sm ghost" target="_blank" rel="noopener" href="https://www.linkedin.com/sharing/share-offsite/?url=' + encodeURIComponent('https://www.novapex.agency/learn') + '">Share on LinkedIn</a></div>' +
      '<div class="lx-cert"><div class="lx-cert-in"><svg viewBox="58 58 164 168" aria-hidden="true"><path d="M140,65 L215,215 L65,215 Z M194.6,210.5 L118.6,97.5 L105.4,106.5 L181.4,219.5 Z" fill-rule="evenodd"/></svg>' +
      '<p class="lx-cert-k">Certificate of completion</p><p class="lx-cert-n" id="lx-cert-n">' + esc(name || 'Your name') + '</p><p>has completed</p><h2>' + (pro ? 'Marketing Pro' : 'Marketing Foundations') + '</h2>' +
      '<p class="lx-cert-d">' + (pro ? 'Foundations &middot; Brand and positioning &middot; A full marketing plan<br>The Novapex Marketing Course, Pro level' : 'Marketing, properly &middot; Know your customer &middot; Offer and message<br>15 interactive lessons from The Novapex Marketing Course') + '</p>' +
      '<div class="lx-cert-f"><span>' + date + '</span><span>Novapex &middot; novapex.agency</span><span>' + code + '</span></div></div></div>');
    bindChrome();
    qs('#lx-cn').oninput = function (e) { S.p.certName = e.target.value; qs('#lx-cert-n').textContent = e.target.value || 'Your name'; save(); };
  }

  /* ---------- unlock ---------- */
  function viewUnlock() {
    var pr = S.outline.pricing, email = S.me ? S.me.email : '';
    var price = pr.amount ? pr.currency + pr.amount : null;
    var wa = function (txt) { return 'https://wa.me/' + pr.whatsapp + '?text=' + encodeURIComponent(txt); };
    var paidCount = 0; modules().forEach(function (m) { m.lessons.forEach(function (l) { if (!l.free) paidCount++; }); });
    var h = '<div class="lx-unlock"><p class="eyebrow">The full course</p><h1>From beginner to pro, at your pace.</h1><p class="sub">You keep everything from the free course, plus ' + paidCount + ' more lessons across every skill track and the Pro level.</p>' +
      '<div class="lx-plans"><div class="card lx-plan feature"><p class="price-name">Full course</p><p class="lx-price">' + (price ? price + '<small> once</small>' : 'Ask us for the price') + '</p><p>' + esc(pr.note) + '</p>' +
      '<ul class="ticks"><li>' + icon('check') + '<span>All 9 skill tracks</span></li><li>' + icon('check') + '<span>Pro: brand, positioning and a full marketing plan</span></li><li>' + icon('check') + '<span>Every new lesson as it is released</span></li><li>' + icon('check') + '<span>Pro certificate</span></li></ul>' +
      (isPaid() ? '<p class="lx-msg good">You already have the full course.</p>' : '<a class="btn" target="_blank" rel="noopener" href="' + wa('Hi Novapex, I would like to unlock the full marketing course.' + (email ? ' My course email is ' + email + '.' : '')) + '">Unlock on WhatsApp<span class="arrow" aria-hidden="true">&rarr;</span></a><p class="lx-fine">Pay by EFT, M-Pesa or EcoCash. Your account opens the same day.</p>') + '</div>' +
      '<div class="card lx-plan"><p class="price-name">' + esc(pr.coaching.title) + '</p><p class="lx-price">' + (pr.coaching.amount ? pr.currency + pr.coaching.amount + '<small> a session</small>' : 'Limited places') + '</p><p>' + esc(pr.coaching.line) + '</p>' +
      '<ul class="ticks"><li>' + icon('check') + '<span>Your plan reviewed by a marketer</span></li><li>' + icon('check') + '<span>Help with your own business or career</span></li><li>' + icon('check') + '<span>Add it any time</span></li></ul>' +
      '<a class="btn ghost" target="_blank" rel="noopener" href="' + wa('Hi Novapex, I am interested in 1-on-1 marketing coaching with the course.' + (email ? ' My course email is ' + email + '.' : '')) + '">Ask about coaching</a></div></div>' +
      '<p class="lx-back"><a href="#/">' + icon('back') + ' Back to your path</a></p></div>';
    $app.innerHTML = chrome(h, { narrow: true }); bindChrome(); track('course_unlock_view', {});
  }

  /* ---------- owner ---------- */
  function viewAdmin() {
    if (!S.me || !S.me.owner) { location.hash = '#/'; return; }
    $app.innerHTML = chrome('<div class="lx-admin"><p class="eyebrow">Owner</p><h1>Learners</h1>' +
      '<form id="lx-grant" class="lx-grant"><input name="email" type="email" required placeholder="Learner email"><select name="tier"><option value="paid">Unlock full course</option><option value="free">Set back to free</option></select><button class="btn btn-sm">Save</button><span id="lx-gmsg"></span></form>' +
      '<div id="lx-list" class="lx-loading">Loading&hellip;</div></div>'); bindChrome();
    function load() {
      api('learners').then(function (r) {
        var rows = r.learners || [];
        var paid = rows.filter(function (x) { return x.tier !== 'free'; }).length;
        qs('#lx-list').className = '';
        qs('#lx-list').innerHTML = '<p class="sub">' + rows.length + ' learners &middot; ' + paid + ' with full access</p><div class="table-wrap"><table class="lx-table"><thead><tr><th>Learner</th><th>Access</th><th>Lessons</th><th>XP</th><th>Last active</th><th>Goal</th></tr></thead><tbody>' +
          rows.map(function (x) { return '<tr><td><b>' + esc(x.name || '-') + '</b><br><small>' + esc(x.email) + '</small></td><td>' + esc(x.tier) + '</td><td>' + x.done + '</td><td>' + x.xp + '</td><td>' + esc(x.last || '-') + '</td><td>' + esc(x.goal || '-') + '</td></tr>'; }).join('') + '</tbody></table></div>';
      });
    }
    load();
    qs('#lx-grant').onsubmit = function (e) {
      e.preventDefault(); var f = e.target;
      api('grant', { email: f.email.value, tier: f.tier.value }).then(function (r) { qs('#lx-gmsg').textContent = r.ok ? 'Saved: ' + r.user.email + ' is now ' + r.user.tier : 'Could not save (' + (r.error || 'error') + ')'; if (r.ok) { f.reset(); load(); } });
    };
  }

  /* ---------- router ---------- */
  function route() {
    var h = location.hash.replace(/^#/, '') || '/';
    stopVoice(); document.onkeydown = null;
    var m;
    if ((m = h.match(/^\/l\/([\w-]+)/))) return viewLesson(m[1]);
    if ((m = h.match(/^\/in\/(.+)$/))) return viewRedeem(m[1]);
    if (h === '/start') return viewStart();
    if (h === '/intro') return viewIntro();
    if (h === '/join') return viewJoin();
    if (h === '/playbook') return viewPlaybook();
    if (h === '/cert') return viewCert(false);
    if (h === '/cert/pro') return viewCert(true);
    if (h === '/unlock') return viewUnlock();
    if (h === '/admin') return viewAdmin();
    return viewDash();
  }

  // One lost request on a weak connection should not stop the course: try again, a little later each time.
  function outline(tries) {
    return fetch(API + '?action=outline').then(function (r) { if (!r.ok) throw new Error('outline ' + r.status); return r.json(); }).catch(function (e) {
      if (tries <= 1) throw e;
      return new Promise(function (ok) { setTimeout(ok, (5 - tries) * 900); }).then(function () { return outline(tries - 1); });
    });
  }
  function boot() {
    S.voice = localStorage.getItem(LS_VOICE) === '1';
    S.token = localStorage.getItem(LS_TOKEN);
    S.p = freshen(loadLocal());
    var o = outline(4);
    var who = S.token ? api('me') : Promise.resolve(null);
    Promise.all([o, who]).then(function (res) {
      S.outline = res[0];
      // Which lessons have Playbook fields is only known once a lesson loads;
      // the outline carries them so the Playbook can list every section.
      S.wbIndex = S.outline.playbook || {};
      var me = res[1];
      if (me && me.me) { S.me = me.me; S.p = merge(S.p, me.me.progress); save(); }
      else if (me && me._status === 401) { S.token = null; localStorage.removeItem(LS_TOKEN); }
      window.addEventListener('hashchange', route);
      route();
    }).catch(function () {
      $app.innerHTML = '<div class="lx-empty"><h2>The course could not load.</h2><p>Check your connection, then try again.</p><button class="btn" onclick="location.reload()">Try again</button></div>';
    });
  }
  boot();
})();
