// BKM Sanal Koç - Öğrenci giriş hesapları: hesabı açar/günceller ve YETKİ BİLGİSİNİ (claims) yazar.
// Çağıran: giriş yapmış yönetici (BKM: r=admin | kurum: tr=admin). Öğrenci hesabına şu bilgiler işlenir:
//   sr:1 (öğrenci), st:<TC>, sb:<şube>, so:<kurum kimliği> (yalnızca kurumlarda)
// Eski BKM kuralları yalnızca r=admin/coach bildirimini tanır; öğrenci bilgisi (sr/st/so) onlara HİÇBİR erişim vermez.
// Hesap e-postası: BKM {TC}@ogr.bkmakademi.com (mevcut hesaplar korunur) | kurum {TC}.{kurum}@ogr.bkmakademi.com
// İlk şifre TC'nin son 6 hanesi (yalnızca yeni hesapta); var olan hesabın şifresine dokunulmaz.
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
if (!admin.apps.length) admin.initializeApp();
const REGION = 'europe-west1', DOM = 'ogr.bkmakademi.com', OWNER = 'sbhttnhrn@gmail.com', OREG = /^[a-z0-9]{2,24}$/;
const pfx = (org) => (org ? 't/' + org + '/' : '');
const emailOf = (tc, org) => (org ? tc + '.' + org : tc) + '@' + DOM;
function tcOk(t) {
  if (!/^[1-9][0-9]{10}$/.test(t)) return false;
  const d = t.split('').map(Number);
  const a = (d[0] + d[2] + d[4] + d[6] + d[8]) * 7 - (d[1] + d[3] + d[5] + d[7]);
  return ((a % 10) + 10) % 10 === d[9] && d.slice(0, 10).reduce((x, y) => x + y, 0) % 10 === d[10];
}
const pubKey = (k) => String(k).replace(/[^A-Za-z0-9_\-]/g, (c) => '_' + c.charCodeAt(0).toString(16));   // istemcideki pubKey ile aynı
const s = (x, n) => String(x == null ? '' : x).slice(0, n || 80);
exports._emailOf = emailOf; exports._tcOk = tcOk;

exports.ogrHesapSenkron = functions.region(REGION).runWith({ timeoutSeconds: 180 }).https.onRequest(async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, hata: 'yontem' });
  try {
    const m = /^Bearer (.+)$/.exec(req.get('Authorization') || '');
    if (!m) return res.status(401).json({ ok: false, hata: 'oturum' });
    let tok; try { tok = await admin.auth().verifyIdToken(m[1]); } catch (e) { return res.status(401).json({ ok: false, hata: 'oturum' }); }
    let org = '';
    if (tok.email === OWNER || tok.r === 'admin') org = '';
    else if (tok.tr === 'admin' && OREG.test(String(tok.o || ''))) org = tok.o;
    else return res.status(403).json({ ok: false, hata: 'yetki' });
    const list = Array.isArray((req.body || {}).ogr) ? req.body.ogr : [];
    if (!list.length || list.length > 60) return res.status(400).json({ ok: false, hata: 'adet' });
    const P = pfx(org), db = admin.database();
    const out = { ok: true, yeni: 0, guncel: 0, hata: [] };
    for (const r of list) {
      const tc = String((r && r.tc) || '').trim();
      if (!tcOk(tc)) { out.hata.push({ tc, neden: 'tc' }); continue; }
      const email = emailOf(tc, org), claims = { sr: 1, st: tc, sb: s(r.sube, 60) };
      if (r.ogrId) claims.oi = pubKey(s(r.ogrId, 60));   // kurs kaydındaki öğrenci kimliği (sınav yayınları bu anahtarla tutulur)
      if (org) claims.so = org;
      try {
        let rec = null;
        try { rec = await admin.auth().getUserByEmail(email); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
        if (!rec) { rec = await admin.auth().createUser({ email, password: tc.slice(-6), displayName: s(r.ad, 80), emailVerified: true }); out.yeni++; }
        else out.guncel++;
        await admin.auth().setCustomUserClaims(rec.uid, claims);
        await db.ref(P + 'uyeler/' + rec.uid).update({ rol: 'ogrenci', tc, ad: s(r.ad, 80), sube: s(r.sube, 60), seviye: s(r.seviye, 10), sinif: s(r.sinif, 20), sd: r.sd ? 1 : 0, t: Date.now() });
        await db.ref(P + 'uyeTc/' + tc).set(rec.uid);
      } catch (e) { out.hata.push({ tc, neden: String((e && e.code) || (e && e.message) || 'hata').slice(0, 60) }); }
    }
    return res.json(out);
  } catch (e) {
    console.error(e); return res.status(500).json({ ok: false, hata: 'sunucu' });
  }
});
