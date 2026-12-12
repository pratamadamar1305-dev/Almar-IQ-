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

/* ---------- katalog mentah: tandai yang bukan model chat ---------- */
const BUKAN_CHAT =
  /(embed|whisper|rerank|moderation|text-to-speech|tts-1|dall-e|stable-diffusion|flux-|sd[-_]?xl|whisper-)/i;
const buang = daftar.filter((id) => BUKAN_CHAT.test(id));
if (buang.length) {
  console.log(`\n  ℹ️  ${buang.length} id dilewati karena bukan model chat:`);
  console.log(`     ${buang.join(", ")}`);
}

/* ---------- bandingkan dengan lineup ADAPTIF ---------- */
const { buildLineup, pilihModel } = await import("./providers.mjs");
const lineup = buildLineup(P.id, daftar);
const set = new Set(daftar);

let totalSlot = 0;
let hilang = 0;
const kosong = [];

for (const pos of lineup) {
  totalSlot += pos.models.length;
  if (!pos.models.length) kosong.push(pos.label);
  for (const m of pos.models) if (!set.has(m.model)) hilang++;
}

garis();
console.log(`  Lineup adaptif: ${totalSlot} slot dari ${daftar.length} model di katalog`);
if (kosong.length) {
  console.log(`  ⚠️  ${kosong.length} posisi tidak punya model yang cocok:`);
  for (const k of kosong) console.log(`     · ${k}`);
} else {
  console.log("  ✅ Semua 11 posisi terisi dari katalog nyata.");
}
if (hilang) console.log(`  ⚠️  ${hilang} slot merujuk id yang tidak ada (seharusnya 0).`);

console.log("\n  Susunan per posisi:");
for (const pos of lineup) {
  console.log(`\n   ${pos.label}`);
  if (!pos.models.length) {
    console.log("     (kosong)");
    continue;
  }
  pos.models.forEach((m, i) => {
    const tanda = set.has(m.model) ? "✓" : "✗";
    console.log(`     ${tanda} ${i + 1}. ${m.model}`);
  });
}

console.log("\n  Model yang gagal dipilih (tidak cocok pola apa pun):");
const terpakai = new Set(lineup.flatMap((p) => p.models.map((m) => m.model)));
const sisa = daftar.filter((id) => !terpakai.has(id)).slice(0, 12);
if (!sisa.length) console.log("     (tidak ada — semua terpakai)");
else {
  for (const id of sisa) console.log(`     · ${id}`);
  if (daftar.length - terpakai.size > sisa.length) {
    console.log(`     … dan ${daftar.length - terpakai.size - sisa.length} lagi`);
  }
}
console.log("");
