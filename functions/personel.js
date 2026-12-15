// BKM Sanal Koç - Personel (müdür/rehber/öğretmen) için Firebase giriş hesaplarını eşitler.
// Yalnızca ana admin ("admin") çağırabilir. Şifre kimseye gösterilmez/dönmez.
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
const crypto = require('crypto');
if (!admin.apps.length) admin.initializeApp();
const REGION = 'europe-west1';
const DOM = 'per.bkmakademi.com';

// org (kurum) verilirse e-posta kuruma özeldir: sha1(org|kullanici). BKM için (org yok) eski biçim değişmez.
function emailOf(username, org) {
  const u = String(username).trim().toLowerCase();
  return 'p' + crypto.createHash('sha1').update(org ? org + '|' + u : u).digest('hex').slice(0, 20) + '@' + DOM;
}
const OREG = /^[a-z0-9]{2,24}$/;
const tpk = (u) => encodeURIComponent(u || '').replace(/\./g, '%2E');
const pfx = (org) => (org ? 't/' + org + '/' : '');
exports._emailOf = emailOf;

exports.personelSenkron = functions.region(REGION).runWith({ timeoutSeconds: 120 }).https.onRequest(async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, hata: 'yontem' });
  try {
    const b = req.body || {};
    const su = String(b.staffUser || '').trim(), sp = String(b.staffPass || ''), dry = !!b.dry;
    const org = String(b.org || '');
    if (!su || !sp) return res.status(400).json({ ok: false, hata: 'eksik' });
    if (org && !OREG.test(org)) return res.status(400).json({ ok: false, hata: 'kurum' });
    const P = pfx(org);
    const db = admin.database();
    const uv = (await db.ref(P + 'usersData').once('value')).val();
    const list = (Array.isArray(uv) ? uv : Object.values(uv || {})).filter(Boolean);
    const pwOf = async (u) => {
      const ov = (await db.ref(P + 'passwordOverrides/' + tpk(u.username)).once('value')).val();
      return ov && ov.password ? String(ov.password) : String(u.password || '');
    };
    // yalnızca ana admin
    const me = list.find((x) => x.role === 'admin' && String(x.username).trim().toLowerCase() === 'admin' && String(x.username).trim().toLowerCase() === su.toLowerCase());
    if (!me) return res.status(403).json({ ok: false, hata: 'yetki' });
    const real = await pwOf(me);
    if (!real || real !== sp) return res.status(403).json({ ok: false, hata: 'yetki' });

    const staff = list.filter((x) => x.role && x.role !== 'student' && x.username);
    const sonuc = { ok: true, dry, toplam: staff.length, olusan: 0, guncellenen: 0, atlanan: [] };
    for (const u of staff) {
      const pw = await pwOf(u);
      if (pw.length < 6) { sonuc.atlanan.push(u.username + ' (şifre 6 karakterden kısa)'); continue; }
      const email = emailOf(u.username, org);
      const rl = u.role === 'admin' ? 'admin' : 'coach';
      const claims = org ? { tr: rl, o: org, b: u.branch || '', g: u.authGroup || '' } : { r: rl, b: u.branch || '', g: u.authGroup || '' };
      let rec = null;
      try { rec = await admin.auth().getUserByEmail(email); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
      if (dry) { if (rec) sonuc.guncellenen++; else sonuc.olusan++; continue; }
      if (!rec) { rec = await admin.auth().createUser({ email, password: pw, displayName: String(u.username), emailVerified: true }); sonuc.olusan++; }
      else { await admin.auth().updateUser(rec.uid, { password: pw, displayName: String(u.username) }); sonuc.guncellenen++; }
      await admin.auth().setCustomUserClaims(rec.uid, claims);
    }
    return res.json(sonuc);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, hata: 'sunucu' });
  }
});

// ---- Uygulamadan otomatik eşitleme (Firebase oturum belirteci ile yetkilendirilir; şifre gönderilmez/doğrulanmaz) ----
const OWNER = 'sbhttnhrn@gmail.com';
exports.personelSifreSenkron = functions.region(REGION).runWith({ timeoutSeconds: 120 }).https.onRequest(async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, hata: 'yontem' });
  try {
    const m = /^Bearer (.+)$/.exec(String(req.get('Authorization') || ''));
    if (!m) return res.status(401).json({ ok: false, hata: 'oturum' });
    let tok;
    try { tok = await admin.auth().verifyIdToken(m[1]); } catch (e) { return res.status(401).json({ ok: false, hata: 'oturum' }); }
    const org = tok.o ? String(tok.o) : '';
    if (org && !OREG.test(org)) return res.status(403).json({ ok: false, hata: 'kurum' });
    const P = pfx(org);
    const owner = !org && String(tok.email || '').toLowerCase() === OWNER;
    const rl = org ? tok.tr : tok.r;
    const isAdm = owner || rl === 'admin';
    if (!isAdm && rl !== 'coach') return res.status(403).json({ ok: false, hata: 'yetki' });
    const b = req.body || {};
    const db = admin.database();
    const uv = (await db.ref(P + 'usersData').once('value')).val();
    const list = (Array.isArray(uv) ? uv : Object.values(uv || {})).filter(Boolean);
    const staff = list.filter((x) => x.role && x.role !== 'student' && x.username);
    const pwOf = async (u) => {
      const ov = (await db.ref(P + 'passwordOverrides/' + tpk(u.username)).once('value')).val();
      return ov && ov.password ? String(ov.password) : String(u.password || '');
    };
    const yap = async (u, pw) => {
      if (!pw || pw.length < 6 || pw.length > 200) return 'kisa';
      const email = emailOf(u.username, org);
      const rl2 = u.role === 'admin' ? 'admin' : 'coach';
      const claims = org ? { tr: rl2, o: org, b: u.branch || '', g: u.authGroup || '' } : { r: rl2, b: u.branch || '', g: u.authGroup || '' };
      let rec = null;
      try { rec = await admin.auth().getUserByEmail(email); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
      if (!rec) rec = await admin.auth().createUser({ email, password: pw, displayName: String(u.username), emailVerified: true });
      else await admin.auth().updateUser(rec.uid, { password: pw, displayName: String(u.username) });
      await admin.auth().setCustomUserClaims(rec.uid, claims);
      return 'ok';
    };
    if (b.hepsi) {
      if (!isAdm) return res.status(403).json({ ok: false, hata: 'yetki' });
      let n = 0, atlanan = 0;
      for (const u of staff) { const r = await yap(u, await pwOf(u)); if (r === 'ok') n++; else atlanan++; }
      return res.json({ ok: true, esitlenen: n, atlanan });
    }
    const hedef = String(b.hedef || '').trim();
    const u = staff.find((x) => String(x.username).trim().toLowerCase() === hedef.toLowerCase());
    if (!u) return res.status(404).json({ ok: false, hata: 'hesap-yok' });
    const self = String(tok.email || '').toLowerCase() === emailOf(u.username, org);
    if (!owner) {
      if (!self) {
        if (!isAdm) return res.status(403).json({ ok: false, hata: 'yetki' });
        if (tok.b && tok.b !== 'Tümü' && tok.b !== u.branch) return res.status(403).json({ ok: false, hata: 'sube' });
      }
    }
    const pw = typeof b.sifre === 'string' && b.sifre ? b.sifre : await pwOf(u);
    const r = await yap(u, pw);
    if (r !== 'ok') return res.status(400).json({ ok: false, hata: 'kisa' });
    if (typeof b.sifre === 'string' && b.sifre) { try { await db.ref(P + 'passwordOverrides/' + tpk(u.username)).set({ password: pw, ts: Date.now() }); } catch (e) { console.error('kasa yazilamadi', e); } }
    return res.json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, hata: 'sunucu' });
  }
});
