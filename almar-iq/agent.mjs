/* ============================================================
 * ALMAR IQ — AGENT RUNTIME
 * ------------------------------------------------------------
 * Ini otak "agent mode"-nya. Semua jalan DI MESIN SENDIRI:
 *   - tidak ada koneksi ke Notion / Dropbox / GitHub / dsb.
 *   - tidak ada telemetri, tidak ada CDN, tidak ada API luar
 *     selain gateway model yang sudah kamu pakai.
 *   - tidak menulis ke /tmp (Termux tidak punya /tmp).
 *
 * Cara kerja (loop, bukan sekali jalan):
 *
 *   tugas ──► model ──► "aku mau baca file X" ──► alat dijalankan
 *                ▲                                      │
 *                └────────── hasilnya dibaca ◄──────────┘
 *                          (ulang sampai model bilang selesai)
 *
 * Protokol alat sengaja TIDAK memakai function-calling native: separuh
 * model gratis di freeLLMAPI tidak mendukungnya. Yang dipakai adalah
 * blok berpagar sederhana — bisa dibaca model apa pun, dan gampang
 * diperiksa ulang di sini.
 *
 * Prinsip keamanan:
 *   1. Semua path dikurung di dalam AKAR (folder proyek).
 *   2. .env / kunci privat / .git TIDAK PERNAH bisa dibaca atau ditulis.
 *   3. Tulis file & jalankan perintah selalu butuh izin manusia,
 *      kecuali kamu sendiri yang mematikan gerbangnya.
 *   4. Perintah destruktif ditolak tanpa melihat izin.
 * ============================================================ */

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

/* ------------------------------------------------------------
 * 0 · batas & daftar cekal
 * ------------------------------------------------------------ */
export const BATAS = {
  fileMaks: 400,          // jumlah file yang dipindai saat survei
  isiFileMaks: 200_000,   // byte, batas baca satu file
  tulisMaks: 400_000,     // byte, batas tulis satu file
  keluaranMaks: 6_000,    // karakter hasil perintah yang dikirim ke model
  langkahMaks: 12,        // langkah agent maksimal
  izinTungguMs: 120_000,  // berapa lama menunggu keputusanmu
};

/* Folder yang tidak pernah dipindai/dibaca: isinya bukan kode proyek. */
const LEWATI_FOLDER = new Set([
  "node_modules", ".git", ".cache", ".npm", ".local", "dist", "build",
  "out", "coverage", ".next", ".nuxt", ".venv", "__pycache__", ".turbo",
  "vendor", "target", ".idea", ".vscode", "storage",
]);

/* Nama file yang tidak boleh disentuh sama sekali. Ini yang melindungi
 * API key kamu: agent tidak bisa membaca .env, jadi key tidak pernah
 * masuk ke konteks model. */
const TERLARANG = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)\.env$/i,
  /\.pem$/i, /\.key$/i, /\.p12$/i, /\.pfx$/i, /\.keystore$/i,
  /(^|\/)id_(rsa|ed25519|ecdsa|dsa)(\.|$)/i,
  /(^|\/)\.git\//i,
  /(^|\/)\.netrc$/i,
  /(^|\/)credentials(\.|$)/i,
  /(^|\/)\.ssh\//i,
  /\.sqlite3?$/i, /\.db$/i, // isinya data, bukan kode — dan bisa besar
];

function terlarang(p) {
  const s = String(p).replace(/\\/g, "/");
  return TERLARANG.some((r) => r.test(s));
}

/* Perintah yang ditolak mentah-mentah, dengan izin apa pun. */
const PERINTAH_BERBAHAYA = [
  /\brm\s+(-[a-z]*\s+)*\/(\s|$)/,          // rm -rf /
  /\brm\s+-[a-z]*r[a-z]*\s+(~|\$HOME)(\/|\s|$)/i,
  /:\(\)\s*\{.*\|.*\};:/,                   // fork bomb
  /\bmkfs(\.|\s)/, /\bdd\s+if=.*of=\/dev\//,
  /\bshutdown\b|\breboot\b|\bpoweroff\b/,
  /\bchmod\s+-R\s+777\s+\//,
  /\bcurl[^|]*\|\s*(ba|z|k)?sh\b/,          // pipe ke shell
  /\bwget[^|]*\|\s*(ba|z|k)?sh\b/,
  /\bsudo\b/,
  />\s*\/dev\/sd[a-z]/,
];

/* ------------------------------------------------------------
 * 1 · alat
 * ------------------------------------------------------------ */

/** Kurung path di dalam akar. Melempar kalau keluar. */
function amankan(akar, p) {
  const bersih = String(p || "").trim().replace(/^\.\//, "");
  if (!bersih) throw new Error("path kosong");
  if (bersih.includes("\0")) throw new Error("path tidak valid");
  if (terlarang(bersih)) throw new Error(`"${bersih}" dilindungi (berisi rahasia/data), tidak bisa diakses agent`);

  const penuh = path.resolve(akar, bersih);
  const akarNyata = fs.existsSync(akar) ? fs.realpathSync(akar) : akar;
  const banding = path.relative(akarNyata, penuh);
  if (banding.startsWith("..") || path.isAbsolute(banding)) {
    throw new Error(`"${bersih}" di luar folder kerja (${akar}), ditolak`);
  }
  if (terlarang(penuh)) throw new Error("path dilindungi, tidak bisa diakses agent");
  return penuh;
}

function potong(s, n = BATAS.keluaranMaks) {
  const t = String(s ?? "");
  if (t.length <= n) return t;
  const sisa = t.length - n;
  return t.slice(0, n) + `\n… (dipotong ${sisa} karakter lagi)`;
}

/* Survei ringkas: agent perlu tahu isi folder tanpa membaca semuanya. */
export function surveiProyek(akar) {
  const hasil = [];
  let jumlah = 0;

  const jalan = (folder, kedalaman) => {
    if (kedalaman > 4 || jumlah >= BATAS.fileMaks) return;
    let isi;
    try {
      isi = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    isi.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));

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
      if (!f.isFile()) continue;
      if (terlarang(rel)) continue;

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

function cariDiProyek(akar, pola, { maks = 40, hanya } = {}) {
  let re;
  try {
    re = new RegExp(pola, "i");
  } catch {
    re = new RegExp(pola.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  }
  const batas = /^(1|true)$/i.test(String(hanya || "")) ? null : null;
  const file = surveiProyek(akar).filter((f) => f.bytes < BATAS.isiFileMaks);
  const temuan = [];

  for (const f of file) {
    if (temuan.length >= maks) break;
    if (batas && !new RegExp(batas).test(f.path)) continue;
    let isi;
    try {
      isi = fs.readFileSync(path.join(akar, f.path), "utf8");
    } catch {
      continue;
    }
    if (isi.includes("\0")) continue; // biner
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

export function jalankanPerintah(akar, perintah, timeoutMs = 60_000) {
  const cmd = String(perintah || "").trim();
  if (!cmd) throw new Error("perintah kosong");
  if (cmd.length > 2000) throw new Error("perintah terlalu panjang");
  for (const r of PERINTAH_BERBAHAYA) {
    if (r.test(cmd)) throw new Error("perintah ditolak: pola berbahaya (" + r.source.slice(0, 40) + "…)");
  }
  if (/(^|\s|\/)tmp(\/|\s|$)/.test(cmd)) {
    /* Termux tidak punya /tmp; tulis ke folder sementara di dalam proyek. */
    throw new Error("jangan pakai /tmp — Termux tidak punya /tmp. Pakai ./sementara/ di dalam proyek.");
  }

  return new Promise((resolve) => {
    const mulai = Date.now();
    let keluar = "";
    let sudahPotong = false;
    const anak = spawn("sh", ["-c", cmd], {
      cwd: akar,
      env: { ...process.env, ALMAR_AGENT: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });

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

    const bunuh = setTimeout(() => {
      try {
        anak.kill("SIGKILL");
      } catch {}
    }, Math.min(Number(timeoutMs) || 60_000, 180_000));

    anak.on("error", (e) => {
      clearTimeout(bunuh);
      resolve({ kode: -1, keluaran: "gagal menjalankan perintah: " + e.message, ms: Date.now() - mulai });
    });
    anak.on("close", (kode) => {
      clearTimeout(bunuh);
      resolve({
        kode: kode ?? -1,
        keluaran: potong(keluar.trim() || "(tidak ada keluaran)"),
        ms: Date.now() - mulai,
      });
    });
  });
}

/* ------------------------------------------------------------
 * 2 · protokol untuk model
 * ------------------------------------------------------------ */

const PROTOKOL = `Kamu bekerja sebagai AGENT yang mengerjakan tugas pada proyek NYATA di mesin pengguna.

Untuk memakai satu alat, balas HANYA dengan satu blok berpagar bernama aksi, tanpa teks lain:

\`\`\`aksi
{"tool":"baca","path":"server.js","from":1,"to":80}
\`\`\`

Alat yang tersedia:

  baca     {"tool":"baca","path":"…","from":1,"to":200}
           Melihat isi file dengan nomor baris.

  cari     {"tool":"cari","pola":"regex","maks":40}
           Mencari teks/regex di seluruh proyek.

  daftar   {"tool":"daftar","path":"."}
           Melihat isi satu folder.

  tulis    {"tool":"tulis","path":"…","isi":"isi lengkap file"}
           Membuat/mengganti seluruh isi file. BUTUH IZIN pengguna.

  ubah     {"tool":"ubah","path":"…","cari":"teks persis","ganti":"teks baru"}
           Mengganti satu potongan teks. Lebih aman daripada tulis.
           BUTUH IZIN pengguna.

  jalan    {"tool":"jalan","perintah":"npm test","timeoutMs":60000}
           Menjalankan perintah shell di folder proyek. BUTUH IZIN.

  selesai  {"tool":"selesai","ringkasan":"apa yang berubah dan apa yang belum"}
           Dipakai kalau tugas sudah tuntas ATAU kalau kamu butuh keputusan pengguna.

Aturan kerja:
- Baca dulu sebelum mengubah. Jangan menebak isi file.
- Satu langkah satu alat. Jangan menumpuk beberapa alat dalam satu balasan.
- Ubah sesedikit mungkin. Ikuti gaya kode yang sudah ada di proyek.
- Kalau alat gagal, baca pesan errornya lalu perbaiki caranya — jangan ulangi perintah yang sama.
- Jangan pernah menulis ke /tmp, jangan pernah menyentuh .env.
- Jangan mengarang hasil. Kalau tidak bisa menyelesaikan, katakan di ringkasan.
- Jawab dalam Bahasa Indonesia.`;

function systemPrompt(akar, berkas) {
  const daftar = berkas
    .slice(0, 120)
    .map((f) => `  ${f.path} (${f.bytes}B)`)
    .join("\n");
  return `${PROTOKOL}

FOLDER KERJA: ${akar}
Jumlah file terdeteksi: ${berkas.length}

Isi proyek:
${daftar || "  (kosong)"}`;
}

/* Ambil blok aksi dari balasan model. Toleran terhadap model yang
 * menambahkan basa-basi atau pagar tanpa nama. */
export function bacaAksi(teks) {
  const t = String(teks || "");

  const pola = [
    /```(?:aksi|action|tool|json)?\s*\n([\s\S]*?)```/i,
    /\{"tool"\s*:\s*"[\s\S]*?\}\s*$/i,
  ];

  for (const re of pola) {
    const m = t.match(re);
    if (!m) continue;
    const kandidat = (m[1] || m[0]).trim();
    /* ambil objek JSON pertama yang seimbang */
    const mulai = kandidat.indexOf("{");
    if (mulai < 0) continue;
    let dalam = 0;
    let akhir = -1;
    let teks = false;
    let escape = false;
    for (let i = mulai; i < kandidat.length; i++) {
      const c = kandidat[i];
      if (escape) { escape = false; continue; }
      if (c === "\\") { escape = true; continue; }
      if (c === '"') { teks = !teks; continue; }
      if (teks) continue;
      if (c === "{") dalam++;
      else if (c === "}") { dalam--; if (dalam === 0) { akhir = i; break; } }
    }
    if (akhir < 0) continue;
    try {
      const o = JSON.parse(kandidat.slice(mulai, akhir + 1));
      if (o && typeof o === "object" && o.tool) return { alat: o };
    } catch {}
  }
  return null;
}

/* ------------------------------------------------------------
 * 3 · loop agent
 * ------------------------------------------------------------ */

async function mintaIzin(sesi, permintaan) {
  if (sesi.izin === "auto") return { setuju: true, oleh: "otomatis" };
  if (sesi.izin === "baca") {
    return { setuju: false, oleh: "kebijakan", alasan: "Mode baca-saja aktif di halaman Agent." };
  }
  if (typeof sesi.tanyaIzin !== "function") {
    return { setuju: false, oleh: "sistem", alasan: "Tidak ada jalur izin; perubahan ditolak." };
  }
  return sesi.tanyaIzin(permintaan);
}

/**
 * Jalankan satu tugas agent sampai selesai / kehabisan langkah.
 *
 * @param {object} o
 * @param {string} o.tugas        permintaan pengguna
 * @param {Function} o.panggil    async (messages, {maxTokens}) => {text, model, latencyMs}
 * @param {string} o.akar         folder kerja absolut
 * @param {"ask"|"auto"|"baca"} o.izin
 * @param {number} [o.maksLangkah]
 * @param {Function} [o.kirim]    callback peristiwa (step/tool/izin/selesai)
 * @param {Function} [o.tanyaIzin]
 * @param {AbortSignal} [o.signal]
 */
export async function jalankanAgent(o) {
  const akar = path.resolve(o.akar || process.cwd());
  const maksLangkah = Math.min(Number(o.maksLangkah) || 8, BATAS.langkahMaks);
  const izin = o.izin === "auto" || o.izin === "baca" ? o.izin : "ask";
  const kirim = o.kirim || (() => {});

  const sesi = { izin, tanyaIzin: o.tanyaIzin };
  const berkas = surveiProyek(akar);

  const pesan = [
    { role: "system", content: systemPrompt(akar, berkas) },
    { role: "user", content: String(o.tugas || "").trim() },
  ];

  const riwayat = [];
  const dipakai = new Set(); // sidik jari aksi, untuk mendeteksi pengulangan
  let langkah = 0;
  let disetujui = 0;
  let berubah = [];

  const berhenti = () => o.signal?.aborted;

  while (langkah < maksLangkah) {
    if (berhenti()) return { status: "dihentikan", riwayat, langkah, berubah };
    langkah++;

    kirim({ type: "langkah", n: langkah, dari: maksLangkah });

    let jawab;
    try {
      jawab = await o.panggil(pesan, { maxTokens: 1400, signal: o.signal });
    } catch (e) {
      kirim({ type: "galat", pesan: e?.message || String(e) });
      return { status: "gagal", galat: e?.message || String(e), riwayat, langkah };
    }
    if (berhenti()) return { status: "dihentikan", riwayat, langkah, berubah };

    const isi = String(jawab?.text || "").trim();
    kirim({ type: "pikir", n: langkah, teks: isi, model: jawab?.model, ms: jawab?.latencyMs });

    const aksi = bacaAksi(isi);

    /* Model tidak memakai blok aksi → anggap itu jawaban akhir. */
    if (!aksi) {
      kirim({ type: "selesai", ringkasan: isi, langkah, tanpaAlat: true });
      return { status: "selesai", ringkasan: isi, riwayat, langkah, berubah, model: jawab?.model };
    }

    const a = aksi.alat;
    const nama = String(a.tool || "").toLowerCase();

    if (nama === "selesai" || nama === "done") {
      const ringkasan = String(a.ringkasan || a.summary || isi).trim();
      kirim({ type: "selesai", ringkasan, langkah });
      return { status: "selesai", ringkasan, riwayat, langkah, berubah, model: jawab?.model };
    }

    /* Deteksi pengulangan persis — model kecil sering terjebak di sini. */
    const sidik = JSON.stringify(a);
    if (dipakai.has(sidik)) {
      pesan.push({ role: "assistant", content: isi });
      pesan.push({
        role: "user",
        content:
          "Kamu baru saja menjalankan aksi yang sama persis. Hasilnya sudah ada di atas. " +
          "Jangan ulangi. Pilih langkah berbeda, atau pakai alat selesai untuk melapor.",
      });
      kirim({ type: "ulang", n: langkah });
      continue;
    }
    dipakai.add(sidik);

    let hasil = "";
    let ok = true;
    let butuhIzin = false;

    try {
      if (nama === "baca") {
        const penuh = amankan(akar, a.path);
        if (!fs.existsSync(penuh)) throw new Error(`file tidak ada: ${a.path}`);
        if (fs.statSync(penuh).size > BATAS.isiFileMaks) throw new Error("file terlalu besar untuk dibaca utuh");
        const b = barisBerkas(penuh, a.from, a.to);
        hasil = `# ${a.path} — baris ${b.dari}–${b.sampai} dari ${b.total}\n${b.teks}`;
      } else if (nama === "cari") {
        const temuan = cariDiProyek(akar, String(a.pola || ""), { maks: Math.min(Number(a.maks) || 40, 80) });
        hasil = temuan.length ? temuan.join("\n") : `tidak ada yang cocok dengan /${a.pola}/`;
      } else if (nama === "daftar") {
        const penuh = amankan(akar, a.path || ".");
        if (!fs.existsSync(penuh)) throw new Error(`folder tidak ada: ${a.path}`);
        const isi = fs
          .readdirSync(penuh, { withFileTypes: true })
          .sort((x, y) => (x.isDirectory() === y.isDirectory() ? x.name.localeCompare(y.name) : x.isDirectory() ? -1 : 1))
          .map((f) => (f.isDirectory() ? f.name + "/" : f.name))
          .filter((n) => !terlarang(n));
        hasil = isi.length ? isi.join("  ") : "(folder kosong)";
      } else if (nama === "tulis" || nama === "ubah") {
        butuhIzin = true;
        const penuh = amankan(akar, a.path);
        const izinHasil = await mintaIzin(sesi, {
          jenis: nama,
          path: String(a.path),
          isi: nama === "tulis" ? String(a.isi ?? "") : "",
          cari: nama === "ubah" ? String(a.cari ?? "") : "",
          ganti: nama === "ubah" ? String(a.ganti ?? "") : "",
        });
        if (!izinHasil.setuju) {
          ok = false;
          hasil = `DITOLAK pengguna: ${izinHasil.alasan || "tidak disetujui"}. Jangan ulangi aksi ini.`;
        } else {
          if (nama === "tulis") {
            const isi = String(a.isi ?? "");
            if (isi.length > BATAS.tulisMaks) throw new Error("isi file terlalu besar");
            fs.mkdirSync(path.dirname(penuh), { recursive: true });
            fs.writeFileSync(penuh, isi, "utf8");
            berubah.push({ path: String(a.path), jenis: "tulis", bytes: isi.length });
            hasil = `berhasil menulis ${a.path} (${isi.length} byte)`;
          } else {
            if (!fs.existsSync(penuh)) throw new Error(`file tidak ada: ${a.path}`);
            const lama = fs.readFileSync(penuh, "utf8");
            const cariTeks = String(a.cari ?? "");
            if (!cariTeks) throw new Error("field 'cari' kosong");
            const jum = lama.split(cariTeks).length - 1;
            if (jum === 0) throw new Error("teks 'cari' tidak ditemukan — baca ulang file-nya");
            if (jum > 1) throw new Error(`teks 'cari' muncul ${jum} kali — perjelas supaya unik`);
            const baru = lama.replace(cariTeks, String(a.ganti ?? ""));
            fs.writeFileSync(penuh, baru, "utf8");
            berubah.push({ path: String(a.path), jenis: "ubah", bytes: baru.length });
            hasil = `berhasil mengubah ${a.path}`;
          }
        }
      } else if (nama === "jalan") {
        butuhIzin = true;
        const izinHasil = await mintaIzin(sesi, {
          jenis: "jalan",
          perintah: String(a.perintah || ""),
        });
        if (!izinHasil.setuju) {
          ok = false;
          hasil = `DITOLAK pengguna: ${izinHasil.alasan || "tidak disetujui"}. Jangan ulangi.`;
        } else {
          const r = await jalankanPerintah(akar, a.perintah, a.timeoutMs);
          disetujui++;
          hasil = `exit ${r.kode} · ${r.ms}ms\n${r.keluaran}`;
          ok = r.kode === 0;
        }
      } else {
        ok = false;
        hasil = `alat "${nama}" tidak dikenal. Yang ada: baca, cari, daftar, tulis, ubah, jalan, selesai.`;
      }
    } catch (e) {
      ok = false;
      hasil = "GALAT: " + (e?.message || String(e));
    }

    riwayat.push({
      n: langkah,
      alat: nama,
      argumen: nama === "jalan" ? { perintah: a.perintah } : a,
      ok,
      butuhIzin,
      hasil: potong(hasil, 3000),
    });
    kirim({
      type: "alat",
      n: langkah,
      alat: nama,
      argumen: nama === "jalan" ? { perintah: a.perintah } : { path: a.path, pola: a.pola, cari: a.cari },
      ok,
      hasil: potong(hasil, 4000),
    });

    pesan.push({ role: "assistant", content: isi });
    pesan.push({
      role: "user",
      content:
        `HASIL ALAT "${nama}"${ok ? "" : " (GAGAL)"}:\n` +
        potong(hasil, 3000) +
        `\n\nLangkah ${langkah} dari ${maksLangkah}. Lanjutkan, atau pakai alat selesai kalau sudah tuntas.`,
    });

    /* Jaga konteks tetap muat untuk model kecil: 12 pesan terakhir saja. */
    if (pesan.length > 14) {
      const kepala = pesan.slice(0, 2);
      const ekor = pesan.slice(-12);
      pesan.length = 0;
      pesan.push(...kepala, ...ekor);
    }
  }

  const akhir = "Batas langkah tercapai sebelum tugas tuntas.";
  kirim({ type: "selesai", ringkasan: akhir, langkah, kehabisan: true });
  return { status: "batas", ringkasan: akhir, riwayat, langkah, berubah };
}
