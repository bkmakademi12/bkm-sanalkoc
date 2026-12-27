// BKM Sanal Koç - Örnek Yazılılar: herkese açık indirme sayfası (yazili.html) + yönetici yükleme uçları.
// Dosya adresleri (token'lı Storage bağlantısı) yalnızca sunucuda (yaziliGizli) durur; halka açık katalogda adres yoktur.
// Halka açık "indir" ucu ad+telefon ister, kaydeder (yaziliIndirme) ve adresi döner.
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
const crypto = require('crypto');
if (!admin.apps.length) admin.initializeApp();
const REGION = 'europe-west1';
const OWNER = 'sbhttnhrn@gmail.com';
const SINIFLAR = [5, 6, 7, 8];
const MAXB = 7 * 1024 * 1024;

const fold = (s) => String(s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o');
const slug = (s) => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
function normTel(t) {
  let d = String(t || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 12 && d.indexOf('90') === 0) d = d.slice(2);
  return d.length === 10 && d[0] === '5' ? d : '';
}
const gun = (ms) => new Date(ms + 3 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '');

function makeCore(deps) {
  const db = deps.db, bucket = deps.bucket, now = deps.now || (() => Date.now());
  const urlOf = (path, token) => 'https://firebasestorage.googleapis.com/v0/b/' + bucket.name + '/o/' + encodeURIComponent(path) + '?alt=media&token=' + token;

  async function katalog() {
    const v = (await db.ref('yaziliKatalog').once('value')).val() || {};
    const liste = Object.keys(v).map((k) => Object.assign({ id: k }, v[k])).filter((x) => x && x.aktif !== false)
      .map((x) => ({ id: x.id, sinif: x.sinif, ders: x.ders, no: x.no, donem: x.donem || '' }));
    return { ok: true, liste };
  }

  async function indir(b, ip) {
    const id = String(b.id || ''); const ad = String(b.ad || '').trim().replace(/\s+/g, ' '); const tel = normTel(b.tel);
    if (!/^[a-z0-9_\-]{3,80}$/.test(id)) return { ok: false, hata: 'id', mesaj: 'Dosya bulunamadı.' };
    if (ad.length < 3 || ad.length > 60) return { ok: false, hata: 'ad', mesaj: 'Lütfen ad ve soyadınızı yazın.' };
    if (!tel) return { ok: false, hata: 'tel', mesaj: 'Lütfen geçerli bir cep telefonu yazın (5XX XXX XX XX).' };
    const k = (await db.ref('yaziliKatalog/' + id).once('value')).val();
    const g = (await db.ref('yaziliGizli/dosya/' + id).once('value')).val();
    if (!k || k.aktif === false || !g || !g.url) return { ok: false, hata: 'yok', mesaj: 'Bu dosya şu anda yayında değil.' };
    const oran = await db.ref('yaziliGizli/oran/' + gun(now()) + '/' + tel).transaction((c) => ((c || 0) < 40 ? (c || 0) + 1 : undefined));
    if (!oran.committed) return { ok: false, hata: 'oran', mesaj: 'Bugün için indirme sınırına ulaştınız. Yarın tekrar deneyin.' };
    await db.ref('yaziliIndirme').push({ ts: now(), ad, tel, sinif: k.sinif, ders: k.ders, no: k.no, id, donem: k.donem || '' });
    try { await db.ref('yaziliKatalog/' + id + '/sayac').transaction((c) => (c || 0) + 1); } catch (e) {}
    return { ok: true, url: g.url, dosya: g.ad || 'yazili.pdf' };
  }

  async function yukle(b, by) {
    const sinif = parseInt(b.sinif, 10), no = parseInt(b.no, 10), ders = String(b.ders || '').trim().replace(/\s+/g, ' ');
    if (SINIFLAR.indexOf(sinif) < 0) return { ok: false, mesaj: 'Sınıf geçersiz.' };
    if (!(no >= 1 && no <= 10)) return { ok: false, mesaj: 'Senaryo numarası geçersiz.' };
    if (ders.length < 2 || ders.length > 40 || !slug(ders)) return { ok: false, mesaj: 'Ders adı geçersiz.' };
    const buf = Buffer.from(String(b.b64 || ''), 'base64');
    if (!buf.length) return { ok: false, mesaj: 'Dosya boş.' };
    if (buf.length > MAXB) return { ok: false, mesaj: 'Dosya 7 MB\'tan büyük olamaz.' };
    if (buf.slice(0, 5).toString('latin1') !== '%PDF-') return { ok: false, mesaj: 'Yalnızca PDF yüklenebilir.' };
    const id = sinif + '_' + slug(ders) + '_' + no;
    const eski = (await db.ref('yaziliGizli/dosya/' + id).once('value')).val();
    const token = crypto.randomUUID(); const t = now();
    const yol = 'yazili/' + id + '_' + t + '_' + token.slice(0, 6) + '.pdf';
    const gosterAd = (sinif + '. Sınıf ' + ders + ' - Senaryo ' + no + (b.donem ? ' (' + String(b.donem).slice(0, 40) + ')' : '') + '.pdf').replace(/[\\\/:*?"<>|\r\n]/g, ' ');
    await bucket.file(yol).save(buf, { resumable: false, metadata: { contentType: 'application/pdf', contentDisposition: "attachment; filename*=UTF-8''" + encodeURIComponent(gosterAd), metadata: { firebaseStorageDownloadTokens: token } } });
    await db.ref('yaziliGizli/dosya/' + id).set({ url: urlOf(yol, token), yol, ad: gosterAd });
    const kt = (await db.ref('yaziliKatalog/' + id).once('value')).val() || {};
    await db.ref('yaziliKatalog/' + id).set({ sinif, ders, no, donem: String(b.donem || '').slice(0, 40), boyut: buf.length, ts: t, by: String(by || ''), aktif: true, sayac: kt.sayac || 0 });
    if (eski && eski.yol && eski.yol !== yol) { try { await bucket.file(eski.yol).delete(); } catch (e) {} }
    return { ok: true, id };
  }

  async function sil(b) {
    const id = String(b.id || ''); if (!/^[a-z0-9_\-]{3,80}$/.test(id)) return { ok: false, mesaj: 'Geçersiz.' };
    const g = (await db.ref('yaziliGizli/dosya/' + id).once('value')).val();
    if (g && g.yol) { try { await bucket.file(g.yol).delete(); } catch (e) {} }
    await db.ref('yaziliGizli/dosya/' + id).remove(); await db.ref('yaziliKatalog/' + id).remove();
    return { ok: true };
  }
  return { katalog, indir, yukle, sil };
}
exports._makeCore = makeCore; exports._slug = slug;

async function kim(req) {
  const m = /^Bearer (.+)$/.exec(String(req.get('Authorization') || ''));
  if (!m) return null;
  try { return await admin.auth().verifyIdToken(m[1]); } catch (e) { return null; }
}
function bucketOf() {
  let n = ''; try { n = JSON.parse(process.env.FIREBASE_CONFIG || '{}').storageBucket || ''; } catch (e) {}
  return admin.storage().bucket(n || 'bkm-sanal-koc.firebasestorage.app');
}

exports.yaziliApi = functions.region(REGION).runWith({ timeoutSeconds: 120, memory: '512MB' }).https.onRequest(async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, hata: 'yontem' });
  try {
    const b = req.body || {}; const core = makeCore({ db: admin.database(), bucket: bucketOf() });
    if (b.islem === 'katalog') return res.json(await core.katalog());
    if (b.islem === 'indir') return res.json(await core.indir(b, req.ip));
    const t = await kim(req);
    if (!t || !(t.r === 'admin' || t.r === 'coach' || t.email === OWNER)) return res.status(403).json({ ok: false, hata: 'yetki', mesaj: 'Bu işlem için personel girişi gerekir.' });
    if (b.islem === 'yukle') return res.json(await core.yukle(b, t.name || t.email || t.uid));
    if (b.islem === 'sil') return res.json(await core.sil(b));
    return res.status(400).json({ ok: false, hata: 'islem' });
  } catch (e) {
    console.error('yaziliApi', e);
    return res.status(500).json({ ok: false, hata: 'sunucu', mesaj: String(e && e.message || e).slice(0, 160) });
  }
});
