// =====================================================================
//  Eksekusi Proyeksi — evaluator keputusan Auto Bot XAUUSD (DRY-RUN)
//  Membaca tabel Proyeksi (r.proyeksi, hasil analyze() di engine.js: Waktu
//  Tarik = r.basis.time, Patokan Awal = r.basis.price, horizon +5 mnt..+24
//  jam, Jalur = p.harga, Rentang 80% = p.bawah..p.atas) + harga & candle
//  aktual, lalu mengevaluasi sinyal secara konservatif: anti entry buta
//  (wajib ada konfirmasi reaksi harga di zona) dan anti tektokan berantai
//  (setiap evaluasi dinilai ulang dari awal, dibatasi max posisi & cooldown).
//
//  DRY-RUN SAJA: modul ini tidak menulis sinyal .sig, tidak memanggil order
//  apa pun, dan tidak mengubah kantor.mjs / KPX_Bot.mq5 / panel Proyeksi di
//  app.js & index.html. Pemanggil (lihat scripts/dry-run-proyeksi.mjs) yang
//  menyimpan `state` (posisi terbuka, waktu tutup terakhir) antar-evaluasi.
// =====================================================================
import { wib, hzLabel } from './exporters.js';

// Horizon jangka pendek-menengah: dipantau untuk zona entry terdekat.
// Horizon lebih panjang (lihat HZ di engine.js) hanya konteks arah/lebar rentang,
// bukan pemicu entry agresif.
export const HORIZON_PENDEK = [5, 15, 30, 60, 120];

const DEFAULT_CFG = {
  validitasJam: 24,      // proyeksi berlaku 24 jam sejak Waktu Tarik
  bufferAtrMult: 0.1,    // buffer zona reaksi = 10% ATR H1 (toleransi spread/noise)
  bufferSlAtrMult: 0.5,  // jarak tambahan SL di luar zona reaksi
  maksPosisi: 1,
  jedaMenit: 30,         // cooldown setelah posisi ditutup
};

// Baris horizon pendek-menengah pertama yang belum lewat; bila semua sudah
// lewat, horizon terpanjang dipakai sebagai konteks saja (pendek:false).
function pilihBarisHorizon(proyeksi, menitBerjalan) {
  const pendek = proyeksi.filter(p => HORIZON_PENDEK.includes(p.menit)).sort((a, b) => a.menit - b.menit);
  const aktif = pendek.find(p => p.menit >= menitBerjalan);
  if (aktif) return { row: aktif, pendek: true };
  const panjang = [...proyeksi].sort((a, b) => a.menit - b.menit).at(-1);
  return panjang ? { row: panjang, pendek: false } : null;
}

// Konfirmasi reaksi dari candle terakhir yang sudah closed: rejection + momentum
// balik arah — semangat sama dengan Confirmed() di KPX_Bot.mq5.
function konfirmasiReaksi(arah, candle, lo, hi) {
  if (!candle) return false;
  const { open: o, close: c, low: l, high: h } = candle;
  if (!(o > 0 && c > 0)) return false;
  return arah === 'BUY' ? (l <= hi && c > o && c >= lo) : (h >= lo && c < o && c <= hi);
}

/**
 * @param {object} r hasil analyze() dari engine.js
 * @param {object} opts
 * @param {number} opts.hargaAktual harga tick/bid-ask terkini
 * @param {{open:number,close:number,high:number,low:number}} [opts.candleKonfirmasi] candle terakhir closed
 * @param {Date} [opts.now]
 * @param {{posisiTerbuka?:number, waktuTutupTerakhir?:string|Date}} [opts.state] dikelola pemanggil antar-evaluasi
 */
export function evaluasiProyeksi(r, { hargaAktual, candleKonfirmasi = null, now = new Date(), state = {}, cfg = {} } = {}) {
  const C = { ...DEFAULT_CFG, ...cfg };
  const dasar = { keputusan: 'HOLD_NO_TRADE', waktu_evaluasi_wib: wib(now), horizon_aktif: null, acuan: null, rencana: null };

  const waktuTarik = new Date(r?.basis?.time);
  if (!r?.proyeksi?.length || Number.isNaN(+waktuTarik)) return { ...dasar, alasan: 'Tabel proyeksi tidak tersedia.' };
  if (now < waktuTarik) return { ...dasar, alasan: 'Waktu evaluasi sebelum Waktu Tarik proyeksi.' };
  const jamBerjalan = (now - waktuTarik) / 3_600_000;
  if (jamBerjalan > C.validitasJam) return { ...dasar, alasan: `Proyeksi kedaluwarsa (${jamBerjalan.toFixed(1)} jam sejak Waktu Tarik).` };
  if (r.mode === 'akhir-pekan') return { ...dasar, alasan: 'Pasar tutup — tidak ada entry baru.' };
  if (r.kualitas?.basi === 2 || !Number.isFinite(hargaAktual)) return { ...dasar, alasan: 'Data harga tidak tersedia / basi — HOLD.' };

  const pilih = pilihBarisHorizon(r.proyeksi, jamBerjalan * 60);
  if (!pilih) return { ...dasar, alasan: 'Tidak ada baris horizon yang cocok.' };
  const { row, pendek } = pilih;
  const horizon_aktif = { menit: row.menit, label: `+${hzLabel(row.menit)}` };
  const atrH = +r.statistik?.atrH1 || 0;
  const buffer = +Math.max(atrH * C.bufferAtrMult, 0).toFixed(2);
  const batasBawah = +(row.bawah - buffer).toFixed(2), batasAtas = +(row.atas + buffer).toFixed(2);
  const acuan = { waktu_tarik_wib: wib(waktuTarik), patokan_awal: r.basis.price, jalur: row.harga, batas_bawah: batasBawah, batas_atas: batasAtas, buffer };

  if (!pendek) return { ...dasar, horizon_aktif, acuan, alasan: 'Semua horizon jangka pendek-menengah sudah lewat; horizon panjang hanya konteks arah/lebar, bukan pemicu entry.' };

  // anti tektokan berantai: batas posisi & cooldown dicek ulang di setiap evaluasi
  if ((state.posisiTerbuka || 0) >= C.maksPosisi) return { ...dasar, horizon_aktif, acuan, alasan: `Posisi terbuka sudah mencapai batas (${C.maksPosisi}).` };
  if (state.waktuTutupTerakhir) {
    const menitSejakTutup = (now - new Date(state.waktuTutupTerakhir)) / 60000;
    if (menitSejakTutup < C.jedaMenit) return { ...dasar, horizon_aktif, acuan, alasan: `Cooldown: ${Math.ceil(C.jedaMenit - menitSejakTutup)} menit lagi sebelum entry baru dievaluasi.` };
  }

  const dekatBawah = hargaAktual <= batasBawah + buffer, dekatAtas = hargaAktual >= batasAtas - buffer;
  if (!dekatBawah && !dekatAtas) return { ...dasar, horizon_aktif, acuan, alasan: 'Harga di luar zona reaksi (Rentang 80% + buffer) — tunggu.' };
  const arah = dekatBawah && !dekatAtas ? 'BUY' : dekatAtas && !dekatBawah ? 'SELL' : null;
  if (!arah) return { ...dasar, horizon_aktif, acuan, alasan: 'Zona bawah & atas tumpang tindih (rentang sempit) — tunggu konfirmasi lebih jelas.' };

  if (!konfirmasiReaksi(arah, candleKonfirmasi, row.bawah, row.atas)) {
    return { ...dasar, keputusan: 'WAIT_ZONE', horizon_aktif, acuan, alasan: `Harga menguji Batas ${arah === 'BUY' ? 'Bawah' : 'Atas'}, menunggu candle konfirmasi reaksi.` };
  }

  const slExtra = atrH * C.bufferSlAtrMult;
  const sl = +(arah === 'BUY' ? batasBawah - slExtra : batasAtas + slExtra).toFixed(2);
  const tp = +row.harga;
  const rrOk = arah === 'BUY' ? (tp > hargaAktual && sl < hargaAktual) : (tp < hargaAktual && sl > hargaAktual);
  if (!rrOk) return { ...dasar, keputusan: 'WAIT_ZONE', horizon_aktif, acuan, alasan: 'Jalur proyeksi tidak memberi target yang masuk akal dari harga saat ini — tunggu.' };

  return { keputusan: arah === 'BUY' ? 'ENTER_BUY' : 'ENTER_SELL', waktu_evaluasi_wib: wib(now), horizon_aktif, acuan, rencana: { entry: hargaAktual, sl, tp },
    alasan: `Konfirmasi reaksi candle di Batas ${arah === 'BUY' ? 'Bawah' : 'Atas'} horizon ${horizon_aktif.label}; proyeksi masih berlaku (${jamBerjalan.toFixed(1)} jam sejak Waktu Tarik).` };
}

export function formatKeputusan(d) {
  const L = [`Keputusan: ${d.keputusan}`, `Waktu Evaluasi (WIB): ${d.waktu_evaluasi_wib}${d.horizon_aktif ? ` — Horizon aktif: ${d.horizon_aktif.label}` : ''}`];
  if (d.acuan) L.push(`Level Acuan: Patokan Awal ${d.acuan.patokan_awal} · Jalur ${d.acuan.jalur} · Rentang 80% ${d.acuan.batas_bawah}–${d.acuan.batas_atas} (buffer ±${d.acuan.buffer})`);
  if (d.rencana) L.push(`Rencana Eksekusi: Entry ${d.rencana.entry} · SL ${d.rencana.sl} · TP ${d.rencana.tp}`);
  L.push(`Alasan: ${d.alasan}`);
  return L.join('\n');
}
