// BKM Sanal Koç - Personel (müdür/rehber/öğretmen) için Firebase giriş hesaplarını eşitler.
// Yalnızca ana admin ("admin") çağırabilir. Şifre kimseye gösterilmez/dönmez.
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
const crypto = require('crypto');
if (!admin.apps.length) admin.initializeApp();
const REGION = 'europe-west1';
const DOM = 'per.bkmakademi.com';

function emailOf(username) {
  return 'p' + crypto.createHash('sha1').update(String(username).trim().toLowerCase()).digest('hex').slice(0, 20) + '@' + DOM;
}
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
    if (!su || !sp) return res.status(400).json({ ok: false, hata: 'eksik' });
    const db = admin.database();
    const uv = (await db.ref('usersData').once('value')).val();
    const list = (Array.isArray(uv) ? uv : Object.values(uv || {})).filter(Boolean);
    const pwOf = async (u) => {
      const ov = (await db.ref('passwordOverrides/' + encodeURIComponent(u.username)).once('value')).val();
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
      const email = emailOf(u.username);
      const claims = { r: u.role === 'admin' ? 'admin' : 'coach', b: u.branch || '', g: u.authGroup || '' };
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
