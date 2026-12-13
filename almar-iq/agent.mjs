/* ============================================================
 * ALMAR IQ — AGENT RUNTIME v2
 * ------------------------------------------------------------
 * Bedanya dengan v1: ini meniru cara kerja agent sungguhan,
 * bukan cuma "panggil model sekali, jalankan satu alat".
 *
 *   1. RENCANA     model menulis daftar langkah di awal, lalu
 *                  menandai selesai satu-satu. Kamu melihat
 *                  progresnya, bukan kotak hitam.
 *   2. MULTI-AKSI  satu balasan boleh berisi beberapa aksi;
 *                  aksi baca boleh jalan paralel.
 *   3. KONTEKS     file yang kamu sebut di tugas dibaca lebih dulu
 *                  supaya model tidak menebak isi file.
 *   4. CHECKPOINT  setiap file disalin sebelum diubah, jadi semua
 *                  perubahan bisa dibatalkan sekaligus.
 *   5. VERIFIKASI  setelah selesai, file .js/.mjs dicek sintaksnya
 *                  otomatis dan hasilnya dilaporkan.
 *   6. STREAMING   teks model dikirim per potongan, jadi kamu lihat
 *                  dia sedang berpikir, bukan menunggu kosong.
 *
 * Semua jalan di mesin sendiri. Tidak ada koneksi ke Notion,
 * Dropbox, GitHub, atau layanan lain. Tidak menulis ke /tmp.
 * ============================================================ */

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

/* ------------------------------------------------------------
 * 0 · batas
 * ------------------------------------------------------------ */
export const BATAS = {
  fileMaks: 500,
  isiFileMaks: 200_000,
  tulisMaks: 400_000,
  keluaranMaks: 6_000,
  langkahMaks: 16,
  aksiPerBalasan: 4,
  checkpointMaks: 24,
  izinTungguMs: 120_000,
  konteksOtomatis: 3,
  konteksByte: 12_000,
};

const LEWATI_FOLDER = new Set([
  "node_modules", ".git", ".cache", ".npm", ".local", "dist", "build",
  "out", "coverage", ".next", ".nuxt", ".venv", "__pycache__", ".turbo",
  "vendor", "target", ".idea", ".vscode", "storage", ".arena",
]);

const TERLARANG = [
  /(^|\/)\.env(\.|$)/i,
  /\.pem$/i, /\.key$/i, /\.p12$/i, /\.pfx$/i, /\.keystore$/i,
  /(^|\/)id_(rsa|ed25519|ecdsa|dsa)(\.|$)/i,
  /(^|\/)\.git\//i,
  /(^|\/)\.netrc$/i,
  /(^|\/)credentials(\.|$)/i,
  /(^|\/)\.ssh\//i,
  /\.sqlite3?$/i, /\.db$/i,
];

const terlarang = (p) => TERLARANG.some((r) => r.test(String(p).replace(/\\/g, "/")));

const PERINTAH_BERBAHAYA = [
  /\brm\s+(-[a-z]*\s+)*\/(\s|$)/,
  /\brm\s+-[a-z]*r[a-z]*\s+(~|\$HOME)(\/|\s|$)/i,
  /:\(\)\s*\{.*\|.*\};:/,
  /\bmkfs(\.|\s)/, /\bdd\s+if=.*of=\/dev\//,
  /\bshutdown\b|\breboot\b|\bpoweroff\b/,
  /\bchmod\s+-R\s+777\s+\//,
  /\bcurl[^|]*\|\s*(ba|z|k)?sh\b/,
  /\bwget[^|]*\|\s*(ba|z|k)?sh\b/,
  /\bsudo\b/,
  />\s*\/dev\/sd[a-z]/,
];

const potong = (s, n = BATAS.keluaranMaks) => {
  const t = String(s ?? "");
  return t.length <= n ? t : t.slice(0, n) + `\n… (dipotong ${t.length - n} karakter)`;
};

/* ------------------------------------------------------------
 * 1 · alat baca
 * ------------------------------------------------------------ */

function amankan(akar, p) {
  const bersih = String(p || "").trim().replace(/^\.\//, "");
  if (!bersih) throw new Error("path kosong");
  if (bersih.includes("\0")) throw new Error("path tidak valid");
  if (terlarang(bersih)) {
    throw new Error(`"${bersih}" dilindungi (rahasia/data), tidak bisa diakses agent`);
  }
  const penuh = path.resolve(akar, bersih);
  const akarNyata = fs.existsSync(akar) ? fs.realpathSync(akar) : akar;
  const rel = path.relative(akarNyata, penuh);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`"${bersih}" di luar folder kerja, ditolak`);
  }
  if (terlarang(penuh)) throw new Error("path dilindungi, tidak bisa diakses agent");
  return penuh;
}

/* Memo survei: dipanggil tiap langkah agent dan tiap /api/models.
 * 500 file × statSync tiap kali terasa di Termux. Kunci: akar +
 * mtime folder, jadi tetap segar kalau ada file baru. */
const memoServei = new Map();

export function surveiProyek(akar) {
  let mtime = 0;
  try { mtime = fs.statSync(akar).mtimeMs; } catch {}
  const kunci = akar + "|" + mtime;
  const memo = memoServei.get(kunci);
  if (memo && Date.now() - memo.at < 30_000) return memo.hasil;

  const hasil = surveiAsli(akar);
  if (memoServei.size > 8) memoServei.clear();
  memoServei.set(kunci, { at: Date.now(), hasil });
  return hasil;
}

function surveiAsli(akar) {
  const hasil = [];
  let jumlah = 0;

  const jalan = (folder, kedalaman) => {
    if (kedalaman > 5 || jumlah >= BATAS.fileMaks) return;
    let isi;
    try {
      isi = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    isi.sort((a, b) =>
      a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1
    );
    for (const f of isi) {
      if (jumlah >= BATAS.fileMaks) return;
      if (f.name.startsWith(".") && f.name !== ".env.example") continue;
      const penuh = path.join(folder, f.name);
      const rel = path.relative(akar, penuh).replace(/\\/g, "/");
      if (f.isDirectory()) {
        if (LEWATI_FOLDER.has(f.name)) continue;
        jalan(penuh, kedalaman + 1);
        continue;
      }
      if (!f.isFile() || terlarang(rel)) continue;
      let ukuran = 0;
      try {
        ukuran = fs.statSync(penuh).size;
      } catch {
        continue;
      }
      hasil.push({ path: rel, bytes: ukuran });
      jumlah++;
    }
  };

  if (fs.existsSync(akar)) jalan(akar, 0);
  return hasil;
}

function barisBerkas(penuh, from, to) {
  const isi = fs.readFileSync(penuh, "utf8");
  const baris = isi.split("\n");
  const mulai = Math.max(1, Number(from) || 1);
  const akhir = Math.min(baris.length, Number(to) || mulai + 399);
  return {
    total: baris.length,
    dari: mulai,
    sampai: akhir,
    teks: baris
      .slice(mulai - 1, akhir)
      .map((b, i) => String(mulai + i).padStart(5) + "│ " + b)
      .join("\n"),
  };
}

/* `hanya` dulu dideklarasikan tapi tidak pernah dipakai — sekarang
 * benar-benar menyaring path (mis. hanya: "\.js$"). */
function cariDiProyek(akar, pola, { maks = 40, hanya } = {}) {
  let re;
  try {
    re = new RegExp(pola, "i");
  } catch {
    re = new RegExp(pola.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  }
  let saring = null;
  if (hanya) {
    try {
      saring = new RegExp(String(hanya), "i");
    } catch {
      saring = null;
    }
  }

  const file = surveiProyek(akar).filter(
    (f) => f.bytes < BATAS.isiFileMaks && (!saring || saring.test(f.path))
  );
  const temuan = [];

  for (const f of file) {
    if (temuan.length >= maks) break;
    let isi;
    try {
      isi = fs.readFileSync(path.join(akar, f.path), "utf8");
    } catch {
      continue;
    }
    if (isi.includes("\0")) continue;
    const baris = isi.split("\n");
    for (let i = 0; i < baris.length; i++) {
      if (re.test(baris[i])) {
        temuan.push(`${f.path}:${i + 1}: ${baris[i].trim().slice(0, 200)}`);
        if (temuan.length >= maks) break;
      }
    }
  }
  return temuan;
}

function daftarFolder(akar, p) {
  const penuh = amankan(akar, p || ".");
  if (!fs.existsSync(penuh)) throw new Error(`folder tidak ada: ${p}`);
  if (!fs.statSync(penuh).isDirectory()) throw new Error(`${p} bukan folder`);
  const isi = fs
    .readdirSync(penuh, { withFileTypes: true })
    .sort((x, y) =>
      x.isDirectory() === y.isDirectory() ? x.name.localeCompare(y.name) : x.isDirectory() ? -1 : 1
    )
    .map((f) => {
      if (f.isDirectory()) return f.name + "/";
      try {
        return f.name + " (" + fs.statSync(path.join(penuh, f.name)).size + "B)";
      } catch {
        return f.name;
      }
    })
    .filter((n) => !terlarang(n));
  return isi.length ? isi.join("  ") : "(folder kosong)";
}

export function jalankanPerintah(akar, perintah, timeoutMs = 60_000, signal) {
  const cmd = String(perintah || "").trim();
  if (!cmd) throw new Error("perintah kosong");
  if (cmd.length > 2000) throw new Error("perintah terlalu panjang");
  for (const r of PERINTAH_BERBAHAYA) {
    if (r.test(cmd)) throw new Error("perintah ditolak: pola berbahaya (" + r.source.slice(0, 40) + "…)");
  }
  if (/(^|\s|\/)tmp(\/|\s|$)/.test(cmd)) {
    throw new Error("jangan pakai /tmp — Termux tidak punya /tmp. Pakai ./sementara/ di dalam proyek.");
  }

  return new Promise((resolve) => {
    const mulai = Date.now();
    let keluar = "";
    let sudahPotong = false;
    let selesai = false;
    /* detached=true → anak jadi pemimpin process group, sehingga
     * membunuhnya berarti membunuh SEMUA keturunannya. Tanpa ini,
     * `sh -c "sleep 5"` tetap hidup walau sh-nya sudah dibunuh. */
    const anak = spawn("sh", ["-c", cmd], {
      cwd: akar,
      env: { ...process.env, ALMAR_AGENT: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });

    const bunuhPohon = () => {
      try {
        process.kill(-anak.pid, "SIGKILL"); // seluruh grup
      } catch {
        try { anak.kill("SIGKILL"); } catch {}
      }
    };

    const tulis = (d) => {
      if (sudahPotong) return;
      keluar += d.toString();
      if (keluar.length > BATAS.keluaranMaks * 3) {
        keluar = keluar.slice(0, BATAS.keluaranMaks * 3);
        sudahPotong = true;
      }
    };
    anak.stdout.on("data", tulis);
    anak.stderr.on("data", tulis);

    const bunuh = setTimeout(bunuhPohon, Math.min(Number(timeoutMs) || 60_000, 180_000));

    /* Pengguna menekan Hentikan → proses anak JANGAN dibiarkan hidup.
     * v1 melupakan ini, jadi `npm test` bisa jalan terus di latar. */
    const onAbort = () => bunuhPohon();
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener?.("abort", onAbort, { once: true });
    }

    const beres = (kode, teks) => {
      if (selesai) return;
      selesai = true;
      clearTimeout(bunuh);
      signal?.removeEventListener?.("abort", onAbort);
      resolve({ kode, keluaran: potong(teks), ms: Date.now() - mulai, dibatalkan: Boolean(signal?.aborted) });
    };

    anak.on("error", (e) => beres(-1, "gagal menjalankan perintah: " + e.message));
    anak.on("close", (kode) => {
      /* Kalau dibatalkan, jangan laporkan sebagai kegagalan biasa:
       * model akan mengira perintahnya salah, padahal cuma dihentikan. */
      if (signal?.aborted) return beres(-2, "dihentikan pengguna");
      beres(kode ?? -1, keluar.trim() || "(tidak ada keluaran)");
    });
  });
}

/* ------------------------------------------------------------
 * 2 · diff sederhana (untuk laporan perubahan)
 * ------------------------------------------------------------ */
export function diffRingkas(lama, baru, maks = 26) {
  const a = String(lama ?? "").split("\n");
  const b = String(baru ?? "").split("\n");
  const out = [];
  const n = Math.max(a.length, b.length);
  let tampil = 0;

  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) continue;
    if (a[i] !== undefined && b[i] === undefined) {
      if (tampil++ < maks) out.push("- " + a[i].slice(0, 160));
    } else if (a[i] === undefined) {
      if (tampil++ < maks) out.push("+ " + b[i].slice(0, 160));
    } else {
      if (tampil++ < maks) out.push("- " + a[i].slice(0, 160));
      if (tampil++ < maks) out.push("+ " + b[i].slice(0, 160));
    }
  }
  if (tampil > maks) out.push(`… ${tampil - maks} baris lain berubah`);
  return out.join("\n");
}

/* ------------------------------------------------------------
 * 3 · protokol
 * ------------------------------------------------------------ */

const PROTOKOL = `Kamu adalah AGENT yang mengerjakan tugas pada proyek NYATA di mesin pengguna.

SATU LANGKAH = SATU BALASAN. Balasanmu HANYA berisi satu atau beberapa blok aksi:

\`\`\`aksi
{"tool":"baca","path":"server.js","from":1,"to":80}
\`\`\`

Boleh menaruh sampai ${BATAS.aksiPerBalasan} blok aksi sekaligus, tapi hanya untuk alat BACA
(baca, cari, daftar) yang boleh dijalankan bersamaan. tulis/ubah/jalan harus sendiri-sendiri.

ALAT YANG ADA

  rencana  {"tool":"rencana","langkah":["baca server.js","temukan bug","perbaiki","verifikasi"]}
           WAJIB dipakai di balasan PERTAMA. 2–6 langkah, kalimat pendek.
  selesai  {"tool":"rencana","selesai":2}      → tandai langkah ke-2 tuntas
  rencana  {"tool":"rencana","catatan":"menemukan 2 bug di parser"}

  baca     {"tool":"baca","path":"…","from":1,"to":200}
  cari     {"tool":"cari","pola":"regex","hanya":"\\\\.js$","maks":40}
  daftar   {"tool":"daftar","path":"."}

  tulis    {"tool":"tulis","path":"…","isi":"isi lengkap file"}      BUTUH IZIN
  ubah     {"tool":"ubah","path":"…","cari":"teks persis","ganti":"teks baru"}  BUTUH IZIN
  jalan    {"tool":"jalan","perintah":"npm test","timeoutMs":60000} BUTUH IZIN

  jawab    {"tool":"jawab","ringkasan":"apa yang berubah, apa yang belum"}

ATURAN
- Balasan pertama WAJIB berisi rencana. Jangan langsung mengubah file.
- Baca dulu, baru ubah. Jangan menebak isi file.
- Satu perubahan kecil per langkah. Ikuti gaya kode yang sudah ada.
- Kalau alat gagal, baca pesan galatnya dan perbaiki caranya — jangan ulangi perintah identik.
- Sebelum menulis file baru, pastikan file itu belum ada (pakai daftar/cari).
- Jangan pernah menyentuh .env, kunci, atau menulis ke /tmp.
- Jangan mengarang hasil. Kalau tidak bisa, katakan di jawab.
- Bahasa Indonesia.`;

function systemPrompt(akar, berkas, konteks) {
  const daftar = berkas
    .slice(0, 140)
    .map((f) => `  ${f.path} (${f.bytes}B)`)
    .join("\n");
  return `${PROTOKOL}

FOLDER KERJA: ${akar}
Total file: ${berkas.length}

Isi proyek:
${daftar || "  (kosong)"}${konteks ? "\n\n" + konteks : ""}`;
}

/* Ambil SEMUA blok aksi. v1 hanya mengambil blok pertama, sehingga
 * model yang mengirim dua aksi (mis. baca + cari) kehilangan yang kedua. */
export function bacaAksi(teks) {
  const t = String(teks || "");
  const hasil = [];

  const blok = [...t.matchAll(/```(?:aksi|action|tool)?\s*\n([\s\S]*?)```/gi)].map((m) => m[1]);

  /* kalau tidak ada blok berpagar, cari objek JSON telanjang */
  if (!blok.length) {
    const telanjang = t.match(/\{[\s\S]*\}/);
    if (telanjang) blok.push(telanjang[0]);
  }

  for (const b of blok) {
    const awal = b.indexOf("{");
    if (awal < 0) continue;
    let dalam = 0;
    let akhir = -1;
    let dalamTeks = false;
    let escape = false;
    for (let i = awal; i < b.length; i++) {
      const c = b[i];
      if (escape) { escape = false; continue; }
      if (c === "\\") { escape = true; continue; }
      if (c === '"') { dalamTeks = !dalamTeks; continue; }
      if (dalamTeks) continue;
      if (c === "{") dalam++;
      else if (c === "}") { dalam--; if (dalam === 0) { akhir = i; break; } }
    }
    if (akhir < 0) continue;
    try {
      const o = JSON.parse(b.slice(awal, akhir + 1));
      if (o && typeof o === "object" && o.tool) hasil.push(o);
    } catch {
      /* blok bukan JSON — abaikan, jangan hentikan sisanya */
    }
  }
  return hasil;
}

/* ------------------------------------------------------------
 * 4 · bantu: konteks otomatis
 * ------------------------------------------------------------ */

/** File yang disebut di tugas dibaca lebih dulu. Read-only, tanpa izin —
 *  ini yang membuat agent tidak menebak isi file. */
function konteksOtomatis(akar, tugas, berkas) {
  const disebut = new Set();
  const kandidat = String(tugas).match(/[\w@./-]+\.[a-z]{1,5}\b/gi) || [];

  for (const k of kandidat) {
    const bersih = k.replace(/^@/, "").replace(/^\.\//, "");
    const cocok = berkas.find((f) => f.path === bersih) ||
      berkas.find((f) => f.path.endsWith("/" + bersih)) ||
      berkas.find((f) => f.path.split("/").pop() === bersih.split("/").pop());
    if (cocok && !terlarang(cocok.path) && cocok.bytes < BATAS.konteksByte) disebut.add(cocok.path);
    if (disebut.size >= BATAS.konteksOtomatis) break;
  }

  if (!disebut.size) return "";
  const bagian = [];
  for (const p of disebut) {
    try {
      const b = barisBerkas(path.join(akar, p), 1, 220);
      bagian.push(`# ${p} — ${b.sampai}/${b.total} baris pertama\n${b.teks}`);
    } catch {}
  }
  return bagian.length
    ? "ISI FILE YANG DISEBUT PENGGUNA (sudah dibacakan, jangan minta lagi):\n" + bagian.join("\n\n")
    : "";
}

/* ------------------------------------------------------------
 * 5 · loop agent
 * ------------------------------------------------------------ */

async function mintaIzin(sesi, permintaan) {
  if (sesi.izin === "auto") return { setuju: true, oleh: "otomatis" };
  if (sesi.izin === "baca") {
    return { setuju: false, oleh: "kebijakan", alasan: "Mode baca-saja aktif." };
  }
  if (typeof sesi.tanyaIzin !== "function") {
    return { setuju: false, oleh: "sistem", alasan: "Tidak ada jalur izin; perubahan ditolak." };
  }
  return sesi.tanyaIzin(permintaan);
}

/** Verifikasi sintaks untuk file yang berubah. Aman & deterministik:
 *  hanya memeriksa, tidak menjalankan isi file. */
async function verifikasi(akar, berubah, signal) {
  const hasil = [];
  for (const f of berubah) {
    if (!/\.(m?js|cjs)$/i.test(f.path)) continue;
    if (!fs.existsSync(path.join(akar, f.path))) continue;
    try {
      const r = await jalankanPerintah(akar, `node --check ${JSON.stringify(f.path)}`, 20_000, signal);
      hasil.push({ path: f.path, ok: r.kode === 0, pesan: r.kode === 0 ? "sintaks ok" : potong(r.keluaran, 600) });
    } catch (e) {
      hasil.push({ path: f.path, ok: false, pesan: e?.message || String(e) });
    }
  }
  return hasil;
}

export async function jalankanAgent(o) {
  const akar = path.resolve(o.akar || process.cwd());
  const maksLangkah = Math.min(Number(o.maksLangkah) || 10, BATAS.langkahMaks);
  const izin = ["auto", "baca"].includes(o.izin) ? o.izin : "ask";
  const kirim = o.kirim || (() => {});
  const signal = o.signal;
  const berhenti = () => Boolean(signal?.aborted);

  const sesi = { izin, tanyaIzin: o.tanyaIzin };
  const berkas = surveiProyek(akar);
  const konteks = konteksOtomatis(akar, o.tugas, berkas);

  if (konteks) kirim({ type: "konteks", judul: "file yang kamu sebut dibaca dulu" });

  const pesan = [
    { role: "system", content: systemPrompt(akar, berkas, konteks) },
    { role: "user", content: String(o.tugas || "").trim() },
  ];

  const riwayat = [];
  const jejak = new Map(); // sidik jari aksi → jumlah
  const checkpoint = new Map(); // path → isi lama (untuk undo)
  const berubah = [];
  const rencana = { langkah: [], selesai: [], catatan: [] };
  let langkah = 0;

  const simpanCheckpoint = (rel, isiLama) => {
    if (checkpoint.has(rel)) return;
    if (checkpoint.size >= BATAS.checkpointMaks) return;
    checkpoint.set(rel, isiLama);
  };

  /* checkpointMap TIDAK pernah dikirim ke UI (isinya seluruh isi file
   * lama). Server memakainya untuk /api/agent/undo lalu membuangnya. */
  const selesaikan = (status, ringkasan, ekstra = {}) =>
    ({
      status, ringkasan, riwayat, langkah, berubah, rencana,
      checkpoint: checkpoint.size,
      checkpointMap: checkpoint,
      ...ekstra,
    });

  while (langkah < maksLangkah) {
    if (berhenti()) return selesaikan("dihentikan", "Dihentikan.");
    langkah++;
    kirim({ type: "langkah", n: langkah, dari: maksLangkah });

    let jawab;
    try {
      jawab = await o.panggil(pesan, {
        maxTokens: 3000,
        signal,
        onDelta: (d) => kirim({ type: "delta", n: langkah, teks: d }),
      });
    } catch (e) {
      kirim({ type: "galat", pesan: e?.message || String(e) });
      return selesaikan("gagal", "Model gagal menjawab: " + (e?.message || e), { galat: true });
    }
    if (berhenti()) return selesaikan("dihentikan", "Dihentikan.");

    const isi = String(jawab?.text || "").trim();
    kirim({ type: "pikir", n: langkah, teks: isi, model: jawab?.model, ms: jawab?.latencyMs });

    const aksi = bacaAksi(isi);

    /* Tidak ada aksi → anggap jawaban akhir (model kecil sering begini). */
    if (!aksi.length) {
      kirim({ type: "selesai", ringkasan: isi, langkah, tanpaAlat: true });
      return selesaikan("selesai", isi, { model: jawab?.model });
    }

    /* ---- alat kontrol: rencana / jawab ----
     * v2 awal memakai aksi.find(), jadi kalau model mengirim
     * [rencana, jawab] maka jawab ikut dianggap alat kerja dan gagal
     * sebagai "alat tidak dikenal" berulang sampai batas langkah.
     * Sekarang SEMUA alat kontrol dipisahkan dari daftar kerja. */
    const KONTROL = new Set(["rencana", "plan", "jawab", "selesai"]);
    const kendaliSemua = aksi.filter((a) => KONTROL.has(String(a.tool).toLowerCase()));
    const kendali = aksi.find((a) => ["rencana", "plan"].includes(String(a.tool).toLowerCase())) || null;
    const jawaban = aksi.find((a) => ["jawab", "selesai"].includes(String(a.tool).toLowerCase())) || null;
    const kerja = aksi.filter((a) => !KONTROL.has(String(a.tool).toLowerCase()));

    if (kendali) {
      const nama = String(kendali.tool).toLowerCase();
      if (Array.isArray(kendali.langkah)) {
        rencana.langkah = kendali.langkah.map((s) => String(s).slice(0, 140)).slice(0, 8);
        rencana.selesai = [];
        kirim({ type: "rencana", langkah: rencana.langkah, selesai: [] });
      }
      if (kendali.selesai) {
        const i = Number(kendali.selesai) - 1;
        if (i >= 0 && i < rencana.langkah.length && !rencana.selesai.includes(i)) {
          rencana.selesai.push(i);
          kirim({ type: "rencana", langkah: rencana.langkah, selesai: rencana.selesai });
        }
      }
      if (kendali.catatan) {
        rencana.catatan.push(String(kendali.catatan).slice(0, 300));
        kirim({ type: "catatan", teks: String(kendali.catatan).slice(0, 300) });
      }
    }

    /* jawab/selesai bisa datang sendirian atau menempel pada rencana */
    if (jawaban) {
      const ringkasan = String(jawaban.ringkasan || jawaban.summary || isi).trim();
      const verif = berubah.length ? await verifikasi(akar, berubah, signal) : [];
      if (verif.length) kirim({ type: "verifikasi", hasil: verif });
      /* tandai rencana terakhir selesai supaya UI tidak menggantung */
      if (rencana.langkah.length) {
        rencana.selesai = rencana.langkah.map((_, i) => i);
        kirim({ type: "rencana", langkah: rencana.langkah, selesai: rencana.selesai });
      }
      kirim({ type: "selesai", ringkasan, langkah, bisaUndo: checkpoint.size > 0 });
      return selesaikan("selesai", ringkasan, { model: jawab?.model, verifikasi: verif });
    }
    if (!kendaliSemua.length) {
      /* tidak ada kontrol sama sekali → lanjut normal */
    } else if (!kerja.length) {
      /* hanya rencana → lanjut tanpa hasil alat */
      pesan.push({ role: "assistant", content: isi });
      pesan.push({
        role: "user",
        content: `Rencana dicatat (${rencana.langkah.length} langkah). Lanjut ke langkah kerja pertama, dan tandai rencana dengan {"tool":"rencana","selesai":N}.`,
      });
      continue;
    }

    /* ---- pisahkan baca (paralel) dan tulis (berurutan) ---- */
    const BACA = new Set(["baca", "cari", "daftar", "read", "search", "list", "grep"]);
    const batch = kerja.slice(0, BATAS.aksiPerBalasan);
    const bacaAja = batch.every((a) => BACA.has(String(a.tool).toLowerCase())) && batch.length > 1;

    const kerjakan = async (a) => {
      const nama = String(a.tool).toLowerCase();
      let hasil = "";
      let ok = true;
      let butuhIzin = false;
      let diff = "";

      try {
        if (nama === "baca" || nama === "read") {
          const penuh = amankan(akar, a.path);
          if (!fs.existsSync(penuh)) throw new Error(`file tidak ada: ${a.path}${saranFile(akar, a.path)}`);
          if (fs.statSync(penuh).size > BATAS.isiFileMaks) throw new Error("file terlalu besar untuk dibaca utuh — pakai from/to");
          const b = barisBerkas(penuh, a.from, a.to);
          hasil = `# ${a.path} — baris ${b.dari}–${b.sampai} dari ${b.total}\n${b.teks}`;
        } else if (nama === "cari" || nama === "search" || nama === "grep") {
          const temuan = cariDiProyek(akar, String(a.pola || ""), {
            maks: Math.min(Number(a.maks) || 40, 80),
            hanya: a.hanya,
          });
          hasil = temuan.length ? temuan.join("\n") : `tidak ada yang cocok dengan /${a.pola}/${a.hanya ? " di " + a.hanya : ""}`;
        } else if (nama === "daftar" || nama === "list") {
          hasil = daftarFolder(akar, a.path || ".");
        } else if (nama === "tulis" || nama === "ubah") {
          butuhIzin = true;
          const penuh = amankan(akar, a.path);
          const adaLama = fs.existsSync(penuh);
          const lama = adaLama ? fs.readFileSync(penuh, "utf8") : "";

          const izinHasil = await mintaIzin(sesi, {
            jenis: nama,
            path: String(a.path),
            isi: nama === "tulis" ? String(a.isi ?? "") : "",
            cari: nama === "ubah" ? String(a.cari ?? "") : "",
            ganti: nama === "ubah" ? String(a.ganti ?? "") : "",
            baru: !adaLama,
          });

          if (!izinHasil.setuju) {
            ok = false;
            hasil = `DITOLAK pengguna: ${izinHasil.alasan || "tidak disetujui"}. Jangan ulangi aksi ini.`;
          } else if (nama === "tulis") {
            const isiBaru = String(a.isi ?? "");
            if (isiBaru.length > BATAS.tulisMaks) throw new Error("isi file terlalu besar (maks 400 KB)");
            fs.mkdirSync(path.dirname(penuh), { recursive: true });
            fs.writeFileSync(penuh, isiBaru, "utf8");
            simpanCheckpoint(String(a.path), adaLama ? lama : null);
            diff = adaLama ? diffRingkas(lama, isiBaru) : "(file baru)";
            berubah.push({ path: String(a.path), jenis: adaLama ? "tulis-ulang" : "buat", bytes: isiBaru.length, diff });
            hasil = `${adaLama ? "menimpa" : "membuat"} ${a.path} (${isiBaru.length} byte)`;
          } else {
            if (!adaLama) throw new Error(`file tidak ada: ${a.path}${saranFile(akar, a.path)}`);
            const cariTeks = String(a.cari ?? "");
            if (!cariTeks) throw new Error("field 'cari' kosong");
            const jum = lama.split(cariTeks).length - 1;
            if (jum === 0) throw new Error("teks 'cari' tidak ditemukan — baca ulang file-nya, lalu pakai potongan yang persis");
            if (jum > 1) throw new Error(`teks 'cari' muncul ${jum} kali — sertakan baris di sekitarnya supaya unik`);
            const baru = lama.replace(cariTeks, String(a.ganti ?? ""));
            fs.writeFileSync(penuh, baru, "utf8");
            simpanCheckpoint(String(a.path), lama);
            diff = diffRingkas(lama, baru);
            berubah.push({ path: String(a.path), jenis: "ubah", bytes: baru.length, diff });
            hasil = `mengubah ${a.path}`;
          }
        } else if (nama === "jalan" || nama === "run" || nama === "bash") {
          butuhIzin = true;
          const izinHasil = await mintaIzin(sesi, { jenis: "jalan", perintah: String(a.perintah || "") });
          if (!izinHasil.setuju) {
            ok = false;
            hasil = `DITOLAK pengguna: ${izinHasil.alasan || "tidak disetujui"}. Jangan ulangi.`;
          } else {
            const r = await jalankanPerintah(akar, a.perintah, a.timeoutMs, signal);
            if (r.dibatalkan) return { nama: "jalan", a, ok: false, hasil: "dihentikan pengguna", butuhIzin, diff: "" };
            ok = r.kode === 0;
            hasil = `exit ${r.kode} · ${r.ms}ms\n${r.keluaran}`;
          }
        } else {
          ok = false;
          hasil = `alat "${nama}" tidak dikenal. Yang ada: rencana, baca, cari, daftar, tulis, ubah, jalan, jawab.`;
        }
      } catch (e) {
        ok = false;
        hasil = "GALAT: " + (e?.message || String(e));
      }

      return { nama, a, ok, hasil, butuhIzin, diff };
    };

    let keluaran;
    if (bacaAja) {
      keluaran = await Promise.all(batch.map(kerjakan));
    } else {
      keluaran = [];
      for (const a of batch) {
        if (berhenti()) return selesaikan("dihentikan", "Dihentikan.");
        keluaran.push(await kerjakan(a));
      }
    }

    /* ---- deteksi pengulangan, lalu laporkan ---- */
    const bagianHasil = [];
    for (const k of keluaran) {
      const sidik = JSON.stringify({ t: k.nama, ...k.a, tool: undefined });
      const kali = (jejak.get(sidik) || 0) + 1;
      jejak.set(sidik, kali);

      riwayat.push({
        n: langkah,
        alat: k.nama,
        argumen: k.nama === "jalan" ? { perintah: k.a.perintah } : { path: k.a.path, pola: k.a.pola },
        ok: k.ok,
        butuhIzin: k.butuhIzin,
        hasil: potong(k.hasil, 3000),
        diff: k.diff,
      });

      kirim({
        type: "alat",
        n: langkah,
        alat: k.nama,
        argumen: k.nama === "jalan" ? { perintah: k.a.perintah } : { path: k.a.path, pola: k.a.pola, cari: k.a.cari },
        ok: k.ok,
        hasil: potong(k.hasil, 4000),
        diff: k.diff || undefined,
      });

      bagianHasil.push(
        `HASIL "${k.nama}"${k.ok ? "" : " (GAGAL)"}${k.nama === "jalan" ? "" : " untuk " + (k.a.path || k.a.pola || ".")}:\n` +
          potong(k.hasil, 3000) +
          (kali > 1 ? `\n(CATATAN: aksi ini persis sama dengan percobaan ke-${kali}. Ganti caranya.)` : "")
      );
    }

    pesan.push({ role: "assistant", content: isi });
    pesan.push({
      role: "user",
      content:
        bagianHasil.join("\n\n") +
        `\n\nLangkah ${langkah}/${maksLangkah}. ` +
        (rencana.langkah.length
          ? `Rencana: ${rencana.langkah.map((s, i) => (rencana.selesai.includes(i) ? "[x] " : "[ ] ") + s).join(" · ")}\n`
          : "") +
        `Lanjutkan. Tandai rencana yang tuntas, lalu lakukan langkah berikutnya atau pakai alat jawab.`,
    });

    /* Jaga konteks tetap masuk akal untuk model kecil. Hasil alat lama
     * diringkas, bukan dibuang, supaya model tidak lupa apa yang terjadi. */
    if (pesan.length > 16) {
      const kepala = pesan.slice(0, 2);
      const tengah = pesan.slice(2, -10).map((m, i) =>
        i % 2 === 0 ? m : { role: m.role, content: potong(m.content, 400) }
      );
      const ekor = pesan.slice(-10);
      pesan.length = 0;
      pesan.push(...kepala, ...tengah, ...ekor);
    }
  }

  const verif = berubah.length ? await verifikasi(akar, berubah, signal) : [];
  if (verif.length) kirim({ type: "verifikasi", hasil: verif });
  const akhir = "Batas langkah tercapai sebelum tugas tuntas. Perubahan yang sudah dibuat tetap disimpan dan bisa dibatalkan.";
  kirim({ type: "selesai", ringkasan: akhir, langkah, kehabisan: true, bisaUndo: checkpoint.size > 0 });
  return selesaikan("batas", akhir, { verifikasi: verif });
}

/* Saran saat file tidak ditemukan — agent jadi tidak buta arah. */
function saranFile(akar, dicari) {
  try {
    const daftar = surveiProyek(akar).map((f) => f.path);
    const dasar = String(dicari).split("/").pop().toLowerCase();
    const tanpaExt = dasar.replace(/\.[a-z0-9]+$/i, "");
    const ext = (dasar.match(/\.[a-z0-9]+$/i) || [""])[0];

    const skor = (p) => {
      const nama = p.split("/").pop().toLowerCase();
      const inti = nama.replace(/\.[a-z0-9]+$/i, "");
      const e = (nama.match(/\.[a-z0-9]+$/i) || [""])[0];
      if (nama === dasar) return 100;
      if (inti === tanpaExt) return 90;                       // serve.js vs server.js
      if (e === ext && inti.startsWith(tanpaExt.slice(0, 5))) return 70; // prefix dekat
      if (tanpaExt.length > 3 && inti.includes(tanpaExt)) return 60;
      if (tanpaExt.length > 3 && tanpaExt.includes(inti) && inti.length > 3) return 50;
      return 0;
    };

    const mirip = daftar
      .map((p) => [p, skor(p)])
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([p]) => p);

    if (!mirip.length) return "";
    return `\nMungkin maksudnya: ${mirip.join(", ")}`;
  } catch {
    return "";
  }
}
