// BKM Sanal Koç - Yeni öğrenci kaydında giriş hesabını SUNUCUDA otomatik açar (kimsenin giriş yapmış olması gerekmez).
// Tetik: kursKayit/kyt (kayıt) veya kursKayit/ogr (öğrenci kartı) yazıldığında. BKM kökte, kurumlar t/<kurum>/ altında.
// Yaptığı iş "ogrHesapSenkron" ile aynıdır: e-posta {TC}@ogr.bkmakademi.com (kurum: {TC}.{kurum}@…), ilk şifre TC'nin son 6 hanesi,
// yetki bilgisi sr:1, st:<TC>, sb:<şube>, oi:<öğrenci kimliği>, (kurumda) so:<kurum>. Hesabı olan öğrenciye DOKUNMAZ.
// TC geçersizse ya da aktif kayıt yoksa hiçbir şey yapmaz; "TC eksik" takibi panelde sürer.
// Hesabı olan öğrencinin şubesi/sınıfı/öğrenci kimliği değişirse yetki bilgisi (claims) ve üye kaydı kendiliğinden yenilenir (şifreye dokunulmaz).
// PERSONEL: usersData'ya yeni personel eklenince / rol-şube-grup değişince giriş hesabı ve yetki bilgisi, şifre kasası (passwordOverrides)
// yazılınca da hesabın şifresi sunucuda eşitlenir (uygulamadaki "Personel Giriş Hesaplarını Eşitle" düğmesine gerek kalmaz).
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
if (!admin.apps.length) admin.initializeApp();
const og = require('./ogrenci');
const pe = require('./personel');
const tpk = (u) => encodeURIComponent(u || '').replace(/\./g, '%2E');
const REGION = 'europe-west1', OREG = /^[a-z0-9]{2,24}$/;
const pfx = (org) => (org ? 't/' + org + '/' : '');
const pubKey = (k) => String(k).replace(/[^A-Za-z0-9_\-]/g, (c) => '_' + c.charCodeAt(0).toString(16));
const s = (x, n) => String(x == null ? '' : x).slice(0, n || 80);
const up = (x) => String(x == null ? '' : x).toLocaleUpperCase('tr').trim();

// kyt: tetikleyen kayıt (yalnızca yedek olarak kullanılır); aktif kayıt her zaman kursKayit/kyt içinden (en yenisi) bulunur
async function hesapAc(org, ogrId, kyt, deps) {
  const db = (deps && deps.db) || admin.database(), auth = (deps && deps.auth) || admin.auth(), P = pfx(org);
  if (!ogrId) return 'ogrId yok';
  const o = (await db.ref(P + 'kursKayit/ogr/' + ogrId).once('value')).val();
  if (!o) return 'ogr yok';
  const tc = String(o.tc || '').trim();
  if (!og._tcOk(tc)) return 'tc';
  let k = null;
  const all = (await db.ref(P + 'kursKayit/kyt').once('value')).val() || {};
  Object.keys(all).forEach((id) => { const x = all[id]; if (x && x.ogrId === ogrId && x.durum !== 'pasif' && (!k || (x.created || 0) > (k.created || 0))) k = x; });
  if (!k && kyt && kyt.durum !== 'pasif') k = kyt;
  if (!k) return 'aktif kayit yok';
  const ad = s(up((o.ad || '') + ' ' + (o.soyad || '')), 80);
  const claims = { sr: 1, st: tc, sb: s(k.sube, 60), oi: pubKey(s(ogrId, 60)) };
  if (org) claims.so = org;
  const kayit = { sube: s(k.sube, 60), seviye: s(String(k.seviye || ''), 10), sinif: s(up(k.sinif), 20) };
  const uid0 = (await db.ref(P + 'uyeTc/' + tc).once('value')).val();
  if (uid0) {
    let rec0 = null;
    try { rec0 = await auth.getUser(uid0); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
    if (rec0) {
      const cur = rec0.customClaims || {};
      if (cur.oi && cur.oi !== claims.oi) return 'baska kart';          // aynı TC başka öğrenci kartında: sürekli değişmesin
      const ayni = cur.sr === 1 && cur.st === claims.st && (cur.sb || '') === claims.sb && cur.oi === claims.oi && (cur.so || '') === (claims.so || '');
      if (!ayni) await auth.setCustomUserClaims(uid0, claims);
      const uy = (await db.ref(P + 'uyeler/' + uid0).once('value')).val() || {};
      if (uy.sube !== kayit.sube || uy.seviye !== kayit.seviye || uy.sinif !== kayit.sinif || uy.ad !== ad) await db.ref(P + 'uyeler/' + uid0).update({ ad, sube: kayit.sube, seviye: kayit.seviye, sinif: kayit.sinif });
      return ayni ? 'var' : 'guncellendi';
    }
  }
  const email = og._emailOf(tc, org);
  let rec = null;
  try { rec = await auth.getUserByEmail(email); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
  if (!rec) {
    try { rec = await auth.createUser({ email, password: tc.slice(-6), displayName: ad, emailVerified: true }); }
    catch (e) { if (e.code === 'auth/email-already-exists') rec = await auth.getUserByEmail(email); else throw e; }
  }
  await auth.setCustomUserClaims(rec.uid, claims);
  await db.ref(P + 'uyeler/' + rec.uid).update({ rol: 'ogrenci', tc, ad, sube: kayit.sube, seviye: kayit.seviye, sinif: kayit.sinif, sd: o.sifreDegis ? 1 : 0, t: Date.now() });
  await db.ref(P + 'uyeTc/' + tc).set(rec.uid);
  return 'acildi';
}

// ---- PERSONEL ----
// setPw=true: hesabın şifresi verilen şifreye eşitlenir (kasa yazıldığında). false: yalnızca yetki bilgisi yenilenir; hesap yoksa ve şifre varsa oluşturulur.
async function personelHesap(org, u, pw, setPw, deps) {
  const auth = (deps && deps.auth) || admin.auth();
  if (!u || !u.username || !u.role || u.role === 'student') return 'atla';
  const email = pe._emailOf(u.username, org), rl = u.role === 'admin' ? 'admin' : 'coach';
  const claims = org ? { tr: rl, o: org, b: u.branch || '', g: u.authGroup || '' } : { r: rl, b: u.branch || '', g: u.authGroup || '' };
  const okPw = typeof pw === 'string' && pw.length >= 6 && pw.length <= 200;
  let rec = null;
  try { rec = await auth.getUserByEmail(email); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; }
  let ne = 'var';
  if (!rec) {
    if (!okPw) return 'sifre yok';
    try { rec = await auth.createUser({ email, password: pw, displayName: String(u.username), emailVerified: true }); ne = 'acildi'; }
    catch (e) { if (e.code === 'auth/email-already-exists') rec = await auth.getUserByEmail(email); else throw e; }
  } else if (setPw && okPw) { await auth.updateUser(rec.uid, { password: pw, displayName: String(u.username) }); ne = 'sifre'; }
  const cur = rec.customClaims || {};
  const ayni = Object.keys(claims).every((x) => (cur[x] || '') === claims[x]) && Object.keys(cur).every((x) => claims[x] !== undefined);
  if (!ayni) { await auth.setCustomUserClaims(rec.uid, claims); if (ne === 'var') ne = 'yetki'; }
  return ne;
}
exports._personelHesap = personelHesap;
const lst = (v) => (Array.isArray(v) ? v : Object.values(v || {})).filter(Boolean);
const key = (u) => String(u.username || '').trim().toLowerCase();
// usersData değişimi: yeni/değişen personel için (yalnızca değişenler)
async function personelFark(org, before, after, deps) {
  const db = (deps && deps.db) || admin.database(), P = pfx(org);
  const eski = {}; lst(before).forEach((u) => { if (u.role && u.role !== 'student' && u.username) eski[key(u)] = u; });
  const out = [];
  for (const u of lst(after)) {
    if (!u.role || u.role === 'student' || !u.username) continue;
    const e = eski[key(u)];
    if (e && e.role === u.role && (e.branch || '') === (u.branch || '') && (e.authGroup || '') === (u.authGroup || '') && (e.username === u.username)) continue;
    let pw = String(u.password || '');
    if (!pw) { const ov = (await db.ref(P + 'passwordOverrides/' + tpk(u.username)).once('value')).val(); pw = ov && ov.password ? String(ov.password) : ''; }
    out.push([u.username, await personelHesap(org, u, pw, false, deps)]);
  }
  return out;
}
exports._personelFark = personelFark;
// şifre kasası yazıldı: hesabın şifresini eşitle
async function kasaYazildi(org, k, val, deps) {
  const db = (deps && deps.db) || admin.database(), P = pfx(org);
  if (!val || !val.password) return 'bos';
  const u = lst((await db.ref(P + 'usersData').once('value')).val()).find((x) => x.username && x.role && x.role !== 'student' && tpk(x.username) === k);
  if (!u) return 'personel yok';
  return personelHesap(org, u, String(val.password), true, deps);
}
exports._kasaYazildi = kasaYazildi;
exports._hesapAc = hesapAc;
// ---- PERSONEL KAYIT KORUMASI ----
// Kullanıcı listesi istemcilerden bütün olarak yazıldığı için eski/önbellekli bir cihaz, yeni eklenen personeli listeden düşürebilir.
// Bir yazma işlemi personel kaydını listeden çıkarırsa kayıt geri eklenir ve kimin yaptığı usersGuardLog'a yazılır.
// Bilerek silme: istemci önce usersDeleted/<kullanıcı adı> işaretini yazar (10 dakika geçerli); işaretli kayıt geri eklenmez.
async function personelKoru(org, before, after, ctx, deps) {
  const db = (deps && deps.db) || admin.database(), P = pfx(org), ts = (deps && deps.now) || Date.now();
  const b = lst(before), a = lst(after);
  const have = {}; a.forEach((u) => { const k = key(u); if (k) have[k] = 1; });
  const gone = b.filter((u) => u.role && u.role !== 'student' && u.username && !have[key(u)]);
  if (!gone.length) return [];
  const dels = (await db.ref(P + 'usersDeleted').once('value')).val() || {};
  const back = gone.filter((u) => { const d = dels[tpk(u.username)]; return !(d && ts - (d.ts || 0) < 600000); });
  if (!back.length) return [];
  let added = [];
  await db.ref(P + 'usersData').transaction((cur) => {
    if (cur === null || cur === undefined) return undefined;
    const arr = Array.isArray(cur) ? cur : Object.values(cur);
    const now = {}; arr.forEach((u) => { const k = key(u || {}); if (k) now[k] = 1; });
    const miss = back.filter((u) => !now[key(u)]);
    if (!miss.length) return undefined;
    added = miss.map((u) => u.username);
    return arr.concat(miss);
  });
  if (added.length) {
    const au = (ctx && ctx.auth) || null;
    await db.ref(P + 'usersGuardLog').push({ ts, geriEklenen: added.slice(0, 20), n: added.length, yazan: au ? s((au.token && au.token.email) || au.uid || '?', 80) : (ctx && ctx.authType) || '?', tur: ctx && ctx.authType ? s(ctx.authType, 20) : '' });
  }
  return added;
}
exports._personelKoru = personelKoru;


const wrap = (fn) => async (...a) => { try { const r = await fn(...a); if (r === 'acildi' || r === 'guncellendi') console.log('otohesap: ' + r); } catch (e) { console.error('otohesap hata', e && e.code, e && e.message); } return null; };
const R = functions.region(REGION).database;
exports.otoHesapKytBKM = R.ref('/kursKayit/kyt/{id}').onWrite(wrap(async (ch) => { const a = ch.after.val(); if (!a || a.durum === 'pasif') return; await hesapAc('', a.ogrId, a); }));
exports.otoHesapOgrBKM = R.ref('/kursKayit/ogr/{id}').onWrite(wrap(async (ch, ctx) => { if (!ch.after.exists()) return; await hesapAc('', ctx.params.id, null); }));
exports.otoHesapKytKurum = R.ref('/t/{org}/kursKayit/kyt/{id}').onWrite(wrap(async (ch, ctx) => { const org = ctx.params.org; if (!OREG.test(org)) return; const a = ch.after.val(); if (!a || a.durum === 'pasif') return; await hesapAc(org, a.ogrId, a); }));
exports.otoHesapOgrKurum = R.ref('/t/{org}/kursKayit/ogr/{id}').onWrite(wrap(async (ch, ctx) => { const org = ctx.params.org; if (!OREG.test(org)) return; if (!ch.after.exists()) return; await hesapAc(org, ctx.params.id, null); }));

exports.otoPersonelBKM = R.ref('/usersData').onWrite(wrap(async (ch) => { if (!ch.after.exists()) return; await personelFark('', ch.before.val(), ch.after.val()); }));
exports.otoPersonelKurum = R.ref('/t/{org}/usersData').onWrite(wrap(async (ch, ctx) => { const org = ctx.params.org; if (!OREG.test(org) || !ch.after.exists()) return; await personelFark(org, ch.before.val(), ch.after.val()); }));
exports.otoGuardBKM = R.ref('/usersData').onWrite(wrap(async (ch, ctx) => { if (!ch.before.exists() || !ch.after.exists()) return; await personelKoru('', ch.before.val(), ch.after.val(), ctx); }));
exports.otoGuardKurum = R.ref('/t/{org}/usersData').onWrite(wrap(async (ch, ctx) => { const org = ctx.params.org; if (!OREG.test(org) || !ch.before.exists() || !ch.after.exists()) return; await personelKoru(org, ch.before.val(), ch.after.val(), ctx); }));
exports.otoKasaBKM = R.ref('/passwordOverrides/{k}').onWrite(wrap(async (ch, ctx) => { if (!ch.after.exists()) return; await kasaYazildi('', ctx.params.k, ch.after.val()); }));
exports.otoKasaKurum = R.ref('/t/{org}/passwordOverrides/{k}').onWrite(wrap(async (ch, ctx) => { const org = ctx.params.org; if (!OREG.test(org) || !ch.after.exists()) return; await kasaYazildi(org, ctx.params.k, ch.after.val()); }));
