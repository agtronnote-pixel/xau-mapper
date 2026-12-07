// Uji evaluasiProyeksi() dengan data sintetis (tanpa jaringan).
import { evaluasiProyeksi } from '../app/eksekusi-proyeksi.js';
import assert from 'node:assert/strict';

const TARIK = new Date('2026-12-07T00:00:00Z');
const P0 = 4000, ATR = 10;
const proyeksi = [5, 15, 30, 60, 120, 240, 480, 720, 1440].map(menit => {
  const lebar = ATR * (0.3 + menit / 240);           // rentang melebar seiring waktu
  return { menit, harga: P0, bawah: +(P0 - lebar).toFixed(2), atas: +(P0 + lebar).toFixed(2), kalibrasi: false };
});
const baseR = { basis: { time: TARIK.toISOString(), price: P0 }, proyeksi, statistik: { atrH1: ATR }, mode: 'live', kualitas: { basi: 0 } };
const row60 = proyeksi.find(p => p.menit === 60);
const T = (menit) => new Date(TARIK.getTime() + menit * 60000);

// 1) sebelum Waktu Tarik -> HOLD
assert.equal(evaluasiProyeksi(baseR, { hargaAktual: P0, now: new Date(TARIK.getTime() - 60000) }).keputusan, 'HOLD_NO_TRADE');

// 2) proyeksi kedaluwarsa (>24 jam) -> HOLD
assert.equal(evaluasiProyeksi(baseR, { hargaAktual: P0, now: T(25 * 60) }).keputusan, 'HOLD_NO_TRADE');

// 3) pasar tutup -> HOLD
assert.equal(evaluasiProyeksi({ ...baseR, mode: 'akhir-pekan' }, { hargaAktual: P0, now: T(10) }).keputusan, 'HOLD_NO_TRADE');

// 4) data basi -> HOLD
assert.equal(evaluasiProyeksi({ ...baseR, kualitas: { basi: 2 } }, { hargaAktual: P0, now: T(10) }).keputusan, 'HOLD_NO_TRADE');

// 5) harga di tengah rentang -> HOLD (bukan WAIT_ZONE, belum menyentuh batas)
assert.equal(evaluasiProyeksi(baseR, { hargaAktual: P0, now: T(10) }).keputusan, 'HOLD_NO_TRADE');

// 6) harga di batas bawah TANPA candle konfirmasi -> WAIT_ZONE, bukan entry buta
const d6 = evaluasiProyeksi(baseR, { hargaAktual: row60.bawah, now: T(45) });
assert.equal(d6.keputusan, 'WAIT_ZONE');
assert.equal(d6.horizon_aktif.menit, 60);

// 7) harga di batas bawah + candle rejection naik -> ENTER_BUY dengan SL di luar zona & TP = Jalur
const candleNaik = { open: row60.bawah + 1, close: row60.bawah + 3, low: row60.bawah - 2, high: row60.bawah + 3 };
const d7 = evaluasiProyeksi(baseR, { hargaAktual: row60.bawah, candleKonfirmasi: candleNaik, now: T(45) });
assert.equal(d7.keputusan, 'ENTER_BUY');
assert.ok(d7.rencana.sl < d7.rencana.entry && d7.rencana.entry < d7.rencana.tp, 'SL < entry < TP untuk BUY');

// 8) harga di batas atas + candle rejection turun -> ENTER_SELL
const candleTurun = { open: row60.atas - 1, close: row60.atas - 3, high: row60.atas + 2, low: row60.atas - 3 };
const d8 = evaluasiProyeksi(baseR, { hargaAktual: row60.atas, candleKonfirmasi: candleTurun, now: T(45) });
assert.equal(d8.keputusan, 'ENTER_SELL');
assert.ok(d8.rencana.sl > d8.rencana.entry && d8.rencana.entry > d8.rencana.tp, 'SL > entry > TP untuk SELL');

// 9) anti tektokan: posisi sudah maksimal -> HOLD walau sinyal sama dengan (7)
const d9 = evaluasiProyeksi(baseR, { hargaAktual: row60.bawah, candleKonfirmasi: candleNaik, now: T(45), state: { posisiTerbuka: 1 } });
assert.equal(d9.keputusan, 'HOLD_NO_TRADE');

// 10) anti tektokan: cooldown setelah posisi ditutup -> HOLD walau sinyal sama dengan (7)
const d10 = evaluasiProyeksi(baseR, { hargaAktual: row60.bawah, candleKonfirmasi: candleNaik, now: T(45),
  state: { waktuTutupTerakhir: new Date(T(45).getTime() - 5 * 60000) } });
assert.equal(d10.keputusan, 'HOLD_NO_TRADE');

// 11) semua horizon pendek-menengah sudah lewat (>120 mnt) -> tidak entry walau ada "sinyal", hanya konteks
const d11 = evaluasiProyeksi(baseR, { hargaAktual: P0, candleKonfirmasi: candleNaik, now: T(200) });
assert.equal(d11.keputusan, 'HOLD_NO_TRADE');
assert.equal(d11.horizon_aktif.menit, 1440);

console.log('test-eksekusi-proyeksi: semua lolos (11 skenario)');
