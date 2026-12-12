#!/usr/bin/env node
/**
 * ALMAR IQ — pemasang API key
 * ------------------------------------------------------------------
 * Jalankan:  npm run setup
 *
 * Yang dilakukan:
 *   1. Minta key lu (input disembunyikan — tidak muncul di layar,
 *      tidak masuk riwayat terminal, tidak dicatat ke file mana pun)
 *   2. Cek bentuknya (xpl_ + 40 huruf/angka)
 *   3. Tulis ke .env  dengan izin file 600 (hanya kamu yang bisa baca)
 *   4. Pastikan .env ada di .gitignore
 *   5. Tawarkan langsung tes koneksi
 *
 * Key TIDAK PERNAH dicetak. Yang ditampilkan hanya 4 huruf terakhir.
 * Skrip ini jalan di komputer kamu sendiri — tidak ada yang dikirim
 * ke mana pun selain ke api.experientiallabs.ai saat tes.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { spawnSync } from "node:child_process";

const ENV_PATH = path.resolve(".env");
const NAMA_KEY = "EXPERIENTIAL_API_KEY";

const warna = {
  h: (s) => `\x1b[1m${s}\x1b[0m`,
  hijau: (s) => `\x1b[32m${s}\x1b[0m`,
  merah: (s) => `\x1b[31m${s}\x1b[0m`,
  kuning: (s) => `\x1b[33m${s}\x1b[0m`,
  redup: (s) => `\x1b[2m${s}\x1b[0m`,
};

const topeng = (v) => (v.length <= 8 ? "(pendek)" : `${v.slice(0, 4)}…${v.slice(-4)}`);

/* ---------- input tersembunyi ---------- */
function tanyaTersembunyi(prompt) {
  return new Promise((resolve) => {
    // kalau dijalankan lewat pipe (bukan terminal), baca baris biasa
    if (!process.stdin.isTTY) {
      const rl = readline.createInterface({ input: process.stdin });
      let selesai = false;
      const beres = (v) => {
        if (selesai) return;
        selesai = true;
        try {
          rl.close();
        } catch {
          /* sudah tertutup */
        }
        resolve(String(v || "").trim());
      };
      rl.once("line", beres);
      rl.once("close", () => beres(""));
      return;
    }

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
        // Ctrl+C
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

function tanyaBiasa(prompt, bawaan = "") {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    let sudah = false;
    const selesai = (v) => {
      if (sudah) return;
      sudah = true;
      try {
        rl.close();
      } catch {
        /* sudah tertutup */
      }
      resolve(String(v).trim().toLowerCase());
    };
    rl.question(prompt, (jawab) => selesai(jawab === undefined ? bawaan : jawab));
    // input habis (mis. dijalankan lewat pipe) → pakai jawaban bawaan
    rl.once("close", () => selesai(bawaan));
  });
}

/* ---------- tulis .env tanpa merusak baris lain ---------- */
function tulisEnv(nilai) {
  let baris = [];
  if (fs.existsSync(ENV_PATH)) {
    baris = fs.readFileSync(ENV_PATH, "utf8").split("\n");
  }

  const baru = `${NAMA_KEY}=${nilai}`;
  let ketemu = false;
  baris = baris.map((b) => {
    if (/^\s*(export\s+)?EXPERIENTIAL_API_KEY\s*=/.test(b)) {
      ketemu = true;
      return baru;
    }
    return b;
  });
  if (!ketemu) {
    if (baris.length && baris[baris.length - 1].trim() !== "") baris.push("");
    baris.push("# ALMAR IQ — satu key, satu provider (Experiential Labs)");
    baris.push("# File ini JANGAN di-commit. Sudah ada di .gitignore.");
    baris.push(baru);
    baris.push("");
  }

  fs.writeFileSync(ENV_PATH, baris.join("\n"), { mode: 0o600 });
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
console.log(warna.redup("  Provider: Experiential Labs · satu key untuk 1.200+ model"));
console.log(warna.redup("  " + "─".repeat(64)));

if (fs.existsSync(ENV_PATH)) {
  const isi = fs.readFileSync(ENV_PATH, "utf8");
  const ada = isi.match(/^\s*(?:export\s+)?EXPERIENTIAL_API_KEY\s*=\s*(.*)$/m);
  if (ada && ada[1].trim()) {
    console.log(warna.kuning(`  .env sudah ada dan berisi key (${topeng(ada[1].trim())}).`));
    const ganti = await tanyaBiasa("  Ganti dengan key baru? (y/N) ");
    if (ganti !== "y" && ganti !== "ya") {
      console.log(warna.redup("\n  Dibatalkan. Tidak ada yang diubah.\n"));
      process.exit(0);
    }
  }
}

console.log("");
console.log("  Belum punya key?");
console.log(warna.redup("    1. Buka https://platform.experientiallabs.ai/access  (daftar, bisa Google/GitHub)"));
console.log(warna.redup("    2. Buat key di https://platform.experientiallabs.ai/settings/api-keys"));
console.log(warna.redup("    3. Key-nya HANYA TAMPIL SEKALI — langsung salin saat itu"));
console.log("");
console.log(warna.redup("  Catatan: model gratis core butuh verifikasi kartu ($1 hold, dilepas otomatis)."));
console.log("");

const k = await tanyaTersembunyi("  Tempel key di sini (tidak akan muncul di layar): ");

if (!k) {
  console.log(warna.merah("\n  ❌ Tidak ada key yang dimasukkan. Dibatalkan.\n"));
  process.exit(1);
}

/* validasi bentuk */
if (!/^xpl_[a-f0-9]{40}$/i.test(k)) {
  console.log(warna.kuning(`\n  ⚠️  Bentuk key tidak persis seperti seharusnya (${topeng(k)}, ${k.length} karakter).`));
  console.log(warna.redup("      Yang benar: xpl_ diikuti 40 huruf/angka. Mungkin ada spasi atau terpotong."));
  const lanjut = await tanyaBiasa("      Tetap simpan? (y/N) ");
  if (lanjut !== "y" && lanjut !== "ya") {
    console.log(warna.redup("\n  Dibatalkan. Tidak ada yang diubah.\n"));
    process.exit(1);
  }
}

tulisEnv(k);
console.log(warna.hijau(`\n  ✅ Key disimpan: ${topeng(k)}`));
console.log(warna.redup(`     File: ${ENV_PATH}`));
console.log(warna.redup("     Izin file: 600 (hanya kamu yang bisa membaca)"));

const statusGi = pastikanDiabaikan();
console.log(
  warna.redup(`     .gitignore: ${statusGi === "sudah" ? "sudah melindungi .env" : statusGi + " ke .gitignore"}`)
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
  }
  console.log("");
} else {
  console.log(warna.redup("\n  Key tersimpan. Jalankan kapan saja: npm run check\n"));
}
