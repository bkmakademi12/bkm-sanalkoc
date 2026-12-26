// BKM Sanal Koç - NetGSM SMS gönderimi (sunucu tarafı).
// NetGSM kullanıcı kodu/şifresi yalnızca sunucuda (smsGizli/netgsm) durur; tarayıcıya hiçbir zaman dönmez.
// smsGizli düğümü güvenlik kurallarıyla istemciye kapalıdır (okuma/yazma yok), yalnızca bu fonksiyonlar (Admin SDK) erişir.
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
const https = require('https');
if (!admin.apps.length) admin.initializeApp();
const REGION = 'europe-west1';
const OWNER = 'sbhttnhrn@gmail.com';
const MAXN = 100;
const OTO_TIPLER = ['kayit', 'gecikme', 'dogum', 'bursBasvuru', 'bursSonuc', 'bursGiris'];
const KOD = {
  20: 'Mesaj metni hatalı ya da çok uzun',
  30: 'Kullanıcı adı/şifre hatalı, API izni yok ya da IP kısıtı var',
  40: 'Mesaj başlığı NetGSM\'de tanımlı değil',
  41: 'Mesaj başlığı NetGSM\'de tanımlı değil',
  50: 'İYS kontrollü gönderim yetkisi yok',
  51: 'İYS marka bilgisi eksik',
  70: 'Hatalı ya da eksik parametre',
  80: 'Gönderim sınırı aşıldı',
  85: 'Aynı numaraya mükerrer gönderim sınırı',
  100: 'NetGSM sistem hatası (tekrar deneyin)'
};

function tarihKey(ms) { const d = new Date((ms || Date.now()) + 3 * 3600 * 1000); return d.toISOString().slice(0, 10).replace(/-/g, ''); }
function normTel(t) {
  let d = String(t || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 12 && d.indexOf('90') === 0) d = d.slice(2);
  if (d.length === 10 && d[0] === '5') return d;
  return '';
}
function httpPost(host, path, body, headers) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = https.request({ host, path, method: 'POST', timeout: 30000, headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }, headers || {}) }, (res) => {
      let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch (e) {} resolve({ status: res.statusCode, text: s, json: j }); });
    });
    req.on('timeout', () => { req.destroy(new Error('zaman asimi')); });
    req.on('error', reject); req.write(data); req.end();
  });
}

// deps: { db, post(host,path,body,headers) } — test için değiştirilebilir
function makeCore(deps) {
  const db = deps.db, post = deps.post || httpPost, now = deps.now || (() => Date.now());

  async function getCfg() { const v = (await db.ref('smsGizli/netgsm').once('value')).val() || {}; return v; }

  async function netgsm(cfg, path, body) {
    const basic = Buffer.from(cfg.usercode + ':' + cfg.password).toString('base64');
    return post('api.netgsm.com.tr', path, body, { Authorization: 'Basic ' + basic });
  }

  async function bakiye(cfg) {
    try {
      const r = await netgsm(cfg, '/balance', { usercode: cfg.usercode, password: cfg.password, stip: '2' });
      return { ham: String(r.text || '').slice(0, 200) };
    } catch (e) { return { ham: 'alinamadi' }; }
  }

  async function durum() {
    const cfg = await getCfg();
    const tanimli = !!(cfg.usercode && cfg.password && cfg.header);
    const o = { ok: true, tanimli, header: cfg.header || '', otomatik: cfg.otomatik || {}, gunlukLimit: cfg.gunlukLimit || 500, kullanici: cfg.usercode ? String(cfg.usercode).slice(0, 3) + '***' : '' };
    if (tanimli) { const b = await bakiye(cfg); o.bakiye = b.ham; }
    return o;
  }

  async function kaydet(b) {
    const cfg = await getCfg(); const up = {};
    const uc = String(b.usercode || '').trim(), pw = String(b.password || ''), hd = String(b.header || '').trim();
    if (uc) up.usercode = uc;
    if (pw) up.password = pw;
    if (hd) up.header = hd.slice(0, 11);
    if (b.gunlukLimit) { const n = parseInt(b.gunlukLimit, 10); if (n >= 1 && n <= 5000) up.gunlukLimit = n; }
    const m = Object.assign({}, cfg, up);
    if (!m.usercode || !m.password || !m.header) return { ok: false, hata: 'eksik', mesaj: 'Kullanıcı kodu, şifre ve başlık gerekli.' };
    await db.ref('smsGizli/netgsm').update(up);
    return { ok: true };
  }

  async function otoKaydet(b) {
    const o = {}; OTO_TIPLER.forEach((t) => { if (b.otomatik && Object.prototype.hasOwnProperty.call(b.otomatik, t)) o[t] = !!b.otomatik[t]; });
    await db.ref('smsGizli/netgsm/otomatik').update(o);
    return { ok: true };
  }

  async function claim(id) {
    const r = await db.ref('smsKuyruk/' + id + '/durum').transaction((cur) => (cur === 'bekliyor' || cur === null ? 'gonderiliyor' : undefined));
    return !!(r && r.committed);
  }

  // list: [{id?, key?, tel, mesaj, ogr, tip}]  ; kaynak 'kuyruk' (id) ya da 'ogeler'
  async function gonder(ctx, b) {
    const cfg = await getCfg();
    if (!(cfg.usercode && cfg.password && cfg.header)) return { ok: false, hata: 'tanimsiz', mesaj: 'NetGSM bilgileri henüz kaydedilmemiş.' };
    const hatali = []; const lst = [];
    const seenTel = {};
    const push = (x) => {
      const tel = normTel(x.tel);
      if (!tel) { hatali.push({ ref: x.id || x.key || '', sebep: 'Geçersiz/yabancı telefon' }); return false; }
      const msg = String(x.mesaj || '').trim();
      if (!msg) { hatali.push({ ref: x.id || x.key || '', sebep: 'Mesaj boş' }); return false; }
      if (/\{\{\w+\}\}/.test(msg)) { hatali.push({ ref: x.id || x.key || '', sebep: 'Mesajda doldurulmamış alan var' }); return false; }
      if (msg.length > 900) { hatali.push({ ref: x.id || x.key || '', sebep: 'Mesaj çok uzun' }); return false; }
      lst.push(Object.assign({}, x, { tel, mesaj: msg })); return true;
    };
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter((s, i, a) => /^[A-Za-z0-9_\-]{1,120}$/.test(s) && a.indexOf(s) === i);
    const items = Array.isArray(b.items) ? b.items : [];
    if (ids.length + items.length + (b.test ? 1 : 0) > MAXN) return { ok: false, hata: 'cok', mesaj: 'Tek seferde en fazla ' + MAXN + ' mesaj gönderilebilir.' };
    if (b.test) {
      const tel = normTel(b.tel);
      if (!tel) return { ok: false, hata: 'tel', mesaj: 'Geçerli bir cep telefonu girin (5XX…).' };
      push({ key: 'test', tel, mesaj: String(b.mesaj || 'BKM Sanal Koç NetGSM test mesajıdır.').slice(0, 300), ogr: 'TEST', tip: 'test' });
    }
    const claimed = [];
    for (const id of ids) {
      const e = (await db.ref('smsKuyruk/' + id).once('value')).val();
      if (!e) { hatali.push({ ref: id, sebep: 'Kayıt yok' }); continue; }
      if (e.durum !== 'bekliyor') { hatali.push({ ref: id, sebep: 'Zaten gönderilmiş/işlemde' }); continue; }
      if (ctx.otoTip && e.tip !== ctx.otoTip) continue;
      const tn = normTel(e.tel);
      const dk = tn + '|' + String(e.mesaj || '');
      if (seenTel[dk]) { hatali.push({ ref: id, sebep: 'Aynı numara+mesaj tekrarı' }); continue; }
      if (!(await claim(id))) { hatali.push({ ref: id, sebep: 'Başka işlem gönderiyor' }); continue; }
      claimed.push(id);
      if (push({ id, tel: e.tel, mesaj: e.mesaj, ogr: e.ogr, tip: e.tip || 'kuyruk' })) seenTel[dk] = 1;
      else await db.ref('smsKuyruk/' + id).update({ durum: 'bekliyor', sonHata: hatali[hatali.length - 1].sebep });
    }
    for (const it of items) {
      const key = it.key ? String(it.key).replace(/[.#$\[\]\/]/g, '_').slice(0, 120) : '';
      if (key) {
        const r = await db.ref('smsGizli/gonderilen/' + key).transaction((cur) => (cur === null ? now() : undefined));
        if (!r.committed) { hatali.push({ ref: key, sebep: 'Bu mesaj daha önce gönderilmiş (aynı gün)' }); continue; }
      }
      push({ key, tel: it.tel, mesaj: it.mesaj, ogr: it.ogr || '', tip: String(it.tip || 'diger').slice(0, 20) });
    }
    if (!lst.length) return { ok: true, gonderilen: 0, hatali, mesaj: 'Gönderilecek geçerli mesaj yok.' };

    // günlük sınır
    const dkey = tarihKey(now()), lim = cfg.gunlukLimit || 500;
    const sayac = await db.ref('smsGizli/sayac/' + dkey).transaction((cur) => ((cur || 0) + lst.length <= lim ? (cur || 0) + lst.length : undefined));
    const iade = async () => { try { await db.ref('smsGizli/sayac/' + dkey).transaction((cur) => Math.max(0, (cur || 0) - lst.length)); } catch (e) {} };
    const serbest = async (sebep) => { for (const x of lst) { if (x.id) await db.ref('smsKuyruk/' + x.id).update({ durum: 'bekliyor', sonHata: sebep }); if (x.key && x.key !== 'test') { try { await db.ref('smsGizli/gonderilen/' + String(x.key).replace(/[.#$\[\]\/]/g, '_').slice(0, 120)).remove(); } catch (e) {} } } };
    if (!sayac.committed) { await serbest('Günlük gönderim sınırı'); return { ok: false, hata: 'limit', mesaj: 'Günlük gönderim sınırı (' + lim + ') aşılır. Sınırı Ayarlar\'dan artırabilirsiniz.' }; }

    let r;
    try {
      r = await netgsm(cfg, '/sms/rest/v2/send', { msgheader: cfg.header, encoding: 'TR', iysfilter: '0', appname: 'BKMSanalKoc', messages: lst.map((x) => ({ msg: x.mesaj, no: x.tel })) });
    } catch (e) {
      await iade(); await serbest('Bağlantı hatası'); return { ok: false, hata: 'baglanti', mesaj: 'NetGSM\'e ulaşılamadı: ' + e.message };
    }
    const j = r.json || {};
    const kod = String(j.code != null ? j.code : '').trim();
    const basari = /^0+$/.test(kod) && (j.jobid || j.jobId);
    if (!basari) {
      await iade();
      const aciklama = KOD[parseInt(kod, 10)] || j.description || j.error || ('Beklenmeyen yanıt: ' + String(r.text || '').slice(0, 120));
      await serbest('NetGSM ' + kod + ': ' + aciklama);
      return { ok: false, hata: 'netgsm', kod, mesaj: 'NetGSM kodu ' + kod + ' — ' + aciklama };
    }
    const jobid = String(j.jobid || j.jobId); const t = now();
    for (const x of lst) {
      if (x.id) await db.ref('smsKuyruk/' + x.id).update({ durum: 'gonderildi', gts: t, kanal: 'NetGSM', jobid, sonHata: null });
      await db.ref('smsLog').push({ ts: t, tel: x.tel, ogr: x.ogr || '', tip: x.tip || '', jobid, ref: x.id || x.key || '', by: ctx.by || 'sistem' });
    }
    return { ok: true, gonderilen: lst.length, hatali, jobid };
  }

  return { getCfg, durum, kaydet, otoKaydet, gonder, normTel };
}

exports._makeCore = makeCore; exports._normTel = normTel;

async function kim(req) {
  const h = String(req.get('Authorization') || ''); const m = /^Bearer (.+)$/.exec(h);
  if (!m) return null;
  try { return await admin.auth().verifyIdToken(m[1]); } catch (e) { return null; }
}

exports.smsApi = functions.region(REGION).runWith({ timeoutSeconds: 120 }).https.onRequest(async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).send('');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, hata: 'yontem' });
  try {
    const t = await kim(req);
    if (!t || !(t.r === 'admin' || t.email === OWNER)) return res.status(403).json({ ok: false, hata: 'yetki', mesaj: 'Bu işlem için yönetici girişi gerekir.' });
    const b = req.body || {}; const core = makeCore({ db: admin.database() });
    const by = String(t.name || t.email || t.uid || '').slice(0, 60);
    if (b.islem === 'durum') return res.json(await core.durum());
    if (b.islem === 'kaydet') return res.json(await core.kaydet(b));
    if (b.islem === 'otomatik') return res.json(await core.otoKaydet(b));
    if (b.islem === 'gonder') return res.json(await core.gonder({ by }, b));
    return res.status(400).json({ ok: false, hata: 'islem' });
  } catch (e) {
    console.error('smsApi', e);
    return res.status(500).json({ ok: false, hata: 'sunucu', mesaj: String(e && e.message || e).slice(0, 160) });
  }
});

// Mesaj kuyruğuna yeni kayıt düşünce — o türde "otomatik gönderim" açıksa NetGSM ile gönderir.
exports.smsOtoGonder = functions.region(REGION).database.ref('/smsKuyruk/{id}').onCreate(async (snap, ctx) => {
  try {
    const e = snap.val() || {};
    if (e.durum !== 'bekliyor' || !e.tel || !e.mesaj || !e.tip) return null;
    const db = admin.database(); const core = makeCore({ db });
    const cfg = await core.getCfg();
    if (!(cfg.usercode && cfg.password && cfg.header)) return null;
    if (!(cfg.otomatik && cfg.otomatik[e.tip] === true)) return null;
    await core.gonder({ by: 'otomatik', otoTip: e.tip }, { ids: [ctx.params.id] });
  } catch (x) { console.error('smsOtoGonder', x); }
  return null;
});
