// BKM Sanal Koç - Yeni öğrenci kaydında giriş hesabını SUNUCUDA otomatik açar (kimsenin giriş yapmış olması gerekmez).
// Tetik: kursKayit/kyt (kayıt) veya kursKayit/ogr (öğrenci kartı) yazıldığında. BKM kökte, kurumlar t/<kurum>/ altında.
// Yaptığı iş "ogrHesapSenkron" ile aynıdır: e-posta {TC}@ogr.bkmakademi.com (kurum: {TC}.{kurum}@…), ilk şifre TC'nin son 6 hanesi,
// yetki bilgisi sr:1, st:<TC>, sb:<şube>, oi:<öğrenci kimliği>, (kurumda) so:<kurum>. Hesabı olan öğrenciye DOKUNMAZ.
// TC geçersizse ya da aktif kayıt yoksa hiçbir şey yapmaz; "TC eksik" takibi panelde sürer.
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
if (!admin.apps.length) admin.initializeApp();
const og = require('./ogrenci');
const REGION = 'europe-west1', OREG = /^[a-z0-9]{2,24}$/;
const pfx = (org) => (org ? 't/' + org + '/' : '');
const pubKey = (k) => String(k).replace(/[^A-Za-z0-9_\-]/g, (c) => '_' + c.charCodeAt(0).toString(16));
const s = (x, n) => String(x == null ? '' : x).slice(0, n || 80);
const up = (x) => String(x == null ? '' : x).toLocaleUpperCase('tr').trim();

// kyt: öğrencinin aktif kayıt kaydı (yoksa kursKayit/kyt içinden bulunur)
async function hesapAc(org, ogrId, kyt, deps) {
  const db = (deps && deps.db) || admin.database(), auth = (deps && deps.auth) || admin.auth(), P = pfx(org);
  if (!ogrId) return 'ogrId yok';
  const o = (await db.ref(P + 'kursKayit/ogr/' + ogrId).once('value')).val();
  if (!o) return 'ogr yok';
  const tc = String(o.tc || '').trim();
  if (!og._tcOk(tc)) return 'tc';
  let k = kyt && kyt.durum !== 'pasif' ? kyt : null;
  if (!k) {
    const all = (await db.ref(P + 'kursKayit/kyt').once('value')).val() || {};
    Object.keys(all).forEach((id) => { const x = all[id]; if (x && x.ogrId === ogrId && x.durum !== 'pasif' && (!k || (x.created || 0) > (k.created || 0))) k = x; });
  }
  if (!k) return 'aktif kayit yok';
  if ((await db.ref(P + 'uyeTc/' + tc).once('value')).exists()) return 'var';
  const email = og._emailOf(tc, org), claims = { sr: 1, st: tc, sb: s(k.sube, 60), oi: pubKey(s(ogrId, 60)) };
  if (org) claims.so = org;
  let rec = null;
  try { rec = await auth.getUserByEmail(email); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
  if (!rec) {
    try { rec = await auth.createUser({ email, password: tc.slice(-6), displayName: s(up((o.ad || '') + ' ' + (o.soyad || '')), 80), emailVerified: true }); }
    catch (e) { if (e.code === 'auth/email-already-exists') rec = await auth.getUserByEmail(email); else throw e; }
  }
  await auth.setCustomUserClaims(rec.uid, claims);
  await db.ref(P + 'uyeler/' + rec.uid).update({ rol: 'ogrenci', tc, ad: s(up((o.ad || '') + ' ' + (o.soyad || '')), 80), sube: s(k.sube, 60), seviye: s(String(k.seviye || ''), 10), sinif: s(up(k.sinif), 20), sd: o.sifreDegis ? 1 : 0, t: Date.now() });
  await db.ref(P + 'uyeTc/' + tc).set(rec.uid);
  return 'acildi';
}
exports._hesapAc = hesapAc;

const wrap = (fn) => async (...a) => { try { const r = await fn(...a); if (r === 'acildi') console.log('otohesap: hesap açıldı'); } catch (e) { console.error('otohesap hata', e && e.code, e && e.message); } return null; };
const R = functions.region(REGION).database;
exports.otoHesapKytBKM = R.ref('/kursKayit/kyt/{id}').onWrite(wrap(async (ch) => { const a = ch.after.val(); if (!a || a.durum === 'pasif') return; await hesapAc('', a.ogrId, a); }));
exports.otoHesapOgrBKM = R.ref('/kursKayit/ogr/{id}').onWrite(wrap(async (ch, ctx) => { if (!ch.after.exists()) return; await hesapAc('', ctx.params.id, null); }));
exports.otoHesapKytKurum = R.ref('/t/{org}/kursKayit/kyt/{id}').onWrite(wrap(async (ch, ctx) => { const org = ctx.params.org; if (!OREG.test(org)) return; const a = ch.after.val(); if (!a || a.durum === 'pasif') return; await hesapAc(org, a.ogrId, a); }));
exports.otoHesapOgrKurum = R.ref('/t/{org}/kursKayit/ogr/{id}').onWrite(wrap(async (ch, ctx) => { const org = ctx.params.org; if (!OREG.test(org)) return; if (!ch.after.exists()) return; await hesapAc(org, ctx.params.id, null); }));
