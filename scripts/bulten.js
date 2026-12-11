// BKM Sanal Koç – sunucu tarafı haftalık veli bülteni gönderimi.
// Uygulamayı başsız Chrome'da bir rehber/admin hesabıyla açar; uygulamanın kendi
// bulAutoRun mantığını (kilit + "aynı hafta bir kez" koruması dahil) çalıştırır.
// Giriş: uygulamanın tek giriş ekranı (kendi Firebase hesabı) — kullanıcı adı + şifre (+ isteğe bağlı BKM_KURUM).
const { chromium } = require('playwright');
const URL = process.env.BKM_URL, U = process.env.BKM_USER, P = process.env.BKM_PASS, KURUM = process.env.BKM_KURUM || '';
if (!U || !P) { console.error('BKM_BULTEN_USER / BKM_BULTEN_PASS secret tanımlı değil.'); process.exit(1); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ timezoneId: 'Europe/Istanbul', locale: 'tr-TR' });
  const pg = await ctx.newPage();
  pg.on('dialog', d => d.accept());
  pg.on('pageerror', e => console.log('sayfa hatası:', e.message));
  let nlog = 0;
  pg.on('console', m => { const t = m.text(); if (nlog < 15 && /firebase|permission|denied|bağlan/i.test(t) && !/autoReportFromDesk/.test(t)) { nlog++; console.log('[sayfa]', t.slice(0, 200)); } });
  await pg.goto(URL, { waitUntil: 'load', timeout: 90000 });

  // 1) Firebase girişi (kişinin kendi hesabı). Kurum boşsa uygulamaya otomatik giriş atlanır, aşağıda elle yapılır.
  for (let deneme = 1; deneme <= 3; deneme++) {
    await pg.waitForSelector('#bkmGateN', { timeout: deneme === 1 ? 60000 : 15000 }).catch(() => {});
    if (!(await pg.$('#bkmGateN'))) { console.log(deneme === 1 ? 'Giriş ekranı görünmedi (oturum zaten açık).' : 'Firebase girişi yapıldı.'); break; }
    if (deneme > 1) console.log('Giriş ekranı tekrar göründü, yeniden deneniyor (' + deneme + '/3).');
    await pg.fill('#bkmGateNK', KURUM || '__skip'); await pg.fill('#bkmGateNU', U); await pg.fill('#bkmGateNP', P);
    try { await Promise.all([pg.waitForNavigation({ timeout: 45000, waitUntil: 'load' }), pg.click('#bkmGateNB')]); }
    catch (e) { const m = await pg.evaluate(() => (document.getElementById('bkmGateNM') || {}).textContent || '').catch(() => ''); console.error('Firebase girişi başarısız:', m || e.message); await b.close(); process.exit(1); }
    await sleep(2500);
    if (deneme === 3 && (await pg.$('#bkmGateN'))) { console.error('Firebase oturumu açılamadı (giriş ekranı kapanmadı).'); await b.close(); process.exit(1); }
  }

  // 2) Uygulama hazır + uygulama girişi
  const durum = () => pg.evaluate(() => ({ fbDb: typeof fbDb !== 'undefined' ? !!fbDb : 'tanımsız', giris: !!document.getElementById('loginUsername'), kul: Array.isArray(window.usersData) ? window.usersData.length : -1, oturum: window.currentUser ? window.currentUser.role : null })).catch(e => ({ hata: e.message }));
  const bekle = async (n) => { let d = {}; for (let i = 0; i < n; i++) { await sleep(2500); d = await durum(); if (d.fbDb === true && d.kul > 0 && (d.oturum || d.giris)) return d; } return d; };
  const uygulamayaGir = async () => {
    let d = await bekle(24); console.log('durum:', JSON.stringify(d));
    if (!(d.fbDb === true && d.kul > 0)) { console.error('Uygulama/kullanıcı listesi hazır olmadı:', JSON.stringify(d)); await b.close(); process.exit(1); }
    for (let i = 0; i < 8 && !d.oturum; i++) { await sleep(2500); d = await durum(); }      // otomatik giriş (BKM_KURUM verildiyse) bekle
    if (d.oturum) return d.oturum;
    const ok = await pg.evaluate(([u, p, kurum]) => {
      const a = document.getElementById('loginUsername'), c = document.getElementById('loginPassword');
      if (!a || !c) return 'giriş alanı yok'; a.value = u; c.value = p;
      const ks = document.querySelectorAll('[id=loginKurum]');
      const l = (window.KURUMLAR || []).filter(x => x.durum !== 'pasif' && x.kod)[0], kod = kurum || (l && l.kod) || '';
      for (let i = 0; i < ks.length; i++) if (kod) ks[i].value = kod;
      handleLogin(); return 'ok';
    }, [U, P, KURUM]);
    if (ok !== 'ok') { console.error(ok); await b.close(); process.exit(1); }
    await sleep(8000);
    return pg.evaluate(() => window.currentUser ? window.currentUser.role : null);
  };
  let who = await uygulamayaGir();
  if (!who || who === 'student') {
    const tani = await pg.evaluate(([u, p]) => {
      const L = (Array.isArray(window.usersData) ? window.usersData : []);
      const k = L.filter(x => x && String(x.username || '').trim().toLowerCase() === String(u).trim().toLowerCase());
      const e = document.getElementById('loginError');
      return { listede: L.length, ayniAdliHesap: k.length, rol: k[0] ? k[0].role : null, hata: e ? String(e.textContent || '').trim().slice(0, 150) : null };
    }, [U, P]);
    console.error('Giriş başarısız veya yetkisiz hesap. Tanı:', JSON.stringify(tani));
    await b.close(); process.exit(1);
  }
  console.log('Uygulamaya girildi, rol:', who);

  // 3) Eğitim-öğretim yılı: kurumun AKTİF yılı farklıysa uygulamaya bildirip yeniden yükle
  try {
    const yil = await pg.evaluate(async () => (await fbDb.ref('kurumAyar/aktifYil').once('value')).val());
    if (typeof yil === 'string' && /^\d{4}-\d{4}$/.test(yil)) {
      const mevcut = await pg.evaluate(() => localStorage.getItem('bkm_yil_aktif'));
      console.log('aktif eğitim yılı:', yil);
      if (mevcut !== yil) {
        await pg.evaluate(y => { try { localStorage.setItem('bkm_yil_aktif', y); } catch (e) {} }, yil);
        await pg.reload({ waitUntil: 'load', timeout: 90000 });
        who = await uygulamayaGir();
        if (!who || who === 'student') { console.error('Yıl değişiminden sonra oturum açılamadı.'); await b.close(); process.exit(1); }
      }
    } else console.log('aktif eğitim yılı kayıtlı değil (varsayılan kullanılır).');
  } catch (e) { console.log('aktif yıl okunamadı:', e.message); }
  await sleep(3000);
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
