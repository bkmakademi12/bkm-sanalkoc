// BKM Sanal Koç – sunucu tarafı haftalık veli bülteni gönderimi.
// Uygulamayı başsız Chrome'da bir rehber/admin hesabıyla açar; uygulamanın kendi
// bulAutoRun mantığını (kilit + "aynı hafta bir kez" koruması dahil) çalıştırır.
const { chromium } = require('playwright');
const URL = process.env.BKM_URL, U = process.env.BKM_USER, P = process.env.BKM_PASS;
if (!U || !P) { console.error('BKM_BULTEN_USER / BKM_BULTEN_PASS secret tanımlı değil.'); process.exit(1); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ timezoneId: 'Europe/Istanbul', locale: 'tr-TR' });
  const pg = await ctx.newPage();
  pg.on('dialog', d => d.accept());
  pg.on('pageerror', e => console.log('sayfa hatası:', e.message));
  pg.on('console', m => { const t = m.text(); if (/firebase|bulut|hata|error|uyarı/i.test(t)) console.log('[sayfa]', t.slice(0, 200)); });
  await pg.goto(URL, { waitUntil: 'load', timeout: 90000 });
  const durum = () => pg.evaluate(() => ({
    fbDb: typeof fbDb !== 'undefined' ? !!fbDb : 'tanımsız',
    bulut: typeof isCloudReady !== 'undefined' ? isCloudReady : 'tanımsız',
    kullanici: Array.isArray(window.usersData) ? window.usersData.length : 'yok',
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
  await sleep(4000);
  const ok = await pg.evaluate(([u, p]) => {
    const a = document.getElementById('loginUsername'), c = document.getElementById('loginPassword');
    if (!a || !c) return 'giriş alanı yok'; a.value = u; c.value = p; handleLogin(); return 'ok';
  }, [U, P]);
  if (ok !== 'ok') { console.error(ok); process.exit(1); }
  await sleep(8000);
  const who = await pg.evaluate(() => window.currentUser ? window.currentUser.role : null);
  if (!who || who === 'student') { console.error('Giriş başarısız veya yetkisiz hesap.'); process.exit(1); }
  if (process.argv[2] === 'hatirlat') {
    const n = await pg.evaluate(() => window.rgrRemindRun());
    console.log('Rehberlik hatırlatma mesajı gönderilen öğrenci sayısı:', n);
    await sleep(3000); await b.close(); return;
  }
  const dueOf = () => pg.evaluate(async () => { const s = await fbDb.ref('gelisim/bulAyar').once('value'); return s.val() || {}; });
  let ay = {};
  const bugun = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Istanbul' })), pz = new Date(bugun); pz.setDate(bugun.getDate() - bugun.getDay());
  const due = pz.getFullYear() + '-' + ('0' + (pz.getMonth() + 1)).slice(-2) + '-' + ('0' + pz.getDate()).slice(-2);
  ay = await dueOf(); if (ay.lastDue === due) { console.log('Bu haftanın bülteni zaten gönderilmiş:', due); await b.close(); return; }
  for (let i = 0; i < 8; i++) {
    await pg.evaluate(() => { try { window.gmBulAutoRun(); } catch (e) {} });
    for (let k = 0; k < 12; k++) { await sleep(5000); ay = await dueOf(); if (ay.lastTs && Date.now() - ay.lastTs < 10 * 60 * 1000) break; }
    if (ay.lastTs && Date.now() - ay.lastTs < 10 * 60 * 1000) break;
    if (ay.auto === false) { console.log('Otomatik gönderim kapalı, çıkılıyor.'); break; }
  }
  console.log('bulAyar:', JSON.stringify(ay));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
