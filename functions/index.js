// BKM Sanal Koç - Cloud Functions girişi
Object.assign(exports, require('./sifre'));
Object.assign(exports, require('./personel'));
Object.assign(exports, require('./ogrenci'));
const pl = require('./platform'); exports.platform = pl.platform;
