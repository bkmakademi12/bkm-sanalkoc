// BKM Sanal Koç – çok kurumlu otomasyon yürütücüsü.
// Her kurum için (BKM + Platform'daki kurumlar) uygulamayı başsız Chrome'da o kurumun yöneticisiyle açıp
// scripts/bulten.js'i çalıştırır. Kurum yöneticisi bilgileri veritabanından okunur: kurum başına GitHub secret GEREKMEZ.
// Kullanım: node scripts/calistir.js <bulten|hatirlat> [hedef: boş=hepsi | bkm | <kurumId>]
const admin = require('firebase-admin');
const { spawnSync } = require('child_process');
const MOD = process.argv[2] === 'hatirlat' ? 'hatirlat' : 'bulten';
const HEDEF = String(process.argv[3] || '').trim().toLowerCase();
const DBURL = 'https://bkm-sanal-koc-default-rtdb.europe-west1.firebasedatabase.app';
if (!process.env.FIREBASE_SERVICE_ACCOUNT) { console.error('FIREBASE_SERVICE_ACCOUNT secret tanımlı değil.'); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)), databaseURL: DBURL });
const db = admin.database();

async function yonetici(onek) {
  const uv = (await db.ref(onek + 'usersData').once('value')).val();
  const list = (Array.isArray(uv) ? uv : Object.values(uv || {})).filter(Boolean);
  const me = list.find((x) => x.role === 'admin' && String(x.username).trim().toLowerCase() === 'admin');
  if (!me) return null;
  const ov = (await db.ref(onek + 'passwordOverrides/' + encodeURIComponent(me.username)).once('value')).val();
  return { user: me.username, pass: ov && ov.password ? String(ov.password) : String(me.password || '') };
}
(async () => {
  const hedefler = [];
  if (!HEDEF || HEDEF === 'bkm') {
    if (process.env.BKM_USER && process.env.BKM_PASS) hedefler.push({ ad: 'bkm', user: process.env.BKM_USER, pass: process.env.BKM_PASS, kurum: process.env.BKM_KURUM || '' });
    else { const y = await yonetici(''); if (y) hedefler.push({ ad: 'bkm', user: y.user, pass: y.pass, kurum: process.env.BKM_KURUM || '' }); else console.log('[bkm] yönetici bulunamadı, atlandı.'); }
  }
  const orgs = (await db.ref('orgDir').once('value')).val() || {};
  for (const id of Object.keys(orgs)) {
    if (HEDEF && HEDEF !== id) continue;
    const y = await yonetici('t/' + id + '/');
    const kod = ((orgs[id].subeler || [])[0] || {}).kod || '';
    if (!y || !y.pass || !kod) { console.log('[' + id + '] yönetici/kurum kodu bulunamadı, atlandı.'); continue; }
    hedefler.push({ ad: id, user: y.user, pass: y.pass, kurum: kod });
  }
  console.log('Hedef kurumlar:', hedefler.map((h) => h.ad).join(', ') || '(yok)', '· mod:', MOD);
  let hata = 0;
  for (const h of hedefler) {
    console.log('\n===== ' + h.ad + ' =====');
    const args = ['scripts/bulten.js']; if (MOD === 'hatirlat') args.push('hatirlat');
    const r = spawnSync('node', args, { stdio: 'inherit', timeout: 9 * 60 * 1000, env: Object.assign({}, process.env, { BKM_USER: h.user, BKM_PASS: h.pass, BKM_KURUM: h.kurum, FIREBASE_SERVICE_ACCOUNT: '' }) });
    if (r.status !== 0) { hata++; console.error('[' + h.ad + '] başarısız (çıkış kodu ' + r.status + ').'); }
  }
  await admin.app().delete();
  if (hata) { console.error('\n' + hata + ' kurumda hata oluştu.'); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
