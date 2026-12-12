/**
 * ALMAR IQ — pemeriksa API key (single provider)
 * ------------------------------------------------------------------
 * Hanya menguji SATU sumber: Experiential Labs.
 *
 * Jalankan:  node check-keys.js      (atau: npm run check)
 *
 * Yang dilakukan:
 *   1. Cari key di .env / environment (EXPERIENTIAL_API_KEY)
 *   2. Cek bentuk key-nya (harus xpl_...)
 *   3. GET /v1/models  → key valid? katalog bisa dibaca?
 *   4. Kirim satu permintaan kecil ke beberapa model inti
 *
 * Key TIDAK pernah dicetak utuh — hanya 4 huruf terakhir.
 * File ini tidak mengubah apa pun. Aman dijalankan berkali-kali.
 */
import OpenAI from "openai";
import fs from "node:fs";

/* ---------- 1. baca .env sederhana (sama seperti server.js) ---------- */
function muatEnv(path = ".env") {
  const hasil = {};
  if (!fs.existsSync(path)) return hasil;
  for (const baris of fs.readFileSync(path, "utf8").split("\n")) {
    const t = baris.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i < 0) continue;
    const nama = t.slice(0, i).trim();
    let nilai = t.slice(i + 1).trim();
    const komentar = nilai.search(/\s#/);
    if (komentar >= 0) nilai = nilai.slice(0, komentar).trim();
    nilai = nilai.replace(/^["']|["']$/g, "");
    if (nama) hasil[nama] = nilai;
  }
  return hasil;
}

const envFile = muatEnv();
const ENV_KEY = "EXPERIENTIAL_API_KEY";
const BASE_URL = process.env.EXPERIENTIAL_BASE_URL || "https://api.experientiallabs.ai/v1";

const ambilKey = () => (process.env[ENV_KEY] || envFile[ENV_KEY] || "").trim();
const K = ambilKey();

const topeng = (v) => (v ? `${v.slice(0, 4)}…${v.slice(-4)}` : "(kosong)");
const garis = (c = "─") => console.log("  " + c.repeat(70));

console.log("\n  ALMAR IQ — PEMERIKSA API KEY");
console.log(`  Provider : Experiential Labs`);
console.log(`  Base URL : ${BASE_URL}`);
garis();

/* ---------- 2. cek keberadaan & bentuk key ---------- */
if (!K) {
  console.log(`  ❌ ${ENV_KEY} tidak ditemukan.\n`);
  console.log("  Cara isi:");
  console.log("    1. Buat key di https://platform.experientiallabs.ai/settings/api-keys");
  console.log("    2. Di folder ini buat file bernama  .env  (tanpa .example)");
  console.log(`    3. Isi satu baris:  ${ENV_KEY}=xpl_...`);
  console.log("    4. Jalankan lagi:  npm run check\n");
  process.exitCode = 1;
} else if (!/^xpl_[a-z0-9]{20,}$/i.test(K)) {
  console.log(`  ⚠️  Key terbaca (${topeng(K)}) tapi bentuknya tidak seperti key Experiential.`);
  console.log("      Key yang benar: xpl_ diikuti 40 huruf/angka. Tetap saya coba, siapa tahu.\n");
} else {
  console.log(`  ✅ Key ditemukan: ${topeng(K)}\n`);
}

/* ---------- 3. uji key + katalog ---------- */
const client = new OpenAI({ baseURL: BASE_URL, apiKey: K || "kosong", timeout: 45_000, maxRetries: 0 });

let katalogAda = null;
if (K) {
  process.stdout.write("  [1/2] Membaca katalog model … ");
  const mulai = Date.now();
  try {
    const r = await client.models.list();
    const jumlah = r?.data?.length || 0;
    katalogAda = jumlah > 0;
    console.log(`✅ ${jumlah} model terbaca (${Date.now() - mulai}ms)`);
  } catch (e) {
    const s = e?.status;
    if (s === 401 || s === 403) {
      console.log("❌ key DITOLAK (401/403)");
      console.log("\n  → Key salah, sudah dicabut, atau salah salin.");
      console.log("    Buat yang baru: https://platform.experientiallabs.ai/settings/api-keys\n");
      process.exitCode = 1;
    } else if (s === 429) {
      console.log("⚠️  limit sesaat (429) — key kemungkinan VALID");
      katalogAda = true;
    } else {
      const pesan = (e?.message || String(e)).slice(0, 90);
      console.log(`❌ ${s ? "HTTP " + s : "gagal"} — ${pesan}`);
      console.log("\n  → Kalau pesannya 'Connection error' / ENOTFOUND: internet/DSN lu bermasalah,");
      console.log("    bukan key-nya. Cek koneksi lalu ulangi.\n");
      process.exitCode = 1;
    }
  }
}

/* ---------- 4. uji model inti ---------- */
const UJI = [
  { model: "deepseek-v4.1-flash", label: "gratis core · tercepat" },
  { model: "gpt-6-luna", label: "gratis core" },
  { model: "claude-haiku-5.5", label: "100% off" },
  { model: "deepseek-v4.1-flash-1017", label: "gratis · 7922 tok/s" },
  { model: "qwen3.8-27b", label: "100% off" },
];

const hasil = [];
if (K && katalogAda !== false) {
  process.stdout.write("  [2/2] Menguji model …\n");
  for (const u of UJI) {
    process.stdout.write(`        ${u.model.padEnd(26)}`);
    const mulai = Date.now();
    try {
      const r = await client.chat.completions.create({
        model: u.model,
        messages: [{ role: "user", content: "balas satu kata: siap" }],
        max_tokens: 20,
        temperature: 0,
      });
      const teks = (r?.choices?.[0]?.message?.content || "").trim();
      const ms = Date.now() - mulai;
      if (!teks) {
        console.log(`⚠️  ${(ms / 1000).toFixed(1)}s  HTTP 200 tapi jawaban kosong`);
        hasil.push({ ...u, status: "kosong" });
      } else {
        console.log(`✅  ${(ms / 1000).toFixed(1)}s  "${teks.slice(0, 22)}"`);
        hasil.push({ ...u, status: "hidup" });
      }
    } catch (e) {
      const s = e?.status;
      const ms = Date.now() - mulai;
      let ket = s ? `HTTP ${s}` : "connection error";
      if (s === 404) ket = "404 · slug tidak ada di katalog";
      else if (s === 402) ket = "402 · butuh kredit";
      else if (s === 429) ket = "429 · limit sesaat";
      console.log(`❌  ${(ms / 1000).toFixed(1)}s  ${ket}`);
      hasil.push({ ...u, status: ket });
    }
  }
}

/* ---------- 5. ringkasan ---------- */
if (K) {
  garis();
  const hidup = hasil.filter((h) => h.status === "hidup");
  if (hidup.length) {
    console.log(`  ✅ ${hidup.length}/${hasil.length} model menjawab. Setup siap dipakai.`);
    console.log(`     Jalankan:  npm start   →  http://localhost:3000`);
  } else if (hasil.length) {
    console.log("  ❌ Tidak ada model yang menjawab.");
    console.log("     Kalau semuanya 401 → key salah. Kalau 402 → kredit habis.");
    console.log("     Kalau 'connection error' → jaringan lu yang bermasalah, bukan key.");
    process.exitCode = 1;
  }
  console.log("");
}
