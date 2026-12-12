#!/data/data/com.termux/files/usr/bin/bash
# ============================================================================
#  ALMAR IQ — installer untuk Termux (Android)
# ----------------------------------------------------------------------------
#  Pakai:
#    bash install-termux.sh                 # clone penuh (butuh git)
#    bash install-termux.sh --tar           # unduh tar.gz saja (tanpa git)
#    bash install-termux.sh --dir ~/almar   # tentukan folder tujuan
#
#  Yang dilakukan, berurutan:
#    1. Cek ini benar Termux (bukan Linux biasa)
#    2. Pasang paket yang dibutuhkan (nodejs, git, curl)
#    3. Ambil kode dari GitHub — coba beberapa cara sampai berhasil
#    4. Masuk ke folder almar-iq/ dan npm install
#    5. Jalankan pemasang API key (npm run setup)
#    6. Ada pilihan: nyalakan server sekarang
#
#  Skrip ini tidak menyimpan API key. Key hanya ditulis ke .env oleh
#  setup.mjs, dengan izin 600, di perangkat kamu sendiri.
# ============================================================================

set -u

# ---------------------------------------------------------------------------
#  Folder kerja untuk log & unduhan sementara.
#  JANGAN pakai /tmp — di sebagian Termux /tmp tidak ada (bukan symlink,
#  bukan tmpfs), sehingga semua redirect ">/tmp/..." gagal dengan
#  "No such file or directory" dan curl mati dengan "(23) error on write".
#  $TMPDIR resmi Termux aman, tapi kita buat sendiri supaya pasti ada.
# ---------------------------------------------------------------------------
KERJA="$(mktemp -d "${TMPDIR:-${HOME:-.}}/almar.XXXXXX" 2>/dev/null || echo "${HOME:-.}/.almar-kerja")"
mkdir -p "$KERJA" 2>/dev/null || KERJA="${HOME:-.}"
trap 'rm -rf "$KERJA" 2>/dev/null || true' EXIT

LOG_FIX="$KERJA/fix.log"
LOG_PKG="$KERJA/pkg.log"
LOG_GIT="$KERJA/git.log"
SRC_TAR="$KERJA/src.tar.gz"
SRC_ZIP="$KERJA/src.zip"
SRC_UNZ="$KERJA/unz"

REPO="pratamadamar1305-dev/Almar-IQ-"
BRANCH_UTAMA="arena/56ee0aef-almar-iq"
BRANCH_CADANGAN="main"
TUJUAN="$HOME/Almar-IQ-"
PAKAI_TAR=0

# ---- warna (kalau didukung) ----
if [ -t 1 ] && [ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ]; then
  H=$'\033[1m'; OK=$'\033[32m'; ERR=$'\033[31m'; WARN=$'\033[33m'; DIM=$'\033[2m'; N=$'\033[0m'
else
  H=""; OK=""; ERR=""; WARN=""; DIM=""; N=""
fi

ok()    { printf "  %s✓%s %s\n" "$OK" "$N" "$1"; }
err()   { printf "  %s✗%s %s\n" "$ERR" "$N" "$1"; }
warn()  { printf "  %s!%s %s\n" "$WARN" "$N" "$1"; }
info()  { printf "  %s%s%s\n" "$DIM" "$1" "$N"; }
judul() { printf "\n%s%s%s\n" "$H" "$1" "$N"; }

# ---------------------------------------------------------------------------
#  Deteksi & perbaikan Termux "setengah upgrade"
#  Gejala: CANNOT LINK EXECUTABLE "curl": cannot locate symbol "SSL_set_..."
#  Sebab : libcurl baru + libopenssl lama (partial upgrade) — Termux tidak
#          mendukung partial upgrade. `pkg` sendiri butuh curl, jadi malah macet.
#  Obat  : apt (pakai GnuTLS, tidak butuh curl) + full-upgrade.
# ---------------------------------------------------------------------------
curl_rusak() {
  command -v curl >/dev/null 2>&1 || { echo "tidak-ada"; return 0; }
  curl --version >/dev/null 2>&1 && return 1 || return 0
}

ada_apt() { command -v apt-get >/dev/null 2>&1 || command -v apt >/dev/null 2>&1; }

aptget() {
  if command -v apt-get >/dev/null 2>&1; then
    apt-get -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$@"
  else
    apt -y "$@"
  fi
}

perbaiki_termux() {
  judul "[!] Termux setengah ter-update — memperbaiki otomatis"
  info "Ini bukan masalah ALMAR IQ. libcurl sudah baru, libopenssl masih lama."
  printf "\n"

  # a. selesaikan dpkg yang terputus
  if dpkg --audit 2>/dev/null | grep -qi "interrupted\|not.*configured"; then
    info "dpkg terputus sebelumnya — menjalankan dpkg --configure -a"
    dpkg --configure -a >$LOG_FIX 2>&1 || true
  fi

  # a2. mirror basi? gejala: apt bilang "0 upgraded" tapi curl tetap mati
  UP=$(apt list --upgradable 2>/dev/null | grep -v '^Listing' | grep -c . || echo 0)
  if [ "${UP:-0}" -eq 0 ]; then
    warn "apt bilang tidak ada paket baru, tapi curl tetap mati → mirror basi"
    info "Mengganti ke paket resmi packages.termux.dev"
    SL="${PREFIX:-/data/data/com.termux/files/usr}/etc/apt/sources.list"
    [ -f "$SL" ] && cp "$SL" "${SL}.almar-backup" 2>/dev/null || true
    echo "deb https://packages.termux.dev/apt/termux-main stable main" > "$SL" 2>/dev/null || true
    aptget clean >>$LOG_FIX 2>&1 || true
  fi

  # b. segarkan indeks (apt pakai GnuTLS, tidak tersandung libcurl)
  info "apt update …"
  if ! aptget update >>$LOG_FIX 2>&1; then
    warn "apt update gagal — mirror mungkin bermasalah"
    if command -v termux-change-repo >/dev/null 2>&1; then
      info "Mencoba mirror resmi Termux langsung…"
      echo "deb https://packages.termux.dev/apt/termux-main stable main" > "$PREFIX/etc/apt/sources.list"
      aptget update >>$LOG_FIX 2>&1 || true
    fi
  fi

  # c. full upgrade — inilah yang menyelesaikan masalah
  info "apt full-upgrade (bisa 3-8 menit, jangan ditutup) …"
  if aptget full-upgrade >>$LOG_FIX 2>&1; then
    ok "full-upgrade selesai"
  else
    warn "full-upgrade ada peringatan — cek apakah curl sudah hidup"
  fi

  # c2. paksa versi sinkron
  info "Memasang ulang openssl + libcurl (memaksa versi cocok) …"
  aptget install --reinstall openssl libcurl >>$LOG_FIX 2>&1 || true

  # d. verifikasi
  if curl_rusak; then
    warn "curl masih bermasalah. Coba mirror alternatif…"
    for M in \
      "https://mirrors.tuna.tsinghua.edu.cn/termux/apt/termux-main" \
      "https://mirror.albony.xyz/termux-main"
    do
      info "  mencoba $M"
      echo "deb $M stable main" > "${PREFIX:-/data/data/com.termux/files/usr}/etc/apt/sources.list" 2>/dev/null || true
      aptget clean >/dev/null 2>&1 || true
      aptget update >>$LOG_FIX 2>&1 || continue
      aptget install --reinstall openssl libcurl >>$LOG_FIX 2>&1 || true
      curl_rusak || break
    done
  fi

  if curl_rusak; then
    err "curl belum bisa dipakai."
    info "Pakai unduhan lewat wget (wget tidak memakai libcurl) — installer lanjut."
    info "Kalau masih gagal total, log ada di $LOG_FIX"
  else
    ok "curl hidup lagi: $(curl --version 2>/dev/null | head -1)"
  fi
  printf "\n"
}

# Unduh URL → file, mencoba curl lalu wget.
unduh() {
  local url="$1" keluar="$2"
  mkdir -p "$(dirname "$keluar")" 2>/dev/null || true
  rm -f "$keluar" 2>/dev/null || true
  if ! curl_rusak; then
    curl -fsSL --retry 3 --connect-timeout 20 -o "$keluar" "$url" && return 0
  fi
  if command -v wget >/dev/null 2>&1; then
    wget -q --tries=3 --timeout=20 -O "$keluar" "$url" && return 0
  fi
  # upaya terakhir: node (sudah ada kalau Node terpasang)
  # JANGAN biarkan error apa pun lolos — Node akan mencetak stack trace panjang
  # lalu menghentikan skrip. Semua kegagalan harus jadi exit code saja.
  if command -v node >/dev/null 2>&1; then
    node -e '
      const u = process.argv[1], f = process.argv[2];
      const https = require("https"), http = require("http"), fs = require("fs");
      const mati = () => { try { process.exit(1); } catch {} };
      process.on("uncaughtException", mati);
      process.on("unhandledRejection", mati);
      let n = 0;
      const get = (x) => {
        if (n++ > 4) return mati();
        let m;
        try { m = new URL(x); } catch { return mati(); }
        (m.protocol === "http:" ? http : https)
          .get(x, (r) => {
            if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
              r.resume();
              const next = new URL(r.headers.location, x).toString();
              return get(next);
            }
            if (r.statusCode !== 200) { r.resume(); return mati(); }
            let w;
            try { w = fs.createWriteStream(f); } catch { return mati(); }
            w.on("error", mati);
            w.on("finish", () => process.exit(0));
            r.on("error", mati);
            r.pipe(w);
          })
          .on("error", mati);
      };
      get(u);
    ' "$url" "$keluar" 2>/dev/null && return 0
  fi
  return 1
}

# ---- argumen ----
while [ $# -gt 0 ]; do
  case "$1" in
    --tar)  PAKAI_TAR=1 ;;
    --dir)  shift; TUJUAN="${1:-$TUJUAN}" ;;
    -h|--help)
      sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *) warn "argumen tidak dikenal: $1" ;;
  esac
  shift
done

clear 2>/dev/null || true
printf "\n"
printf "  %s╔══════════════════════════════════════════════╗%s\n" "$H" "$N"
printf "  %s║   ALMAR IQ — pemasangan di Termux            ║%s\n" "$H" "$N"
printf "  %s╚══════════════════════════════════════════════╝%s\n" "$H" "$N"

# ============================================================================
# 1. Pastikan ini Termux
# ============================================================================
judul "[1/6] Memeriksa lingkungan"

if [ -n "${TERMUX_VERSION:-}" ] || [ -d "/data/data/com.termux" ]; then
  ok "Termux terdeteksi${TERMUX_VERSION:+ (v$TERMUX_VERSION)}"
else
  warn "Ini bukan Termux. Skrip tetap jalan, tapi paket tidak akan dipasang otomatis."
  info "Kalau di Linux biasa, langsung lompat ke langkah npm install."
fi

# ============================================================================
# 2. Pasang paket dasar
# ============================================================================
judul "[2/6] Memasang paket yang dibutuhkan"

# Periksa dulu: kalau curl rusak, `pkg` ikut rusak (pkg memanggil curl).
sudo_ok=1
if curl_rusak; then
  if [ "$(curl_rusak && echo rusak)" = "rusak" ] && command -v apt-get >/dev/null 2>&1; then
    perbaiki_termux
  else
    warn "curl tidak bisa dipakai dan apt tidak ada."
    info "Pasang Termux ulang dari F-Droid, lalu jalankan skrip ini lagi."
  fi
fi

# pastikan wget tersedia sebagai jalur cadangan unduhan (tidak butuh libcurl)
if ! command -v wget >/dev/null 2>&1 && ada_apt; then
  aptget install wget >$LOG_FIX 2>&1 || true
fi

if command -v pkg >/dev/null 2>&1; then
  if curl_rusak; then
    info "pkg butuh curl — memakai apt langsung"
    aptget update >$LOG_PKG 2>&1 || warn "apt update ada peringatan — lanjut saja"
  else
    info "Menjalankan pkg update (bisa 1-2 menit)…"
    if ! pkg update -y >$LOG_PKG 2>&1; then
      warn "pkg update ada peringatan — lanjut saja"
    fi
  fi

  PERLU=""
  command -v node >/dev/null 2>&1 || PERLU="$PERLU nodejs-lts"
  command -v curl >/dev/null 2>&1 || PERLU="$PERLU curl"
  command -v tar  >/dev/null 2>&1 || PERLU="$PERLU tar"
  [ "$PAKAI_TAR" -eq 0 ] && { command -v git >/dev/null 2>&1 || PERLU="$PERLU git"; }

  if [ -n "$PERLU" ]; then
    info "Memasang:$PERLU"
    # shellcheck disable=SC2086
    if pkg install -y $PERLU >>$LOG_PKG 2>&1; then
      ok "Paket terpasang:$PERLU"
    # shellcheck disable=SC2086
    elif ada_apt && aptget install $PERLU >>$LOG_PKG 2>&1; then
      ok "Paket terpasang lewat apt:$PERLU"
    else
      err "Gagal memasang paket. Coba manual:  pkg install $PERLU"
      info "Kalau muncul error library/openssl, jalankan dulu:"
      info "  apt update && apt full-upgrade -y"
      info "Log: $LOG_PKG"
      exit 1
    fi
  else
    ok "Semua paket sudah ada"
  fi

  if [ -z "${TERMUX_VERSION:-}" ] && [ -d "/data/data/com.termux" ]; then
    info "Tips: jalankan  termux-setup-storage  sekali, supaya bisa akses folder Downloads"
  fi
else
  info "pkg tidak ditemukan — lewati pemasangan paket"
fi

for alat in node npm; do
  if command -v "$alat" >/dev/null 2>&1; then
    ok "$alat $($alat --version 2>/dev/null | head -1)"
  else
    err "$alat tidak ditemukan. Pasang dulu:  pkg install nodejs-lts"
    exit 1
  fi
done

# versi Node minimum (butuh >= 18 untuk fetch & modul ES modern)
NODE_MAYOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)
if [ "$NODE_MAYOR" -lt 18 ]; then
  err "Node versi $NODE_MAYOR terlalu tua. Butuh >= 18."
  info "Jalankan:  pkg install nodejs-lts"
  exit 1
fi

# ============================================================================
# 3. Ambil kode
# ============================================================================
judul "[3/6] Mengambil kode ALMAR IQ"

if [ -d "$TUJUAN/.git" ] || [ -f "$TUJUAN/almar-iq/server.js" ]; then
  ok "Folder sudah ada: $TUJUAN"
  if [ -d "$TUJUAN/.git" ] && command -v git >/dev/null 2>&1; then
    info "Memperbarui (git pull)…"
    if ( cd "$TUJUAN" && git pull --ff-only >$LOG_GIT 2>&1 ); then
      ok "Kode diperbarui"
    else
      warn "git pull gagal — pakai versi yang sudah ada"
    fi
  fi
else
  mkdir -p "$(dirname "$TUJUAN")"

  BERHASIL=0

  # cara A: clone langsung
  if [ "$PAKAI_TAR" -eq 0 ] && command -v git >/dev/null 2>&1; then
    info "Cara A: git clone (branch $BRANCH_UTAMA)…"
    if git clone --depth 1 --branch "$BRANCH_UTAMA" \
        "https://github.com/$REPO.git" "$TUJUAN" >$LOG_GIT 2>&1; then
      ok "Berhasil clone"
      BERHASIL=1
    else
      warn "Cara A gagal — coba cara B"
    fi
  fi

  # cara B: unduh tar.gz (tidak butuh git)
  if [ "$BERHASIL" -eq 0 ]; then
    for BR in "$BRANCH_UTAMA" "$BRANCH_CADANGAN"; do
      info "Cara B: unduh tar.gz (branch $BR…)"
      URL="https://codeload.github.com/$REPO/tar.gz/refs/heads/$BR"
      if unduh "$URL" $SRC_TAR; then
        rm -rf "$TUJUAN"
        mkdir -p "$TUJUAN"
        if tar xzf $SRC_TAR -C "$TUJUAN" --strip-components=1; then
          rm -f $SRC_TAR
          ok "Berhasil diunduh (${BR})"
          BERHASIL=1
          break
        fi
      fi
    done
  fi

  # cara C: zip (kalau tar gagal)
  if [ "$BERHASIL" -eq 0 ]; then
    for BR in "$BRANCH_UTAMA" "$BRANCH_CADANGAN"; do
      info "Cara C: unduh zip (branch $BR…)"
      URL="https://codeload.github.com/$REPO/zip/refs/heads/$BR"
      if unduh "$URL" $SRC_ZIP; then
        if command -v unzip >/dev/null 2>&1 || pkg install -y unzip >/dev/null 2>&1; then
          rm -rf "$TUJUAN"; mkdir -p "$TUJUAN"
          unzip -q $SRC_ZIP -d $SRC_UNZ &&
            cp -a $SRC_UNZ/*/. "$TUJUAN"/ &&
            rm -rf $SRC_UNZ $SRC_ZIP
          ok "Berhasil diunduh (${BR})"
          BERHASIL=1
          break
        fi
      fi
    done
  fi

  if [ "$BERHASIL" -eq 0 ]; then
    err "Semua cara gagal mengambil kode."
    info "Kemungkinan penyebab:"
    info "  · tidak ada internet  → cek:  wget -qO- https://github.com >/dev/null && echo ok"
    info "  · repo private        → pakai token GitHub"
    info "  · kuota habis         → coba lagi nanti"
    exit 1
  fi
fi

PROYEK="$TUJUAN/almar-iq"

if [ ! -f "$PROYEK/server.js" ]; then
  err "Folder almar-iq/ tidak ditemukan di $TUJUAN"
  info "Kalau kamu mengunduh branch 'main', ALMAR IQ mungkin belum di-merge ke sana."
  info "Coba:  bash install-termux.sh --tar   dengan BRANCH_UTAMA di dalam skrip."
  exit 1
fi
ok "Proyek ditemukan: $PROYEK"

# ============================================================================
# 4. npm install
# ============================================================================
judul "[4/6] Memasang dependensi (npm install)"
cd "$PROYEK" || exit 1

if [ -d node_modules ] && [ -d node_modules/openai ]; then
  ok "node_modules sudah ada — dilewati"
else
  info "Butuh beberapa menit di HP. Jangan tutup Termux."
  if npm install --no-audit --no-fund --loglevel=error; then
    ok "Dependensi terpasang"
  else
    err "npm install gagal"
    info "Coba langkah manual ini:"
    info "  cd $PROYEK"
    info "  npm cache clean --force"
    info "  npm install --no-audit --no-fund"
    exit 1
  fi
fi

# ============================================================================
# 5. API key
# ============================================================================
judul "[5/6] Memasang API key"

if [ -f .env ] && grep -qE "^(EXPERIENTIAL_API_KEY|FREELMAPI_API_KEY|OPENROUTER_API_KEY|KILO_API_KEY|AI_GATEWAY_API_KEY)=." .env 2>/dev/null; then
  ok ".env sudah berisi key"
else
  info "Belum ada key. Sekarang jalankan pemasangnya."
  info "Key akan diketik tersembunyi — tidak muncul di layar, tidak masuk riwayat."
  printf "\n"
  if node setup.mjs; then
    ok "Pemasang selesai"
  else
    warn "Pemasang berhenti. Jalankan sendiri kapan saja:  npm run setup"
  fi
fi

# ============================================================================
# 6. Selesai
# ============================================================================
judul "[6/6] Selesai"

printf "\n  %sCara memakai%s\n" "$H" "$N"
printf "    cd %s\n" "$PROYEK"
printf "    npm start          %s→  http://localhost:3000%s\n" "$DIM" "$N"
printf "    npm run check      %scek ulang key%s\n" "$DIM" "$N"
printf "    npm run setup      %sganti key%s\n" "$DIM" "$N"
printf "\n"
printf "  %sMembuka UI di HP%s\n" "$H" "$N"
printf "    Buka Chrome → ketik:  localhost:3000\n"
printf "\n"
printf "  %sKalau mau dibuka dari HP/laptop lain di Wi-Fi yang sama%s\n" "$H" "$N"
printf "    HOST=0.0.0.0 npm start\n"
printf "    Lalu di perangkat lain buka:  http://<IP-HP-lu>:3000\n"
printf "    IP bisa dilihat dari:         ifconfig wlan0 | grep inet\n"
printf "\n"
printf "  %sCatatan penting%s\n" "$H" "$N"
printf "    · Server berhenti kalau Termux ditutup atau sesi keluar\n"
printf "    · Supaya tetap hidup: pasang Termux:Boot, atau pakai  tmux\n"
printf "    · Hemat baterai: Android bisa membekukan Termux di background\n"
printf "    · Android mematikan proses saat layar mati — aktifkan 'Battery: Unrestricted'\n"
printf "    · File .env HANYA di HP ini, izin 600, sudah di-gitignore\n"
printf "\n"
printf "  %sKalau curl rusak lagi (cannot locate symbol SSL_…)%s\n" "$H" "$N"
printf "    apt update && apt full-upgrade -y\n"
printf "    (kalau dpkg terputus:  dpkg --configure -a  dulu)\n"
printf "\n"

if [ -t 0 ] && [ -t 1 ]; then
  printf "  Nyalakan server sekarang? (y/N) "
  read -r JAWAB
  case "$JAWAB" in
    y|Y|ya|YA)
      printf "\n  %sServer mulai. Tekan Ctrl+C untuk berhenti.%s\n\n" "$DIM" "$N"
      exec node server.js
      ;;
    *)
      info "Oke. Nyalakan kapan saja dengan:  cd $PROYEK && npm start"
      ;;
  esac
fi
