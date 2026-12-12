/**
 * ALMAR IQ — pemeriksa provider
 * ------------------------------------------------------------------
 * Jalankan:  node check-keys.js      (atau: npm run check)
 *
 * Yang dilakukan:
 *   1. Baca .env / environment
 *   2. Tentukan provider yang aktif (PROVIDER=… atau dari bentuk key)
 *   3. GET /v1/models  → key valid? katalog bisa dibaca?
 *   4. Untuk TIAP posisi: coba model 1, kalau gagal coba model 2, dst.
 *      — persis seperti server, jadi hasilnya mewakili pemakaian nyata.
 *   5. Laporan jujur: posisi mana yang benar-benar tidak punya jalan.
 *
 * Key TIDAK pernah dicetak utuh — hanya 4 huruf terakhir.
 * File ini tidak mengubah apa pun. Aman dijalankan berkali-kali.
 */
import OpenAI from "openai";
import { muatEnv } from "./env.mjs";
import { PROVIDERS, providerConfig, buildLineup } from "./providers.mjs";

muatEnv();
const P = providerConfig();

const K = P.key || "";
const topeng = (v) => (v ? `${v.slice(0, 4)}…${v.slice(-4)}` : "(kosong)");
const garis = (c = "─") => console.log("  " + c.repeat(70));
const potong = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

console.log("\n  ALMAR IQ — PEMERIKSA PROVIDER");
console.log(`  Provider : ${P.label}  [${P.id}]`);
console.log(`  Base URL : ${P.baseURL}`);
garis();

/* ---------- 1. keberadaan & bentuk key ---------- */
if (!K && !P.bolehTanpaKey) {
  console.log(`  ❌ ${P.env} tidak ditemukan.\n`);
  console.log("  Cara isi:");
  console.log(`    1. Buat key di ${P.daftar || "dashboard provider"}`);
  console.log("    2. Di folder ini buat file bernama  .env  (tanpa .example)");
  console.log(`    3. Isi satu baris:  ${P.env}=${P.contohKey || "..."}`);
  console.log("    4. Jalankan lagi:  npm run check\n");
  console.log("  Kalau mau pakai provider lain, tambahkan juga:");
  console.log("    PROVIDER=freellmapi   (atau: openrouter, kilo, vercel, experiential)\n");
  process.exit(1);
}

if (!K && P.bolehTanpaKey) {
  console.log(`  ℹ️  Tanpa key — ${P.label} mengizinkan akses anonim.\n`);
} else if (P.polaKey && !P.polaKey.test(K)) {
  console.log(`  ⚠️  Key terbaca (${topeng(K)}) tapi bentuknya tidak seperti key ${P.label}.`);
  console.log(`      Yang diharapkan: ${P.contohKey || "(lihat dashboard)"}. Tetap saya coba.\n`);
} else {
  console.log(`  ✅ Key ditemukan: ${topeng(K)}\n`);
}

/* ---------- 2. klien + katalog ---------- */
const client = new OpenAI({
  baseURL: P.baseURL,
  apiKey: K || "tanpa-key",
  timeout: 45_000,
  maxRetries: 0,
  defaultHeaders: P.extraHeaders || undefined,
});

let katalog = null;
process.stdout.write("  [1/2] Membaca katalog model … ");
const mulai = Date.now();
try {
  const r = await client.models.list();
  const ids = (r?.data || []).map((m) => m.id).filter(Boolean);
  katalog = new Set(ids);
  console.log(`✅ ${ids.length} model (${Date.now() - mulai}ms)`);
} catch (e) {
  const s = e?.status;
  const ms = Date.now() - mulai;
  if (s === 401 || s === 403) {
    console.log(`❌ key DITOLAK (${s}, ${ms}ms)`);
    console.log("\n  → Key salah, sudah dicabut, atau salah salin.");
    console.log(`    Buat yang baru: ${P.daftar || "dashboard provider"}\n`);
    process.exit(1);
  } else if (s === 429) {
    console.log(`⚠️  limit sesaat (429) — key kemungkinan VALID`);
    katalog = new Set();
  } else if (s === 404) {
    console.log(`⚠️  ${P.label} tidak punya /v1/models (404) — lewati, lanjut uji chat`);
    katalog = new Set();
  } else {
    console.log(`❌ ${s ? "HTTP " + s : "gagal"} (${ms}ms)`);
    const pesan = (e?.message || String(e)).slice(0, 100);
    console.log(`\n  ${pesan}`);
    if (/ECONNREFUSED|ENOTFOUND|Connection error|fetch failed/i.test(pesan)) {
      console.log("\n  → Jaringan/alamat salah, BUKAN key.");
      if (P.id === "freellmapi") {
        console.log("    freeLLMAPI belum jalan. Buka session Termux lain:");
        console.log("      cd ~/freellmapi && npm run dev -w server\n");
      } else {
        console.log("    Cek koneksi internet lalu ulangi.\n");
      }
    }
    process.exit(1);
  }
}

/* ---------- 3. LINEUP ADAPTIF dari katalog ---------- */
const ids = katalog && katalog.size ? [...katalog] : null;
const lineup = ids ? buildLineup(P.id, ids) : buildLineup(P.id);

if (ids) {
  console.log(`        lineup disusun dari katalog nyata (${ids.length} id)`);
}

/* ---------- 4. uji dengan cascade, seperti server ---------- */
const BATAS_WAKTU = 40_000; // total, biar tidak menggantung di Termux

async function cobaModel(model, { maksToken = 24 } = {}) {
  const t0 = Date.now();
  try {
    const r = await client.chat.completions.create({
      model,
      messages: [{ role: "user", content: "balas satu kata: siap" }],
      max_tokens: maksToken,
    });
    const teks = (r?.choices?.[0]?.message?.content || "").trim();
    return {
      ok: Boolean(teks),
      ms: Date.now() - t0,
      teks,
      galat: teks ? null : "HTTP 200 tapi jawaban kosong",
    };
  } catch (e) {
    const s = e?.status;
    let ket = s ? `HTTP ${s}` : "connection error";
    if (s === 404) ket = "404 · slug tidak ada";
    else if (s === 402) ket = "402 · butuh kredit";
    else if (s === 429) ket = "429 · limit sesaat";
    else if (s === 503) ket = "503 · upstream mati";
    return { ok: false, ms: Date.now() - t0, teks: "", galat: ket };
  }
}

console.log("  [2/2] Menguji tiap posisi (cascade seperti server)\n");

const mulaiUji = Date.now();
const hasil = [];

for (const pos of lineup) {
  const nama = potong(pos.label, 21).padEnd(23);
  process.stdout.write(`  ${nama}`);

  if (!pos.models.length) {
    console.log("— tidak ada model di katalog");
    hasil.push({ pos: pos.key, label: pos.label, status: "kosong", dipakai: null, dicoba: 0 });
    continue;
  }

  const jejak = [];
  let menang = null;

  for (const m of pos.models) {
    if (Date.now() - mulaiUji > BATAS_WAKTU) {
      jejak.push("berhenti: batas waktu");
      break;
    }
    const h = await cobaModel(m.model);
    if (h.ok) {
      menang = { model: m.model, ms: h.ms, teks: h.teks };
      jejak.push(`${m.model} ✅`);
      break;
    }
    jejak.push(`${m.model} ${h.galat}`);
  }

  if (menang) {
    console.log(`✅  slot ${pos.models.findIndex((x) => x.model === menang.model) + 1}/${pos.models.length}  ${(menang.ms / 1000).toFixed(1)}s`);
    console.log(`  ${" ".repeat(23)}→ ${menang.model} · "${potong(menang.teks, 18)}"`);
    hasil.push({ pos: pos.key, label: pos.label, status: "hidup", dipakai: menang.model, dicoba: jejak.length });
  } else {
    const alasan = jejak[jejak.length - 1] || "tidak dicoba";
    console.log(`❌  semua ${pos.models.length} slot gagal`);
    console.log(`  ${" ".repeat(23)}→ terakhir: ${alasan}`);
    hasil.push({ pos: pos.key, label: pos.label, status: "mati", dipakai: null, dicoba: jejak.length });
  }
}

/* ---------- 5. ringkasan yang jujur ---------- */
garis();
const hidup = hasil.filter((h) => h.status === "hidup");
const mati = hasil.filter((h) => h.status === "mati");
const kosong = hasil.filter((h) => h.status === "kosong");
const total = hasil.length;

const persen = total ? Math.round((hidup.length / total) * 100) : 0;

console.log(`  ${hidup.length}/${total} posisi punya model yang menjawab (${persen}%)`);

if (hidup.length === total) {
  console.log("  ✅ Semua posisi siap. Jalankan:  npm start");
} else if (persen >= 60) {
  console.log("  ⚠️  Sebagian posisi mati, tapi mayoritas jalan.");
  console.log("     Model di posisi mati akan dilewati otomatis oleh server.");
  console.log("     Sisa posisi tetap bisa dipakai lewat posisi 'Pengganti'.");
} else if (hidup.length > 0) {
  console.log("  ⚠️  Baru sebagian kecil yang hidup. Chat tetap bisa, tapi terbatas.");
  console.log("     Coba lagi beberapa menit — 503/429 biasanya sementara.");
} else {
  console.log("  ❌ Tidak ada satu pun model yang menjawab.");
}

if (mati.length) {
  console.log(`\n  Posisi tanpa jalan (${mati.length}):`);
  for (const h of mati) console.log(`    · ${h.label}`);
  console.log("\n  Model di posisi ini gagal semua. Kalau penyebabnya 503/429,");
  console.log("  biasanya pulih sendiri. Kalau 404, lineup perlu disegarkan:");
  console.log("    npm run models");
}
if (kosong.length) {
  console.log(`\n  Posisi kosong di katalog (${kosong.length}):`);
  for (const h of kosong) console.log(`    · ${h.label}`);
}

if (hidup.length) {
  console.log("\n  Jalankan:  npm start   →  http://localhost:3000");
}

/* Kode keluar: 0 kalau minimal satu posisi hidup (server tetap berguna),
 * 1 kalau benar-benar tidak ada yang bisa dipakai. */
console.log("");
process.exitCode = hidup.length > 0 ? 0 : 1;
