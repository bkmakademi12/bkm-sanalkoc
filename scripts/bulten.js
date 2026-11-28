// BKM Sanal Koç – sunucu tarafı haftalık veli bülteni gönderimi.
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
  await pg.goto(URL, { waitUntil: 'load', timeout: 90000 });
  await pg.waitForFunction(() => window.usersData && window.usersData.length > 0 && typeof fbDb !== 'undefined' && fbDb, null, { timeout: 90000 });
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
