/* Novapex free marketing course: accounts, progress and the paywall.

   One endpoint, many actions (POST JSON { action, ... } or GET ?action=outline).

   Accounts have no password. A free account is made from an email address and
   opens at once, like a library card. Paid and owner accounts can only be
   opened from a sign-in link sent to their inbox, so typing someone else's
   email never opens paid lessons.

   Storage is the same Upstash Redis the WhatsApp bot uses (KV_REST_API_URL,
   KV_REST_API_TOKEN). Keys:
     learn:u:<email>   the account   { email, name, tier, created }
     learn:p:<email>   the progress  { done, pos, xp, days, wb, prefs, ... }
     learn:users       a set of every email
     learn:rl:<email>  a 60-second lock on sending sign-in links

   Lessons live in api/_course.json. Files in /api starting with "_" are not
   served to the public, so paid lessons only leave through this file, and
   only to accounts that have paid. The course source is kept outside the repo
   (Desktop/Novapex/07 Course/course_src.py), which writes _course.json.       */

var crypto = require('crypto');
var COURSE = require('./_course.json');

var SITE = 'https://www.novapex.agency';
var FORMS = 'https://script.google.com/macros/s/AKfycbxKbwSz9MtLjW1cN0cC2YfnFmimm4YanmjNI-_xxce6I04zfz774n6O1xrowr6QeJEL/exec';

// Accounts that always have the whole course and can unlock it for others.
var OWNERS = ['novapex@gmail.com', 'hello@novapex.agency'];

var KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
var KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
// Signing key for sign-in tokens, derived from a secret only the server holds.
var SECRET = crypto.createHash('sha256').update('novapex-learn:' + (process.env.LEARN_SECRET || KV_TOKEN || 'dev')).digest();

var LINK_MINUTES = 30;
var MAX_PROGRESS = 120000; // bytes

/* --- Course lookups -------------------------------------------------------- */

var LESSONS = {};
COURSE.modules.forEach(function (m) {
  m.lessons.forEach(function (l) { LESSONS[l.id] = { lesson: l, module: m }; });
});

function outline() {
  // Which lessons write into the Playbook (labels only, never the lesson itself).
  var playbook = {};
  COURSE.modules.forEach(function (m) {
    m.lessons.forEach(function (l) {
      (l.steps || []).forEach(function (s) {
        if (s.t === 'write') (playbook[l.id] = playbook[l.id] || []).push({ key: s.key, label: s.label });
      });
    });
  });
  return {
    playbook: playbook,
    title: COURSE.title,
    pricing: COURSE.pricing,
    voice: COURSE.voice || null,
    intro: COURSE.intro || null,
    levels: COURSE.levels,
    tracks: COURSE.tracks,
    goals: COURSE.goals,
    modules: COURSE.modules.map(function (m) {
      return {
        id: m.id, n: m.n, title: m.title, level: m.level, track: m.track || null,
        blurb: m.blurb, outcome: m.outcome, badge: m.badge,
        lessons: m.lessons.map(function (l) {
          return { id: l.id, title: l.title, mins: l.mins, summary: l.summary, free: !!l.free, ready: !!(l.steps && l.steps.length), steps: l.steps ? l.steps.length : 0, video: !!l.video };
        })
      };
    })
  };
}

/* --- Storage ---------------------------------------------------------------- */

async function kv(cmd) {
  if (!KV_URL || !KV_TOKEN) throw new Error('no-store');
  var r = await fetch(KV_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + KV_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd)
  });
  var j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
async function getJSON(key) { var v = await kv(['GET', key]); return v ? JSON.parse(v) : null; }
function setJSON(key, val) { return kv(['SET', key, JSON.stringify(val)]); }

async function getUser(email) {
  var u = await getJSON('learn:u:' + email);
  if (!u && OWNERS.indexOf(email) !== -1) {
    // Owners are enrolled the first time anyone asks for them.
    u = { email: email, name: 'Novapex', tier: 'owner', created: Date.now() };
    await setJSON('learn:u:' + email, u);
    await kv(['SADD', 'learn:users', email]);
  }
  if (u && OWNERS.indexOf(email) !== -1) u.tier = 'owner';
  return u;
}

/* --- Tokens ------------------------------------------------------------------- */

function b64u(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function sign(payload) {
  var body = b64u(JSON.stringify(payload));
  var sig = b64u(crypto.createHmac('sha256', SECRET).update(body).digest());
  return body + '.' + sig;
}
function verify(token, kind) {
  if (typeof token !== 'string' || token.indexOf('.') < 1) return null;
  var parts = token.split('.');
  var want = b64u(crypto.createHmac('sha256', SECRET).update(parts[0]).digest());
  var a = Buffer.from(want), b = Buffer.from(parts[1] || '');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  var p;
  try { p = JSON.parse(Buffer.from(parts[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch (e) { return null; }
  if (p.k !== kind) return null;
  if (p.exp && Date.now() > p.exp) return null;
  return p;
}
function session(email) { return sign({ k: 's', e: email, iat: Date.now() }); }

async function whoami(token) {
  var p = verify(token, 's');
  if (!p) return null;
  return getUser(p.e);
}

/* --- Sign-in links ------------------------------------------------------------- */

async function sendLink(user) {
  var ok = await kv(['SET', 'learn:rl:' + user.email, '1', 'NX', 'EX', '60']);
  if (ok === null) return 'wait';
  var link = SITE + '/learn/app#/in/' + sign({ k: 'l', e: user.email, exp: Date.now() + LINK_MINUTES * 60000 });
  var form = new URLSearchParams();
  form.set('_subject', 'Course sign-in link for ' + user.email);
  form.set('_learnlink', link);
  // Also as a plain field: until the Apps Script is updated it only forwards
  // plain fields to hello@novapex.agency, so the owner still gets the link.
  form.set('link', link);
  form.set('email', user.email);
  form.set('name', user.name || '');
  form.set('note', 'Sign-in link for the Novapex marketing course. It works once and expires in ' + LINK_MINUTES + ' minutes.');
  try { await fetch(FORMS, { method: 'POST', body: form }); } catch (e) { return 'fail'; }
  return 'sent';
}

/* --- Helpers ----------------------------------------------------------------- */

function cleanEmail(v) {
  var e = String(v || '').trim().toLowerCase();
  return /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/.test(e) ? e : '';
}
function cleanName(v) { return String(v || '').replace(/[<>]/g, '').trim().slice(0, 60); }
function paid(u) { return !!u && (u.tier === 'paid' || u.tier === 'owner'); }
function me(u, progress) {
  return { email: u.email, name: u.name || '', tier: u.tier, paid: paid(u), owner: u.tier === 'owner', progress: progress || null };
}

function body(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  return new Promise(function (resolve) {
    var chunks = [];
    req.on('data', function (c) { chunks.push(c); });
    req.on('end', function () {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { resolve({}); }
    });
    req.on('error', function () { resolve({}); });
  });
}
function send(res, code, obj, cache) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cache || 'no-store');
  res.end(JSON.stringify(obj));
}

/* --- Actions ------------------------------------------------------------------- */

var ACTIONS = {
  outline: async function () { return [200, outline()]; },

  lesson: async function (b) {
    var hit = LESSONS[String(b.id || '')];
    if (!hit || !hit.lesson.steps || !hit.lesson.steps.length) return [404, { error: 'not-found' }];
    if (!hit.lesson.free) {
      var u = await whoami(b.token);
      if (!paid(u)) return [402, { error: 'locked' }];
    }
    var l = hit.lesson;
    return [200, { id: l.id, title: l.title, mins: l.mins, summary: l.summary, free: !!l.free, module: hit.module.id, video: l.video || null, read: l.read || null, steps: l.steps }];
  },

  enrol: async function (b) {
    var email = cleanEmail(b.email);
    if (!email) return [400, { error: 'email' }];
    var u = await getUser(email);
    if (u && paid(u)) {
      var s = await sendLink(u);
      return [200, { linkSent: s !== 'fail', wait: s === 'wait' }];
    }
    var isNew = !u;
    if (isNew) {
      u = { email: email, name: cleanName(b.name), tier: 'free', created: Date.now(), src: String(b.src || '').slice(0, 40) };
      await setJSON('learn:u:' + email, u);
      await kv(['SADD', 'learn:users', email]);
      // Let Novapex know someone joined. Fire and forget.
      var f = new URLSearchParams();
      f.set('_subject', 'New learner on the free course');
      f.set('email', email); f.set('name', u.name); f.set('source', u.src || 'course');
      fetch(FORMS, { method: 'POST', body: f }).catch(function () {});
    } else if (b.name && !u.name) {
      u.name = cleanName(b.name);
      await setJSON('learn:u:' + email, u);
    }
    var progress = await getJSON('learn:p:' + email);
    return [200, { token: session(email), me: me(u, progress), isNew: isNew }];
  },

  link: async function (b) {
    var email = cleanEmail(b.email);
    if (!email) return [400, { error: 'email' }];
    var u = await getUser(email);
    if (!u) return [200, { linkSent: false, noAccount: true }];
    var s = await sendLink(u);
    return [200, { linkSent: s !== 'fail', wait: s === 'wait' }];
  },

  redeem: async function (b) {
    var p = verify(b.link, 'l');
    if (!p) return [401, { error: 'expired' }];
    var used = await kv(['SET', 'learn:used:' + String(b.link).slice(-22), '1', 'NX', 'EX', String(LINK_MINUTES * 60 + 60)]);
    if (used === null) return [401, { error: 'used' }];
    var u = await getUser(p.e);
    if (!u) return [401, { error: 'expired' }];
    var progress = await getJSON('learn:p:' + u.email);
    return [200, { token: session(u.email), me: me(u, progress) }];
  },

  me: async function (b) {
    var u = await whoami(b.token);
    if (!u) return [401, { error: 'signed-out' }];
    return [200, { me: me(u, await getJSON('learn:p:' + u.email)) }];
  },

  save: async function (b) {
    var u = await whoami(b.token);
    if (!u) return [401, { error: 'signed-out' }];
    var p = b.progress;
    if (!p || typeof p !== 'object') return [400, { error: 'progress' }];
    var raw = JSON.stringify(p);
    if (raw.length > MAX_PROGRESS) return [413, { error: 'too-big' }];
    if (b.name !== undefined) { u.name = cleanName(b.name); await setJSON('learn:u:' + u.email, u); }
    await kv(['SET', 'learn:p:' + u.email, raw]);
    return [200, { ok: true }];
  },

  grant: async function (b) {
    var u = await whoami(b.token);
    if (!u || u.tier !== 'owner') return [403, { error: 'owner-only' }];
    var email = cleanEmail(b.email);
    if (!email) return [400, { error: 'email' }];
    var tier = b.tier === 'free' ? 'free' : 'paid';
    var t = (await getJSON('learn:u:' + email)) || { email: email, name: cleanName(b.name), created: Date.now() };
    if (OWNERS.indexOf(email) !== -1) return [400, { error: 'owner' }];
    t.tier = tier; t.grantedAt = Date.now();
    await setJSON('learn:u:' + email, t);
    await kv(['SADD', 'learn:users', email]);
    return [200, { ok: true, user: { email: email, tier: tier } }];
  },

  learners: async function (b) {
    var u = await whoami(b.token);
    if (!u || u.tier !== 'owner') return [403, { error: 'owner-only' }];
    var emails = (await kv(['SMEMBERS', 'learn:users'])) || [];
    emails = emails.slice(0, 500);
    var rows = [];
    if (emails.length) {
      var users = await kv(['MGET'].concat(emails.map(function (e) { return 'learn:u:' + e; })));
      var progs = await kv(['MGET'].concat(emails.map(function (e) { return 'learn:p:' + e; })));
      emails.forEach(function (e, i) {
        var uu = users[i] ? JSON.parse(users[i]) : {};
        var pp = progs[i] ? JSON.parse(progs[i]) : {};
        var days = pp.days || [];
        rows.push({ email: e, name: uu.name || '', tier: OWNERS.indexOf(e) !== -1 ? 'owner' : (uu.tier || 'free'), created: uu.created || 0, done: Object.keys(pp.done || {}).length, xp: pp.xp || 0, last: days[days.length - 1] || '', goal: (pp.prefs && pp.prefs.goal) || '', tracks: (pp.prefs && pp.prefs.tracks) || [] });
      });
    }
    rows.sort(function (a, b) { return b.created - a.created; });
    return [200, { learners: rows }];
  }
};

module.exports = async function (req, res) {
  try {
    var b = req.method === 'GET' ? (req.query || {}) : await body(req);
    var action = String(b.action || (req.query && req.query.action) || '');
    var fn = ACTIONS[action];
    if (!fn) return send(res, 400, { error: 'action' });
    if (req.method === 'GET' && action !== 'outline') return send(res, 405, { error: 'method' });
    var out = await fn(b);
    return send(res, out[0], out[1], action === 'outline' ? 'public, max-age=300' : null);
  } catch (e) {
    return send(res, e.message === 'no-store' ? 503 : 500, { error: e.message === 'no-store' ? 'store' : 'server' });
  }
};
