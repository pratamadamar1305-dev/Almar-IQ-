/**
 * Pembaca .env sederhana — tanpa dependency.
 * Dipakai bersama oleh server.js, setup.mjs, check-keys.js, models.mjs.
 *
 * Node tidak memuat .env sendiri. Tanpa ini, key yang ditaruh di .env
 * tidak akan terbaca dan server terlihat "belum diisi".
 */
import fs from "node:fs";

export function muatEnv(path = ".env", { timpa = false } = {}) {
  if (!fs.existsSync(path)) return {};
  const hasil = {};

  for (const baris of fs.readFileSync(path, "utf8").split("\n")) {
    const t = baris.trim();
    if (!t || t.startsWith("#")) continue;

    const i = t.indexOf("=");
    if (i < 0) continue;

    const nama = t.slice(0, i).replace(/^export\s+/, "").trim();
    let nilai = t.slice(i + 1).trim();

    // buang komentar di ujung nilai:  KEY=abc   # catatan
    const komentar = nilai.search(/\s#/);
    if (komentar >= 0) nilai = nilai.slice(0, komentar).trim();

    // buang kutip pembungkus
    nilai = nilai.replace(/^["']|["']$/g, "");

    if (!nama) continue;
    hasil[nama] = nilai;
    if (timpa || !(nama in process.env)) process.env[nama] = nilai;
  }

  return hasil;
}
