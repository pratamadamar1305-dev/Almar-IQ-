/**
 * ALMAR IQ — pemeriksa provider
 * ------------------------------------------------------------------
 * Jalankan:  node check-keys.js      (atau: npm run check)
 *
 * Yang dilakukan:
 *   1. Baca .env / environment
 *   2. Tentukan provider yang aktif (PROVIDER=… atau dari bentuk key)
 *   3. GET /v1/models  → key valid? katalog bisa dibaca?
 *   4. Kirim satu permintaan kecil ke model per posisi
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

/* ---------- 2. uji katalog ---------- */
const client = new OpenAI({
  baseURL: P.baseURL,
  apiKey: K || "tanpa-key",
  timeout: 45_000,
  maxRetries: 0,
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

/* ---------- 3. uji satu model terbaik per posisi ---------- */
const lineup = buildLineup(P.id);
let teruji = 0;
const hasil = [];

for (const pos of lineup) {
  // pilih model pertama yang ada di katalog; kalau katalog kosong, coba yang pertama
  let pilih = pos.models[0]?.model;
  if (katalog && katalog.size) {
    const ada = pos.models.find((m) => katalog.has(m.model));
    pilih = ada?.model;
    if (!pilih) {
      console.log(`  [2/2] ${pos.label} — tidak ada satu pun slug-nya di katalog (404)`);
      hasil.push({ pos: pos.label, model: pos.models[0]?.model, status: "404" });
      continue;
    }
  }
  if (!pilih) continue;

  const label = pos.label.length > 20 ? pos.label.slice(0, 19) + "…" : pos.label;
  process.stdout.write(`  [2/2] ${label.padEnd(21)}${pilih.padEnd(28)}`);
  const t0 = Date.now();
  try {
    const r = await client.chat.completions.create({
      model: pilih,
      messages: [{ role: "user", content: "balas satu kata: siap" }],
      max_tokens: 20,
    });
    const teks = (r?.choices?.[0]?.message?.content || "").trim();
    const ms = Date.now() - t0;
    if (!teks) {
      console.log(`⚠️  ${(ms / 1000).toFixed(1)}s  HTTP 200 tapi kosong`);
      hasil.push({ pos: pos.label, model: pilih, status: "kosong" });
    } else {
      console.log(`✅  ${(ms / 1000).toFixed(1)}s  "${teks.slice(0, 20)}"`);
      hasil.push({ pos: pos.label, model: pilih, status: "hidup" });
    }
  } catch (e) {
    const s = e?.status;
    const ms = Date.now() - t0;
    let ket = s ? `HTTP ${s}` : "connection error";
    if (s === 404) ket = "404 · slug tidak ada";
    else if (s === 402) ket = "402 · butuh kredit";
    else if (s === 429) ket = "429 · limit sesaat";
    console.log(`❌  ${(ms / 1000).toFixed(1)}s  ${ket}`);
    hasil.push({ pos: pos.label, model: pilih, status: ket });
  }
  teruji++;
}

/* ---------- 4. ringkasan ---------- */
garis();
const hidup = hasil.filter((h) => h.status === "hidup");
const kredit = hasil.filter((h) => /402/.test(h.status));
const hilang = hasil.filter((h) => /404/.test(h.status));

if (hidup.length) {
  console.log(`  ✅ ${hidup.length}/${hasil.length} posisi menjawab. Setup siap dipakai.`);
  console.log("     Jalankan:  npm start   →  http://localhost:3000");
} else if (kredit.length === hasil.length && hasil.length) {
  console.log("  ❌ Semua model menolak karena kredit/billing (402).");
  console.log(`     Ini BUKAN key salah. Provider: ${P.label}.`);
  console.log(`     → ${P.catatan || "Periksa saldo/kartu di dashboard provider."}`);
  process.exitCode = 1;
} else if (hilang.length === hasil.length && hasil.length) {
  console.log("  ❌ Semua slug model tidak ada di provider ini (404).");
  console.log("     Lineup di providers.mjs tidak cocok. Lihat id yang benar:");
  console.log("       npm run models");
  process.exitCode = 1;
} else if (hasil.length) {
  console.log("  ❌ Tidak ada model yang menjawab.");
  console.log("     401 → key salah · 402 → kredit · 429 → limit");
  console.log("     'connection error' → jaringan/alamat, bukan key.");
  process.exitCode = 1;
}

if (!teruji) console.log("  ⚠️  Tidak ada model yang bisa diuji (lineup kosong untuk provider ini).");
console.log("");
