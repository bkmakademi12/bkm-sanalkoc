// BKM Sanal Koç - Öğrenci şifre sıfırlama (yalnızca müdür / yönetici istekleri)
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
if (!admin.apps.length) admin.initializeApp();
const REGION = 'europe-west1';

exports.ogrSifreSifirla = functions.region(REGION).https.onRequest(async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, hata: 'yontem' });
  try {
    const b = req.body || {};
    const tc = String(b.tc || '').replace(/\D/g, '');
    const su = String(b.staffUser || '').trim(), sp = String(b.staffPass || '');
    if (tc.length !== 11 || !su || !sp) return res.status(400).json({ ok: false, hata: 'eksik' });
    const db = admin.database();

    // 1) yetkili: usersData içinde role=admin olan kullanıcı, şifresi doğru
    const uSnap = await db.ref('usersData').once('value');
    const uv = uSnap.val(); const list = Array.isArray(uv) ? uv : Object.values(uv || {});
    const staff = list.find((x) => x && x.role === 'admin' && String(x.username).trim().toLowerCase() === su.toLowerCase());
    if (!staff) return res.status(403).json({ ok: false, hata: 'yetki' });
    const ov = (await db.ref('passwordOverrides/' + encodeURIComponent(staff.username)).once('value')).val();
    const real = ov && ov.password ? String(ov.password) : String(staff.password || '');
    if (!real || real !== sp) return res.status(403).json({ ok: false, hata: 'yetki' });

    // 2) öğrenci hesabı
    const uid = (await db.ref('uyeTc/' + tc).once('value')).val();
    if (!uid) return res.status(404).json({ ok: false, hata: 'hesap-yok' });
    const rec = (await db.ref('uyeler/' + uid).once('value')).val() || {};
    if (staff.branch && staff.branch !== 'Tümü' && rec.sube && rec.sube !== staff.branch) return res.status(403).json({ ok: false, hata: 'sube' });

    // 3) sıfırla: son 6 hane + ilk girişte şifre değiştirme
    await admin.auth().updateUser(uid, { password: tc.slice(-6) });
    await db.ref('uyeler/' + uid).update({ sd: 1, sifirlama: Date.now() });
    await db.ref('sifreLog').push({ t: Date.now(), by: staff.username, tc, ad: rec.ad || '' });
    return res.json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, hata: 'sunucu' });
  }
});
