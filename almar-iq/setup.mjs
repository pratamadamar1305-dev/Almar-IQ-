#!/usr/bin/env node
/**
 * ALMAR IQ — pemasang API key
 * ------------------------------------------------------------------
 * Jalankan:  npm run setup
 *
 * Yang dilakukan:
 *   1. Tanya provider mana yang dipakai (atau langsung ketik nama)
 *   2. Minta key lu (input disembunyikan — tidak muncul di layar,
 *      tidak masuk riwayat terminal, tidak dicatat ke file mana pun)
 *   3. Cek bentuknya sesuai provider
 *   4. Tulis ke .env  dengan izin file 600 (hanya kamu yang bisa baca)
 *   5. Pastikan .env ada di .gitignore
 *   6. Tawarkan langsung tes koneksi
 *
 * Key TIDAK PERNAH dicetak. Yang ditampilkan hanya 4 huruf terakhir.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { spawnSync } from "node:child_process";
import { PROVIDERS, PROVIDER_DEFAULT, resolveProvider } from "./providers.mjs";
import { muatEnv } from "./env.mjs";

const ENV_PATH = path.resolve(".env");
muatEnv();

const warna = {
  h: (s) => `\x1b[1m${s}\x1b[0m`,
  hijau: (s) => `\x1b[32m${s}\x1b[0m`,
  merah: (s) => `\x1b[31m${s}\x1b[0m`,
  kuning: (s) => `\x1b[33m${s}\x1b[0m`,
  redup: (s) => `\x1b[2m${s}\x1b[0m`,
};

const topeng = (v) => (v.length <= 8 ? "(pendek)" : `${v.slice(0, 4)}…${v.slice(-4)}`);

/* ---------- pembaca baris bersama ----------
 * Kalau dijalankan lewat pipe (echo "1\nkey\n" | npm run setup),
 * satu chunk bisa berisi banyak baris sekaligus. Readline biasa akan
 * membuang sisanya, jadi baris diantrekan di sini.
 */
const antrian = [];
const penunggu = [];
let rl = null;

function pembaca() {
  if (rl || process.stdin.isTTY) return;
  rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (l) => {
    if (penunggu.length) penunggu.shift()(String(l));
    else antrian.push(String(l));
  });
  rl.on("close", () => {
    while (penunggu.length) penunggu.shift()("");
  });
}

function barisBerikut() {
  pembaca();
  if (antrian.length) return Promise.resolve(antrian.shift());
  if (rl && rl.closed) return Promise.resolve("");
  return new Promise((r) => penunggu.push(r));
}

/* ---------- input tersembunyi ---------- */
function tanyaTersembunyi(prompt) {
  // bukan terminal (pipe) → baca baris biasa, tidak perlu raw mode
  if (!process.stdin.isTTY) {
    process.stdout.write(prompt);
    return barisBerikut().then((v) => {
      process.stdout.write("\n");
      return v.trim();
    });
  }

  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let buf = "";

    const bersihkan = () => {
      stdin.removeListener("data", padaData);
      stdin.setRawMode(false);
      stdin.pause();
    };

    const padaData = (ch) => {
      if (ch === "\u0003") {
        bersihkan();
        process.stdout.write("\n");
        process.exit(130);
      }
      if (ch === "\r" || ch === "\n") {
        bersihkan();
        process.stdout.write("\n");
        return resolve(buf.trim());
      }
      if (ch === "\u007f" || ch === "\b") {
        if (buf.length) {
          buf = buf.slice(0, -1);
          process.stdout.write("\b \b");
        }
        return;
      }
      if (ch === "\u001b") return; // abaikan escape
      buf += ch;
      process.stdout.write("•");
    };

    stdin.on("data", padaData);
  });
}

/* ---------- input biasa ---------- */
async function tanyaBiasa(prompt, bawaan = "") {
  process.stdout.write(prompt);
  if (process.stdin.isTTY) {
    // di terminal: readline memberi echo + tombol panah normal
    const satu = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const v = await new Promise((r) => {
      satu.once("line", r);
      satu.once("close", () => r(""));
    });
    satu.close();
    return String(v === undefined || v === "" ? bawaan : v).trim().toLowerCase();
  }
  const v = await barisBerikut();
  return String(v === "" ? bawaan : v).trim().toLowerCase();
}

/* ---------- tulis .env tanpa merusak baris lain ---------- */
function tulisEnv(pasangan) {
  let baris = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, "utf8").split("\n") : [];
  let sudahJudul = baris.some((b) => /^#\s*ALMAR IQ — pengaturan provider/.test(b));

  for (const [nama, nilai] of Object.entries(pasangan)) {
    const baru = `${nama}=${nilai}`;
    const pola = new RegExp(`^\\s*(export\\s+)?${nama}\\s*=`);
    let ketemu = false;
    baris = baris.map((b) => {
      if (pola.test(b)) {
        ketemu = true;
        return baru;
      }
      return b;
    });
    if (!ketemu) {
      if (!sudahJudul) {
        if (baris.length && baris[baris.length - 1].trim() !== "") baris.push("");
        baris.push("# ALMAR IQ — pengaturan provider");
        baris.push("# File ini JANGAN di-commit. Sudah ada di .gitignore.");
        sudahJudul = true;
      }
      // sisipkan sebelum baris kosong di ujung, biar tetap rapi
      let ujung = baris.length;
      while (ujung > 0 && baris[ujung - 1].trim() === "") ujung--;
      baris.splice(ujung, 0, baru);
    }
  }

  // rapikan baris kosong beruntun
  const rapi = [];
  for (const b of baris) {
    if (b.trim() === "" && rapi.length && rapi[rapi.length - 1].trim() === "") continue;
    rapi.push(b);
  }
  while (rapi.length && rapi[rapi.length - 1].trim() === "") rapi.pop();
  rapi.push("");

  fs.writeFileSync(ENV_PATH, rapi.join("\n"), { mode: 0o600 });
  try {
    fs.chmodSync(ENV_PATH, 0o600);
  } catch {
    /* Windows tidak punya chmod — abaikan */
  }
}

/* ---------- pastikan .env di-ignore git ---------- */
function pastikanDiabaikan() {
  const gi = path.resolve(".gitignore");
  if (!fs.existsSync(gi)) {
    fs.writeFileSync(gi, ".env\n.env.local\n.env.*.local\nnode_modules/\n");
    return "dibuat";
  }
  const isi = fs.readFileSync(gi, "utf8");
  const tercakup = /^\s*\.env\s*$/m.test(isi) || /^\s*\.env\*?\s*$/m.test(isi);
  if (tercakup) return "sudah";
  fs.appendFileSync(gi, "\n# rahasia — jangan pernah di-commit\n.env\n.env.local\n");
  return "ditambahkan";
}

/* ---------- jalan ---------- */
console.log("");
console.log(warna.h("  ALMAR IQ — pemasang API key"));
console.log(warna.redup("  satu key untuk seluruh lineup · pilih provider sendiri"));
console.log(warna.redup("  " + "─".repeat(64)));
console.log("");

/* sudah ada provider aktif? */
const ada = muatEnv();
let idAktif = null;
try {
  idAktif = resolveProvider(process.env);
} catch {
  idAktif = PROVIDER_DEFAULT;
}
const P = PROVIDERS[idAktif] || PROVIDERS[PROVIDER_DEFAULT];
const keyLama = (ada[P.env] || "").trim();

if (keyLama) {
  console.log(warna.kuning(`  .env sudah berisi key ${P.label} (${topeng(keyLama)}).`));
  const ganti = await tanyaBiasa("  Ganti? (y/N) ");
  if (ganti !== "y" && ganti !== "ya") {
    console.log(warna.redup("\n  Dibatalkan. Tidak ada yang diubah.\n"));
    process.exit(0);
  }
  console.log("");
}

/* ---------- pilih provider ---------- */
console.log("  Pilih provider:");
const urut = Object.keys(PROVIDERS);
urut.forEach((id, i) => {
  const p = PROVIDERS[id];
  const tanda = id === idAktif ? warna.hijau(" ← aktif") : "";
  console.log(`   ${i + 1}. ${p.label}${tanda}`);
  console.log(warna.redup(`      ${p.baseURL}`));
  console.log(warna.redup(`      ${p.catatan}`));
});

const jawab = await tanyaBiasa(`\n  Nomor (1-${urut.length}, Enter = ${PROVIDERS[idAktif].label}): `);
let pilih = idAktif;
if (jawab) {
  const nomor = Number(jawab);
  if (Number.isInteger(nomor) && nomor >= 1 && nomor <= urut.length) pilih = urut[nomor - 1];
  else if (PROVIDERS[jawab]) pilih = jawab;
  else {
    console.log(warna.merah(`\n  ❌ "${jawab}" tidak dikenal. Dibatalkan.\n`));
    process.exit(1);
  }
}
const Q = PROVIDERS[pilih];

console.log("");
console.log(warna.redup(`  Provider terpilih: ${Q.label}`));
console.log(warna.redup(`  Ambil key di: ${Q.daftar || "dashboard provider"}`));
if (pilih === "freellmapi") {
  console.log(warna.redup("  Catatan: freeLLMAPI harus jalan (127.0.0.1:3001) saat tes."));
} else if (pilih === "kilo") {
  console.log(warna.redup("  Catatan: Kilo punya model gratis yang bisa dipakai TANPA key."));
} else if (pilih === "vercel") {
  console.log(warna.redup("  Catatan: Vercel wajib daftar kartu ($5 kredit/bulan)."));
}
console.log("");

/* ---------- key ---------- */
let k = await tanyaTersembunyi("  Tempel key (tidak muncul di layar, Enter kosong = batal): ");

if (!k && Q.bolehTanpaKey && pilih === "kilo") {
  k = "tanpa-key";
  console.log(warna.kuning("\n  ℹ️  Lanjut tanpa key (mode anonim Kilo)."));
}

if (!k) {
  console.log(warna.merah("\n  ❌ Tidak ada key yang dimasukkan. Dibatalkan.\n"));
  process.exit(1);
}

/* validasi bentuk */
if (Q.polaKey && !Q.polaKey.test(k)) {
  console.log(
    warna.kuning(`\n  ⚠️  Bentuk key tidak seperti ${Q.label} (${topeng(k)}, ${k.length} karakter).`),
  );
  console.log(warna.redup(`      Yang diharapkan: ${Q.contohKey || "(lihat dashboard)"}.`));
  const lanjut = await tanyaBiasa("      Tetap simpan? (y/N) ");
  if (lanjut !== "y" && lanjut !== "ya") {
    console.log(warna.redup("\n  Dibatalkan. Tidak ada yang diubah.\n"));
    process.exit(1);
  }
}

/* ---------- simpan ---------- */
const tulis = { [Q.env]: k };
if (pilih !== PROVIDER_DEFAULT) tulis.PROVIDER = pilih;
tulisEnv(tulis);

console.log(warna.hijau(`\n  ✅ Key disimpan: ${topeng(k)}`));
console.log(warna.redup(`     File    : ${ENV_PATH}`));
console.log(warna.redup("     Izin    : 600 (hanya kamu yang bisa membaca)"));
console.log(warna.redup(`     Provider: ${Q.label}  →  PROVIDER=${pilih}`));

const statusGi = pastikanDiabaikan();
console.log(
  warna.redup(`     .gitignore: ${statusGi === "sudah" ? "sudah melindungi .env" : statusGi + " ke .gitignore"}`),
);

/* cek kalau .env ternyata sudah terlanjur dilacak git */
const cekGit = spawnSync("git", ["ls-files", "--error-unmatch", ".env"], { stdio: "ignore" });
if (cekGit.status === 0) {
  console.log(warna.merah("\n  ⚠️  PERHATIAN: .env ternyata sudah dilacak git!"));
  console.log("      Jalankan ini sekarang:");
  console.log(warna.h("        git rm --cached .env"));
  console.log(warna.redup("      Lalu kalau sudah pernah di-commit, ganti key-nya (anggap bocor)."));
}

console.log("");
const tes = await tanyaBiasa("  Tes key sekarang? (Y/n) ", "y");
if (tes === "" || tes === "y" || tes === "ya") {
  console.log("");
  const hasil = spawnSync(process.execPath, ["check-keys.js"], { stdio: "inherit" });
  console.log("");
  if (hasil.status === 0) {
    console.log(warna.hijau("  Siap dipakai → " + warna.h("npm start")));
  } else {
    console.log(warna.kuning("  Key tersimpan, tapi tes belum lolos. Lihat pesan di atas."));
    console.log(warna.redup("  Ganti provider kapan saja: npm run setup"));
  }
  console.log("");
} else {
  console.log(warna.redup("\n  Key tersimpan. Jalankan kapan saja: npm run check\n"));
}
