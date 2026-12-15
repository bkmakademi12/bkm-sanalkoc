// BKM Sanal Koç - Şifre kasası: kullanıcı listesinde (herkesin okuyabildiği yer) düz şifre bırakmaz.
// usersData içindeki 'password' alanlarını passwordOverrides'a (yalnızca yönetici okur) taşır ve listeden siler.
// Bir kayıt zaten kasada varsa kasadaki değer geçerlidir (üzerine yazılmaz).
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
if (!admin.apps.length) admin.initializeApp();
const REGION = 'europe-west1';
const OWNER = 'sbhttnhrn@gmail.com';
const OREG = /^[a-z0-9]{2,24}$/;
const tpk = (u) => encodeURIComponent(u || '').replace(/\./g, '%2E');

async function temizle(db, P) {
  const v = (await db.ref(P + 'usersData').once('value')).val();
  if (!v || typeof v !== 'object') return { tasinan: 0, temizlenen: 0 };
  const ov = (await db.ref(P + 'passwordOverrides').once('value')).val() || {};
  const entries = Array.isArray(v) ? v.map((x, i) => [String(i), x]) : Object.entries(v);
  const up = {}; const ts = Date.now(); let tas = 0, tem = 0;
  for (const [k, u] of entries) {
    if (!u || typeof u !== 'object') continue;
    if (u.password === undefined || u.password === null || String(u.password) === '') continue;
    const pk = tpk(u.username);
    if (u.username && !(ov[pk] && ov[pk].password)) { up[P + 'passwordOverrides/' + pk] = { password: String(u.password), ts }; tas++; }
    up[P + 'usersData/' + k + '/password'] = null; tem++;
  }
  if (Object.keys(up).length) await db.ref().update(up);
  return { tasinan: tas, temizlenen: tem };
}
exports._temizle = temizle;

exports.sifreKasaBKM = functions.region(REGION).database.ref('/usersData').onWrite(async (change) => {
  if (!change.after.exists()) return null;
  await temizle(admin.database(), '');
  return null;
});
exports.sifreKasaKurum = functions.region(REGION).database.ref('/t/{org}/usersData').onWrite(async (change, ctx) => {
  const org = String(ctx.params.org || '');
  if (!OREG.test(org) || !change.after.exists()) return null;
  await temizle(admin.database(), 't/' + org + '/');
  return null;
});

// Mevcut verileri bir kez taşımak için (düğmeyle): ana admin/sahip -> BKM (+ sahip ise tüm kurumlar), kurum yöneticisi -> kendi kurumu
exports.sifreKasaTasi = functions.region(REGION).runWith({ timeoutSeconds: 180 }).https.onRequest(async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, hata: 'yontem' });
  try {
    const m = /^Bearer (.+)$/.exec(String(req.get('Authorization') || ''));
    if (!m) return res.status(401).json({ ok: false, hata: 'oturum' });
    let tok; try { tok = await admin.auth().verifyIdToken(m[1]); } catch (e) { return res.status(401).json({ ok: false, hata: 'oturum' }); }
    const owner = String(tok.email || '').toLowerCase() === OWNER;
    const db = admin.database(); const out = { tasinan: 0, temizlenen: 0 };
    const add = (r) => { out.tasinan += r.tasinan; out.temizlenen += r.temizlenen; };
    if (owner || tok.r === 'admin') {
      add(await temizle(db, ''));
      if (owner) { const od = (await db.ref('orgDir').once('value')).val() || {}; for (const id of Object.keys(od)) if (OREG.test(id)) add(await temizle(db, 't/' + id + '/')); }
    } else if (tok.tr === 'admin' && tok.o && OREG.test(String(tok.o))) {
      add(await temizle(db, 't/' + tok.o + '/'));
    } else return res.status(403).json({ ok: false, hata: 'yetki' });
    return res.json(Object.assign({ ok: true }, out));
  } catch (e) { console.error(e); return res.status(500).json({ ok: false, hata: 'sunucu' }); }
});
