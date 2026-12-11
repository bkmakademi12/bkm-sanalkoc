// BKM Sanal Koç - PLATFORM: yeni kurum (org) ekleme / yönetme. Yalnızca BKM ana admini ("admin", şifresiyle) çağırabilir.
// Veri modeli: orgDir/<id> (herkese açık marka kaydı), orgCodes/<KOD> = <id> (giriş ekranı için), t/<id>/... (kurumun kendi verisi).
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
const crypto = require('crypto');
if (!admin.apps.length) admin.initializeApp();
const REGION = 'europe-west1';
const DOM = 'per.bkmakademi.com';
const RESERVED = ['t', 'yil', 'bkm', 'platform', 'kurumlar', 'orgdir', 'orgcodes', 'admin', 'test0'];

const emailOf = (username, org) => 'p' + crypto.createHash('sha1').update(org + '|' + String(username).trim().toLowerCase()).digest('hex').slice(0, 20) + '@' + DOM;
const norm = (s) => String(s || '').replace(/İ/g, 'I').replace(/ı/g, 'i').replace(/[çÇ]/g, 'C').replace(/[ğĞ]/g, 'G').replace(/[öÖ]/g, 'O').replace(/[şŞ]/g, 'S').replace(/[üÜ]/g, 'U').toUpperCase().replace(/[^A-Z0-9]/g, '');
const slug = (s) => String(s || '').toLowerCase().replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/[^a-z0-9]+/g, '').slice(0, 20);
const OREG = /^[a-z0-9]{2,24}$/;
const up = (s) => String(s || '').trim().toLocaleUpperCase('tr');

async function authAdmin(db, b) {
  const su = String(b.staffUser || '').trim(), sp = String(b.staffPass || '');
  if (!su || !sp || su.toLowerCase() !== 'admin') return false;
  const uv = (await db.ref('usersData').once('value')).val();
  const list = (Array.isArray(uv) ? uv : Object.values(uv || {})).filter(Boolean);
  const me = list.find((x) => x.role === 'admin' && String(x.username).trim().toLowerCase() === 'admin');
  if (!me) return false;
  const ov = (await db.ref('passwordOverrides/' + encodeURIComponent(me.username)).once('value')).val();
  const real = ov && ov.password ? String(ov.password) : String(me.password || '');
  return !!real && real === sp;
}
function okLogo(l) { if (!l) return ''; l = String(l); if (/^https:\/\/\S+$/.test(l) && l.length < 500) return l; if (/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(l) && l.length < 220000) return l; return null; }
function okRenk(r) { return /^#[0-9a-fA-F]{6}$/.test(String(r || '')) ? String(r) : '#0201E3'; }
function mkSube(ad, kod, org, idx, kisa) {
  const a = up(ad).replace(/\s*ŞUBESİ$/, '') || 'MERKEZ';
  const branch = a + ' ŞUBESİ';
  return { id: slug(a) || ('s' + idx), ad: up(kisa || org) + ' ' + branch, branch, kod: norm(kod) || norm(org + a) };
}
async function hesapYap(org, username, pw, role, branch) {
  const email = emailOf(username, org);
  const claims = { tr: role, o: org, b: branch || '', g: '' };
  let rec = null;
  try { rec = await admin.auth().getUserByEmail(email); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
  if (!rec) rec = await admin.auth().createUser({ email, password: pw, displayName: org + ':' + username, emailVerified: true });
  else await admin.auth().updateUser(rec.uid, { password: pw });
  await admin.auth().setCustomUserClaims(rec.uid, claims);
}

exports.platform = functions.region(REGION).runWith({ timeoutSeconds: 120, memory: '256MB' }).https.onRequest(async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, hata: 'yontem' });
  try {
    const b = req.body || {}, db = admin.database();
    if (!(await authAdmin(db, b))) return res.status(403).json({ ok: false, hata: 'yetki' });
    const islem = String(b.islem || '');

    if (islem === 'liste') {
      const v = (await db.ref('orgDir').once('value')).val() || {};
      return res.json({ ok: true, kurumlar: Object.keys(v).map((id) => ({ id, ad: v[id].ad, kisa: v[id].kisa, renk: v[id].renk, logo: !!v[id].logo, subeler: (v[id].subeler || []).map((s) => ({ ad: s.ad, branch: s.branch, kod: s.kod })), olusturma: v[id].olusturma || 0 })) });
    }

    const id = String(b.id || '').trim().toLowerCase();
    if (!OREG.test(id) || RESERVED.indexOf(id) > -1) return res.status(400).json({ ok: false, hata: 'kimlik' });

    if (islem === 'ekle') {
      const ad = up(b.ad), kisa = up(b.kisa || b.ad);
      if (ad.length < 3 || ad.length > 80) return res.status(400).json({ ok: false, hata: 'ad' });
      const logo = okLogo(b.logo); if (logo === null) return res.status(400).json({ ok: false, hata: 'logo' });
      const sifre = String(b.yoneticiSifre || ''); if (sifre.length < 6 || sifre.length > 100) return res.status(400).json({ ok: false, hata: 'sifre' });
      const yAd = String(b.yoneticiAd || 'Kurum Yöneticisi').trim().slice(0, 60);
      const girdi = Array.isArray(b.subeler) && b.subeler.length ? b.subeler.slice(0, 20) : [{ ad: 'MERKEZ' }];
      const subeler = girdi.map((x, i) => mkSube(x.ad, x.kod, id, i + 1, kisa));
      const ids = {}; for (const s of subeler) { if (ids[s.id]) return res.status(400).json({ ok: false, hata: 'sube-tekrar' }); ids[s.id] = 1; }
      if ((await db.ref('orgDir/' + id).once('value')).exists()) return res.status(409).json({ ok: false, hata: 'var' });
      for (const s of subeler) {
        if (!s.kod || s.kod.length < 4) return res.status(400).json({ ok: false, hata: 'kod' });
        if ((await db.ref('orgCodes/' + s.kod).once('value')).exists()) return res.status(409).json({ ok: false, hata: 'kod-var', kod: s.kod });
      }
      const up2 = {};
      up2['orgDir/' + id] = { ad, kisa, renk: okRenk(b.renk), logo: logo || '', subeler, olusturma: Date.now() };
      subeler.forEach((s) => { up2['orgCodes/' + s.kod] = id; up2['t/' + id + '/kurumlar/' + s.id] = { ad: s.ad, branch: s.branch, kod: s.kod, durum: 'aktif' }; });
      up2['t/' + id + '/usersData'] = [{ username: 'admin', password: sifre, role: 'admin', name: yAd, branch: 'Tümü', assignedClass: 'Tümü', subject: 'Yönetici' }];
      await db.ref().update(up2);
      await hesapYap(id, 'admin', sifre, 'admin', 'Tümü');
      return res.json({ ok: true, id, kodlar: subeler.map((s) => ({ ad: s.ad, kod: s.kod })), kullanici: 'admin' });
    }

    const cur = (await db.ref('orgDir/' + id).once('value')).val();
    if (!cur) return res.status(404).json({ ok: false, hata: 'yok' });

    if (islem === 'guncelle') {
      const u = {};
      if (b.ad) { const a = up(b.ad); if (a.length < 3 || a.length > 80) return res.status(400).json({ ok: false, hata: 'ad' }); u.ad = a; }
      if (b.kisa) u.kisa = up(b.kisa);
      if (b.renk) u.renk = okRenk(b.renk);
      if (b.logo !== undefined) { const l = okLogo(b.logo); if (l === null) return res.status(400).json({ ok: false, hata: 'logo' }); u.logo = l; }
      if (!Object.keys(u).length) return res.status(400).json({ ok: false, hata: 'bos' });
      await db.ref('orgDir/' + id).update(u);
      return res.json({ ok: true });
    }

    if (islem === 'subeEkle') {
      const s = mkSube(b.sube, b.kod, id, (cur.subeler || []).length + 1, cur.kisa);
      if ((cur.subeler || []).some((x) => x.id === s.id)) return res.status(409).json({ ok: false, hata: 'sube-var' });
      if (!s.kod || s.kod.length < 4) return res.status(400).json({ ok: false, hata: 'kod' });
      if ((await db.ref('orgCodes/' + s.kod).once('value')).exists()) return res.status(409).json({ ok: false, hata: 'kod-var', kod: s.kod });
      const subeler = (cur.subeler || []).concat([s]);
      await db.ref().update({ ['orgDir/' + id + '/subeler']: subeler, ['orgCodes/' + s.kod]: id, ['t/' + id + '/kurumlar/' + s.id]: { ad: s.ad, branch: s.branch, kod: s.kod, durum: 'aktif' } });
      return res.json({ ok: true, kod: s.kod, ad: s.ad });
    }

    if (islem === 'yoneticiSifre') {
      const sifre = String(b.yoneticiSifre || ''); if (sifre.length < 6 || sifre.length > 100) return res.status(400).json({ ok: false, hata: 'sifre' });
      const uv = (await db.ref('t/' + id + '/usersData').once('value')).val();
      const list = Array.isArray(uv) ? uv : Object.values(uv || {});
      const idx = list.findIndex((x) => x && String(x.username).toLowerCase() === 'admin');
      if (idx < 0) return res.status(404).json({ ok: false, hata: 'yonetici-yok' });
      await db.ref('t/' + id + '/usersData/' + (Array.isArray(uv) ? idx : Object.keys(uv)[idx]) + '/password').set(sifre);
      await db.ref('t/' + id + '/passwordOverrides/admin').remove();
      await hesapYap(id, 'admin', sifre, 'admin', 'Tümü');
      return res.json({ ok: true });
    }
    return res.status(400).json({ ok: false, hata: 'islem' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, hata: 'sunucu' });
  }
});
exports._norm = norm;
