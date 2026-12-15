// BKM Sanal Koç - Kuruma özel uygulama simgesi.
// Telefona kurulan uygulamanın simgesi için kurumun logosunu (orgDir/<kurum>/logo) gerçek bir https adresinden sunar.
// Kullanım: https://europe-west1-bkm-sanal-koc.cloudfunctions.net/kurumIkon?o=<kurumId>
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
if (!admin.apps.length) admin.initializeApp();
const REGION = 'europe-west1';
const OREG = /^[a-z0-9]{2,24}$/;

exports.kurumIkon = functions.region(REGION).https.onRequest(async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  const o = String((req.query && req.query.o) || '').trim().toLowerCase();
  if (!OREG.test(o)) { res.status(400).send('kurum'); return; }
  try {
    const logo = (await admin.database().ref('orgDir/' + o + '/logo').once('value')).val();
    if (typeof logo !== 'string' || !logo) { res.status(404).send('yok'); return; }
    const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(logo);
    if (m) {
      const buf = Buffer.from(m[2], 'base64');
      if (!buf.length || buf.length > 2 * 1024 * 1024) { res.status(413).send('boyut'); return; }
      res.set('Content-Type', m[1]); res.set('Cache-Control', 'public, max-age=3600');
      res.status(200).send(buf); return;
    }
    if (/^https:\/\//.test(logo)) { res.set('Cache-Control', 'public, max-age=3600'); res.redirect(302, logo); return; }
    res.status(404).send('yok');
  } catch (e) { res.status(500).send('hata'); }
});
