// BKM Sanal Koç – sunucu tarafı haftalık veli bülteni gönderimi.
// Uygulamayı başsız Chrome'da bir rehber/admin hesabıyla açar; uygulamanın kendi
// bulAutoRun mantığını (kilit + "aynı hafta bir kez" koruması dahil) çalıştırır.
const { chromium } = require('playwright');
const URL = process.env.BKM_URL, U = process.env.BKM_USER, P = process.env.BKM_PASS;
if (!U || !P) { console.error('BKM_BULTEN_USER / BKM_BULTEN_PASS secret tanımlı değil.'); process.exit(1); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  // Tanı: veritabanının üst düzey düğüm adları (veri içeriği yazdırılmaz)
  try {
    const DB = 'https://bkm-sanal-koc-default-rtdb.europe-west1.firebasedatabase.app';
    for (const yol of ['', 'usersData']) {
      const r = await fetch(DB + '/' + yol + '.json?shallow=true'), t = await r.text();
      let ozet = t.slice(0, 300);
      try { const j = JSON.parse(t); if (j && typeof j === 'object') { const k = Object.keys(j); ozet = k.length + ' anahtar: ' + k.slice(0, 40).join(', '); } else ozet = String(t).slice(0, 100); } catch (e) {}
      console.log('veritabanı /' + yol + ' → HTTP ' + r.status + ' · ' + ozet);
    }
  } catch (e) { console.log('veritabanı tanısı hata:', e.message); }
  let restUsers = [];
  try {
    const DB2 = 'https://bkm-sanal-koc-default-rtdb.europe-west1.firebasedatabase.app';
    const r = await fetch(DB2 + '/usersData.json'), j = await r.json();
    restUsers = Array.isArray(j) ? j.filter(Boolean) : (j && typeof j === 'object' ? Object.values(j).filter(Boolean) : []);
    console.log('REST kullanıcı sayısı:', restUsers.length);
  } catch (e) { console.log('REST kullanıcı okuma hatası:', e.message); }
  const b = await chromium.launch();
  const ctx = await b.newContext({ timezoneId: 'Europe/Istanbul', locale: 'tr-TR' });
  const pg = await ctx.newPage();
  pg.on('dialog', d => d.accept());
  pg.on('pageerror', e => console.log('sayfa hatası:', e.message));
  let nlog = 0;
  pg.on('console', m => { const t = m.text(); if (nlog < 15 && /firebase|permission|denied|bağlan/i.test(t) && !/autoReportFromDesk/.test(t)) { nlog++; console.log('[sayfa]', t.slice(0, 200)); } });
  // Eğitim-öğretim yılı: kurumun AKTİF yılını okuyup uygulamaya baştan bildir (yıl değişince bülten/hatırlatma yeni yılın verisiyle çalışır)
  try {
    const rY = await fetch('https://bkm-sanal-koc-default-rtdb.europe-west1.firebasedatabase.app/kurumAyar/aktifYil.json'), yil = await rY.json();
    if (typeof yil === 'string' && /^\d{4}-\d{4}$/.test(yil)) { await ctx.addInitScript(y => { try { localStorage.setItem('bkm_yil_aktif', y); } catch (e) {} }, yil); console.log('aktif eğitim yılı:', yil); }
    else console.log('aktif eğitim yılı kayıtlı değil (varsayılan 2026-2027 kullanılır).');
  } catch (e) { console.log('aktif yıl okunamadı:', e.message); }
  await ctx.addInitScript(() => {
    window.__yazma = [];
    const iv = setInterval(() => {
      try {
        const R = window.firebase && firebase.database && firebase.database.Reference && firebase.database.Reference.prototype;
        if (!R || R.__izlendi) return; R.__izlendi = true; clearInterval(iv);
        ['set', 'remove', 'update'].forEach(m => {
          const o = R[m];
          R[m] = function () {
            try {
              let yol = ''; try { yol = this.toString().replace(/^https?:\/\/[^/]+/, ''); } catch (e) {}
              const a = arguments[0];
              const boy = Array.isArray(a) ? 'dizi ' + a.length : (a && typeof a === 'object' ? 'nesne ' + Object.keys(a).length : String(a));
              if (/usersData|^\/?$/.test(yol) || m === 'remove') window.__yazma.push(m + ' ' + (yol || '/') + ' ' + boy + ' | ' + String(new Error().stack).split('\n').slice(2, 4).join(' ← ').replace(/https?:\/\/[^ )]+/g, 'sayfa'));
            } catch (e) {}
            return o.apply(this, arguments);
          };
        });
      } catch (e) {}
    }, 5);
  });
  await pg.goto(URL, { waitUntil: 'load', timeout: 90000 });
  const durum = () => pg.evaluate(() => ({
    fbDb: typeof fbDb !== 'undefined' ? !!fbDb : 'tanımsız',
    bulut: typeof isCloudReady !== 'undefined' ? isCloudReady : 'tanımsız',
    kullanici: 1,
    giris: !!document.getElementById('loginUsername'),
    baslik: document.title
  })).catch(e => ({ hata: e.message }));
  let hazir = false;
  for (let i = 0; i < 24 && !hazir; i++) {
    await sleep(5000);
    const d = await durum();
    if (i % 4 === 0) console.log('durum:', JSON.stringify(d));
    hazir = d.fbDb === true && d.giris && typeof d.kullanici === 'number' && d.kullanici > 0;
  }
  if (!hazir) { console.error('Uygulama hazır olmadı. Son durum:', JSON.stringify(await durum())); await b.close(); process.exit(1); }
  await sleep(3000);
  await sleep(8000);
  const bilgi = await pg.evaluate(async (liste) => {
    const o = { baglanti: null, tip: typeof usersData, pencere: Array.isArray(window.usersData) ? window.usersData.length : -1, genel: (typeof usersData !== 'undefined' && Array.isArray(usersData)) ? usersData.length : -1 };
    try { const c = await fbDb.ref('.info/connected').once('value'); o.baglanti = c.val(); } catch (e) { o.baglantiHata = e.message; }
    try { const sn = await fbDb.ref('usersData').once('value'), v = sn.val(); o.sdk = Array.isArray(v) ? v.length : (v && typeof v === 'object' ? Object.keys(v).length : 0); } catch (e) { o.sdkHata = e.message; }
    if (liste && liste.length && !(o.genel > 0)) { try { usersData = liste; } catch (e) { o.hata1 = e.message; } try { window.usersData = liste; } catch (e) { o.hata2 = e.message; } o.yuklenen = liste.length; }
    return o;
  }, restUsers);
  console.log('kullanıcı listesi:', JSON.stringify(bilgi));
  try {
    const DB3 = 'https://bkm-sanal-koc-default-rtdb.europe-west1.firebasedatabase.app';
    const j3 = await (await fetch(DB3 + '/usersData.json?shallow=true')).json();
    console.log('şu an bulutta usersData:', j3 && typeof j3 === 'object' ? Object.keys(j3).length + ' kayıt' : 'YOK');
    console.log('sayfa yazma çağrıları:', JSON.stringify(await pg.evaluate(() => window.__yazma || [])).slice(0, 1500));
  } catch (e) { console.log('tanı hata:', e.message); }
  const ok = await pg.evaluate(([u, p]) => {
    const a = document.getElementById('loginUsername'), c = document.getElementById('loginPassword');
    if (!a || !c) return 'giriş alanı yok'; a.value = u; c.value = p;
    const k = document.getElementById('loginKurum');
    if (k) { const l = (window.KURUMLAR || []).filter(x => x.durum !== 'pasif' && x.kod)[0]; if (l) { k.value = l.kod; } }
    handleLogin(); return 'ok';
  }, [U, P]);
  if (ok !== 'ok') { console.error(ok); process.exit(1); }
  await sleep(8000);
  const who = await pg.evaluate(() => window.currentUser ? window.currentUser.role : null);
  if (!who || who === 'student') {
    const tani = await pg.evaluate(([u, p]) => {
      const L = (Array.isArray(window.usersData) ? window.usersData : []);
      const k = L.filter(x => x && String(x.username || '').trim().toLowerCase() === String(u).trim().toLowerCase());
      const e = document.getElementById('loginError');
      return { listede: L.length, ayniAdliHesap: k.length, rol: k[0] ? k[0].role : null, sifreUyumu: k[0] ? String(k[0].password).trim() === String(p).trim() : null, sifreUzunlugu: k[0] ? String(k[0].password || '').length : null, secretSifreUzunlugu: String(p).length, girisHatasi: e ? e.innerText : null, girisYapan: window.currentUser ? window.currentUser.username : null };
    }, [U, P]);
    console.error('Giriş başarısız veya yetkisiz hesap. Tanı:', JSON.stringify(tani));
    process.exit(1);
  }
  if (process.argv[2] === 'hatirlat') {
    const n = await pg.evaluate(() => window.rgrRemindRun());
    console.log('Rehberlik hatırlatma mesajı gönderilen öğrenci sayısı:', n);
    await sleep(3000); await b.close(); return;
  }
  // Haftalık çalışma planı otomatik gönderimi (Nabız › Haftalık Çalışma Planı › Otomatik gönderim AÇIK ise): bülten çalışmasıyla birlikte tetiklenir
  try {
    const pd = () => pg.evaluate(async () => { const s = await fbDb.ref('calismaPlanAyar').once('value'); return s.val() || {}; });
    const a0 = await pd();
    if (a0.auto !== true) console.log('Çalışma planı otomatik gönderimi KAPALI (uygulamadan açılabilir).');
    else {
      const t0 = a0.lastTs || 0;
      const r = await pg.evaluate(() => typeof window.nbAutoPlanRun === 'function' ? (window.nbAutoPlanRun(), 'başlatıldı') : 'işlev yok');
      console.log('Çalışma planı otomatik gönderimi:', r, '· önceki gönderim hafta:', a0.lastMon || '-');
      for (let k = 0; k < 18; k++) { await sleep(5000); const a1 = await pd(); if ((a1.lastTs || 0) > t0 || (!a1.lock && a1.lastMon && a1.lastMon === a0.lastMon && k >= 3)) { console.log('çalışma planı durumu:', JSON.stringify({ lastMon: a1.lastMon, lastN: a1.lastN, lastExist: a1.lastExist, lastEmpty: a1.lastEmpty })); break; } }
    }
  } catch (e) { console.log('çalışma planı otomatik gönderim hatası:', e.message); }
  const dueOf = () => pg.evaluate(async () => { const s = await fbDb.ref('gelisim/bulAyar').once('value'); return s.val() || {}; });
  let ay = {};
  const bugun = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Istanbul' })), pz = new Date(bugun); pz.setDate(bugun.getDate() - bugun.getDay());
  const due = pz.getFullYear() + '-' + ('0' + (pz.getMonth() + 1)).slice(-2) + '-' + ('0' + pz.getDate()).slice(-2);
  if (bugun.getDay() === 0 && bugun.getHours() < 22) { console.log('Henüz Pazar 22:00 olmadı, bu hafta için gönderim zamanı gelmedi. Çıkılıyor.'); await b.close(); return; }
  ay = await dueOf(); if (ay.lastDue === due) { console.log('Bu haftanın bülteni zaten gönderilmiş:', due); await b.close(); return; }
  for (let i = 0; i < 3; i++) {
    await pg.evaluate(() => { try { window.gmBulAutoRun(); } catch (e) {} });
    for (let k = 0; k < 12; k++) { await sleep(5000); ay = await dueOf(); if (ay.lastTs && Date.now() - ay.lastTs < 10 * 60 * 1000) break; }
    if (ay.lastTs && Date.now() - ay.lastTs < 10 * 60 * 1000) break;
    if (ay.auto === false) { console.log('Otomatik gönderim kapalı, çıkılıyor.'); break; }
  }
  console.log('bulAyar:', JSON.stringify(ay));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
