#!/usr/bin/env node
/**
 * ALMAR IQ — lihat model yang SEBENARNYA tersedia di provider aktif.
 *
 * Jalankan:  npm run models
 *
 * Kenapa perlu: lineup di providers.mjs bisa basi kalau provider
 * mengganti nama model. Perintah ini membaca langsung dari /v1/models
 * provider-nya, lalu memberi tahu slug mana di lineup yang tidak ada.
 */
import OpenAI from "openai";
import { providerConfig } from "./providers.mjs";
import { muatEnv } from "./env.mjs";

muatEnv();
const P = providerConfig();

const garis = (c = "─") => console.log("  " + c.repeat(70));

console.log("\n  ALMAR IQ — katalog model provider");
console.log(`  Provider : ${P.label} [${P.id}]`);
console.log(`  Base URL : ${P.baseURL}`);
garis();

if (!P.key && !P.bolehTanpaKey) {
  console.log(`  ❌ ${P.env} belum diisi.\n`);
  console.log(`  Isi key-nya dulu:  npm run setup`);
  console.log(`  Atau pilih provider lain:  PROVIDER=<id> npm run models`);
  console.log(`  Pilihan: experiential, freellmapi, openrouter, kilo, vercel\n`);
  process.exit(1);
}

const client = new OpenAI({
  baseURL: P.baseURL,
  apiKey: P.key || "tanpa-key",
  timeout: 30_000,
  maxRetries: 0,
});

let daftar = [];
try {
  const r = await client.models.list();
  daftar = (r?.data || []).map((m) => m.id).filter(Boolean).sort();
} catch (e) {
  const s = e?.status;
  console.log(`\n  ❌ Gagal membaca katalog${s ? ` (HTTP ${s})` : ""}.`);
  const pesan = (e?.message || String(e)).slice(0, 120);
  console.log(`     ${pesan}\n`);

  if (P.id === "freellmapi") {
    console.log("  Kemungkinan besar freeLLMAPI sedang tidak jalan.");
    console.log("  Di Termux, buka session lain lalu:");
    console.log("    cd ~/freellmapi && npm run dev -w server");
    console.log("  Setelah itu ulangi:  npm run models\n");
  } else if (s === 401 || s === 403) {
    console.log(`  Key ditolak. Buat/periksa di: ${P.daftar || "dashboard provider"}\n`);
  } else if (/ECONNREFUSED|ENOTFOUND|Connection error/i.test(pesan)) {
    console.log("  Tidak bisa menyambung. Untuk provider lokal, pastikan servernya hidup.\n");
  } else {
    console.log("  Coba lagi beberapa saat, atau ganti provider:\n");
    console.log("    PROVIDER=openrouter npm run models\n");
  }
  process.exit(1);
}

console.log(`\n  ✅ ${daftar.length} model tersedia\n`);

// kelompokkan supaya mudah dibaca
const tampil = daftar.slice(0, 120);
for (const id of tampil) console.log("   " + id);
if (daftar.length > tampil.length) {
  console.log(`   … dan ${daftar.length - tampil.length} lagi`);
}

/* ---------- bandingkan dengan lineup di providers.mjs ---------- */
const { buildLineup } = await import("./providers.mjs");
const lineup = buildLineup(P.id);
const set = new Set(daftar);

let hilang = 0;
let ada = 0;
const laporan = [];

for (const pos of lineup) {
  const cocok = [];
  const tidak = [];
  for (const m of pos.models) {
    if (set.has(m.model)) {
      cocok.push(m.model);
      ada++;
    } else {
      tidak.push(m.model);
      hilang++;
    }
  }
  if (tidak.length) laporan.push({ pos: pos.label, cocok, tidak });
}

garis();
if (hilang === 0) {
  console.log(`  ✅ Semua slug di lineup cocok (${ada} model). Lineup siap dipakai.`);
} else {
  console.log(`  ⚠️  ${hilang} slug di lineup TIDAK ada di katalog provider ini:`);
  for (const l of laporan) {
    console.log(`\n   ${l.pos}`);
    console.log(`     ✓ ada   : ${l.cocok.join(", ") || "(kosong)"}`);
    console.log(`     ✗ hilang: ${l.tidak.join(", ")}`);
  }
  console.log("\n  Artinya: slot yang hilang akan di-skip (404) dan server pindah ke");
  console.log("  model berikutnya. Selama ada satu ✓ per posisi, chat tetap jalan.");
  console.log("\n  Kalau mau diperbaiki permanen, edit almar-iq/providers.mjs lalu commit.");
}
console.log("");
