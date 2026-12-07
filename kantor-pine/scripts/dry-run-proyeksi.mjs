// Dry-run evaluasi-proyeksi.js memakai snapshot data lokal (app/data/*.json).
// HANYA mencetak keputusan ke konsol — tidak menulis sinyal .sig, tidak membuka
// order, tidak menyentuh kantor.mjs / KPX_Bot.mq5 / panel Proyeksi di app.js.
// Jalankan: node kantor-pine/scripts/dry-run-proyeksi.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from '../app/engine.js';
import { expandMarket } from '../app/data.js';
import { evaluasiProyeksi, formatKeputusan } from '../app/eksekusi-proyeksi.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'data');
const readJson = name => JSON.parse(readFileSync(join(ROOT, name), 'utf8'));

const market = expandMarket(readJson('market.json'));
const calib = readJson('kalibrasi.json');
const kinerja = readJson('kinerja.json');
const news = readJson('berita.json');
const claude = (() => { try { return readJson('analisis-claude.json'); } catch { return null; } })();

const r = analyze({ h1: market.h1, m15: market.m15, daily: market.daily, macro: market.macro, calendar: market.calendar,
  spot: market.h1.at(-1)?.c, now: new Date(), news, claude, calib, kinerja });

// Snapshot statis: harga aktual & candle konfirmasi dari candle M15 terakhir yang tersedia
// (bukan tick live — untuk tick live sungguhan, kirim harga & candle dari Kantor lokal/kantor.mjs
// ke evaluasiProyeksi() tanpa mengubah alur penulisan sinyal yang sudah ada).
const lastM15 = market.m15.at(-1);
const hargaAktual = lastM15?.c ?? r.harga_sekarang;
const candleKonfirmasi = lastM15 ? { open: lastM15.o, close: lastM15.c, high: lastM15.h, low: lastM15.l } : null;

const keputusan = evaluasiProyeksi(r, { hargaAktual, candleKonfirmasi, now: new Date() });
console.log('=== DRY-RUN eksekusi-proyeksi (tidak mengeksekusi order) ===');
console.log(formatKeputusan(keputusan));
