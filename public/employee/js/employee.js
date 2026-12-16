import { apiGet, apiPost, apiPut, apiPostForm, apiPostFormProgress, escapeHtml } from '../../js/api.js';
import { LiveCamera } from '../../js/camera.js';
import { watchPosition, clearWatch } from '../../js/geolocation.js';
import { subscribeToPushNotifications, isPushSupported, getNotificationPermission } from '../../js/push-client.js';

const $ = (id) => document.getElementById(id);
const ikon = (nama, kelas = 'k-ikon') => `<svg class="${kelas}" aria-hidden="true"><use href="/icons/ikon.svg#${nama}"/></svg>`;

/* ---------------------------------------------------------
   Format tanggal & jam (WIB)
--------------------------------------------------------- */
const WIB = 'Asia/Jakarta';

function jakartaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: WIB }).format(new Date());
}

// "2026-12-16 07:52:10" -> "07.52" (server mengirim jam WIB sebagai teks, tanpa konversi zona waktu)
function fmtJam(teks) {
  const m = /(\d{2}):(\d{2})/.exec(teks || '');
  return m ? `${m[1]}.${m[2]}` : '–';
}

const tgl = (d) => new Date(`${String(d).slice(0, 10)}T00:00:00Z`);
function fmtTanggal(d, opts = { day: 'numeric', month: 'long', year: 'numeric' }) {
  return d ? tgl(d).toLocaleDateString('id-ID', { ...opts, timeZone: 'UTC' }) : '-';
}

// "13–15 Januari 2027", "30 Januari – 2 Februari 2027"
function fmtRentang(mulai, selesai) {
  const a = String(mulai).slice(0, 10);
  const b = String(selesai || mulai).slice(0, 10);
  if (a === b) return fmtTanggal(a);
  if (a.slice(0, 7) === b.slice(0, 7)) return `${tgl(a).getUTCDate()}–${fmtTanggal(b)}`;
  if (a.slice(0, 4) === b.slice(0, 4)) return `${fmtTanggal(a, { day: 'numeric', month: 'long' })} – ${fmtTanggal(b)}`;
  return `${fmtTanggal(a)} – ${fmtTanggal(b)}`;
}

const jumlahHari = (a, b) => Math.round((tgl(b || a) - tgl(a)) / 86400000) + 1;

function fmtDurasi(detik) {
  const menit = Math.max(0, Math.floor(detik / 60));
  return `${Math.floor(menit / 60)}j ${menit % 60}m`;
}

/* ---------------------------------------------------------
   Pemberitahuan
--------------------------------------------------------- */
const alertBox = $('alert-box');
const ALERT_ERROR = ['bg-light-error-container', 'text-light-on-error-container'];
const ALERT_OK = ['bg-light-success-container', 'text-light-on-success-container'];
let alertTimer = null;

$('alert-close-btn').addEventListener('click', hideAlert);

function showAlert(message, type = 'error') {
  $('alert-msg').textContent = message;
  alertBox.classList.remove('hidden', ...ALERT_ERROR, ...ALERT_OK);
  alertBox.classList.add(...(type === 'error' ? ALERT_ERROR : ALERT_OK));
  clearTimeout(alertTimer);
  // Pesan berhasil menutup sendiri; pesan galat tetap tampil sampai ditutup.
  if (type !== 'error') alertTimer = setTimeout(hideAlert, 6000);
}
function hideAlert() {
  clearTimeout(alertTimer);
  alertBox.classList.add('hidden');
}

/* ---------------------------------------------------------
   Navigasi: 4 menu bawah + layar lanjutan (kamera, formulir, dst.)
   Layar lanjutan masuk riwayat browser, jadi tombol Kembali di HP menutupnya.
--------------------------------------------------------- */
const navButtons = document.querySelectorAll('.nav-btn');
let currentTab = 'beranda';
let currentView = null;
let tabScroll = 0;

function renderNav() {
  document.querySelectorAll('[data-panel]').forEach((el) => {
    el.classList.toggle('hidden', Boolean(currentView) || el.id !== `panel-${currentTab}`);
  });
  document.querySelectorAll('[data-view]').forEach((el) => {
    el.classList.toggle('hidden', el.id !== `view-${currentView}`);
  });
  $('bottom-nav').classList.toggle('hidden', Boolean(currentView));
  navButtons.forEach((b) => {
    const aktif = b.dataset.nav === currentTab;
    b.classList.toggle('active', aktif);
    if (aktif) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  // Tarik-untuk-muat-ulang dimatikan di layar lanjutan supaya isian tidak hilang
  document.body.dataset.ptr = currentView ? 'off' : '';
}

function openTab(name) {
  currentTab = name;
  renderNav();
  window.scrollTo(0, 0);
}

function openView(name) {
  if (currentView === name) return;
  if (!currentView) tabScroll = window.scrollY;
  currentView = name;
  window.history.pushState({ view: name }, '');
  hideAlert();
  renderNav();
  window.scrollTo(0, 0);
}

function closeView() {
  if (currentView) window.history.back();
}

window.history.replaceState(null, '');
window.addEventListener('popstate', () => {
  if (!$('modal-attachment-viewer').classList.contains('hidden')) closeAttachmentModal();
  if (!currentView) return;
  if (currentView === 'kamera') stopCamera();
  currentView = null;
  renderNav();
  window.scrollTo(0, tabScroll);
});

navButtons.forEach((btn) => btn.addEventListener('click', () => { hideAlert(); openTab(btn.dataset.nav); }));
document.querySelectorAll('[data-kembali]').forEach((btn) => btn.addEventListener('click', closeView));
document.querySelectorAll('[data-buka]').forEach((btn) => btn.addEventListener('click', () => {
  if (btn.dataset.buka === 'kontak') fillProfileForm();
  if (btn.dataset.buka === 'sandi') loadMyPassword();
  openView(btn.dataset.buka);
}));
$('btn-all-submissions').addEventListener('click', () => openTab('pengajuan'));
$('leave-mini-card').addEventListener('click', () => openTab('pengajuan'));
$('btn-new-submission').addEventListener('click', () => openView('buat-pengajuan'));
$('roster-card').addEventListener('click', () => { openView('roster'); loadMyRosterSchedule($('my-roster-month-input').value); });

/* ---------------------------------------------------------
   Data akun
--------------------------------------------------------- */
let currentUser = null;

function renderUser() {
  const u = currentUser;
  const jabatan = u.position_name || 'Staff';
  const divisi = u.division_name || 'Umum';
  $('employee-name').textContent = u.full_name || 'Karyawan';
  $('header-role').textContent = `${jabatan}, ${divisi}`;
  $('profile-name-text').textContent = u.full_name || 'Karyawan';
  $('profile-position-text').textContent = jabatan;
  $('profile-division-text').textContent = divisi;
  $('profile-email-text').textContent = u.email || '-';
}

function fillProfileForm() {
  if (!currentUser) return;
  $('profile-name').value = currentUser.full_name || '';
  $('profile-whatsapp').value = currentUser.whatsapp || '';
  $('profile-address').value = currentUser.address || '';
}

(async () => {
  try {
    const { loggedIn, user } = await apiGet('/auth/session');
    if (!loggedIn || user.role !== 'employee') {
      window.location.href = '/index.html';
      return;
    }
    currentUser = user;
    renderUser();
    loadTodayStatus();
    loadSubmissions();
    loadTodayOvertimeStatus();
    checkAndShowPushPrompt();
  } catch (e) {
    console.error('Session Error:', e);
    window.location.href = '/index.html';
  }
})();

$('btn-logout').addEventListener('click', async () => {
  try {
    await apiPost('/auth/logout');
    window.location.href = '/index.html';
  } catch (err) {
    showAlert(err.message);
  }
});

/* ---------------------------------------------------------
   Pengingat (push notification)
--------------------------------------------------------- */
const pushBanner = $('banner-push-prompt');

function checkAndShowPushPrompt() {
  if (sessionStorage.getItem('sedaya_push_dismissed')) return;
  if (isPushSupported() && getNotificationPermission() === 'default') pushBanner.classList.remove('hidden');
}

$('btn-allow-push').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = 'Memproses...';
  try {
    if (await subscribeToPushNotifications()) pushBanner.classList.add('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Aktifkan';
  }
});
$('btn-dismiss-push').addEventListener('click', () => {
  pushBanner.classList.add('hidden');
  sessionStorage.setItem('sedaya_push_dismissed', '1');
});

// Minta izin pengingat saat tombol absen ditekan (dipanggil langsung dari klik pengguna)
function mintaIzinPush() {
  if (!isPushSupported() || getNotificationPermission() !== 'default') return;
  subscribeToPushNotifications({ silentOnDeny: true })
    .then((ok) => { if (ok) pushBanner.classList.add('hidden'); })
    .catch((err) => console.warn('[Auto-Prompt Push Error]:', err));
}

/* ---------------------------------------------------------
   Jam berjalan
--------------------------------------------------------- */
let overtimeStartedAt = null;

function tickClock() {
  const now = new Date();
  const jam = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: WIB });
  const tanggal = now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: WIB });
  $('live-clock-time').textContent = jam;
  $('camera-clock').textContent = jam;
  $('live-clock-date').textContent = tanggal;
  $('overtime-date').textContent = tanggal;
  if (overtimeStartedAt) $('display-overtime-duration').textContent = fmtDurasi((now - overtimeStartedAt) / 1000);
}
tickClock();
setInterval(tickClock, 1000);

/* ---------------------------------------------------------
   Absen hari ini
--------------------------------------------------------- */
let mode = 'clock-in';
let todayLabel = '';

function setStatusBadge(kelas, teks, icon = '') {
  const badge = $('status-badge');
  badge.className = `k-badge ${kelas}`;
  badge.innerHTML = `${icon ? ikon(icon, 'k-ikon !w-3.5 !h-3.5') : ''}<span>${teks}</span>`;
}

async function loadTodayStatus() {
  const startBtn = $('btn-start-camera');
  try {
    const { attendance, schedule, is_roster_employee: roster, work_hours: wh } = await apiGet('/attendance/today');
    const libur = Boolean(wh && wh.is_day_off);
    todayLabel = libur ? 'Libur' : `${fmtJam(wh && wh.start_time)}–${fmtJam(wh && wh.end_time)}`;
    $('display-work-hours').textContent = todayLabel;

    // Jadwal shift hanya untuk karyawan roster
    $('roster-card').classList.toggle('hidden', !roster);
    if (roster && schedule) {
      $('roster-card-value').textContent = libur
        ? 'Hari ini libur'
        : `Hari ini ${schedule.shift_name || schedule.shift_code}, ${todayLabel}`;
    }

    const masuk = attendance && attendance.clock_in_time;
    const pulang = attendance && attendance.clock_out_time;
    mode = !masuk ? 'clock-in' : !pulang ? 'clock-out' : 'done';
    $('display-clock-in').textContent = fmtJam(masuk);
    $('display-clock-out').textContent = fmtJam(pulang);

    if (mode === 'clock-in') setStatusBadge('k-badge-dark', libur ? 'Libur hari ini' : 'Belum absen');
    else if (mode === 'done') setStatusBadge('k-badge-dark', 'Selesai', 'check-circle');
    else if (attendance.status === 'late') setStatusBadge('bg-light-secondary-container text-[#452B00]', 'Terlambat');
    else setStatusBadge('bg-light-primary text-white', 'Tepat waktu', 'check-circle');

    startBtn.disabled = mode === 'done';
    startBtn.classList.toggle('hidden', mode === 'done');
    $('attendance-done').classList.toggle('hidden', mode !== 'done');
    $('start-camera-label').textContent = mode === 'clock-out' ? 'Absen Pulang' : 'Absen Masuk';
  } catch (err) {
    console.error('Gagal memuat status absensi:', err);
    setStatusBadge('k-badge-dark', 'Gagal dimuat');
    showAlert('Status absen gagal dimuat. Tarik layar ke bawah untuk memuat ulang.');
  }
}

/* ---------------------------------------------------------
   Lembur hari ini
--------------------------------------------------------- */
let overtimeMode = 'clock-in';

function setOvertimeBadge(kelas, teks) {
  const badge = $('overtime-status-badge');
  badge.className = `k-badge ${kelas}`;
  badge.textContent = teks;
}

async function loadTodayOvertimeStatus() {
  try {
    const { overtime: ot } = await apiGet('/attendance/overtime/today');
    const masuk = ot && ot.overtime_clock_in_time;
    const pulang = ot && ot.overtime_clock_out_time;
    overtimeMode = !masuk ? 'clock-in' : !pulang ? 'clock-out' : 'done';

    $('display-overtime-clock-in').textContent = fmtJam(masuk);
    $('display-overtime-clock-out').textContent = fmtJam(pulang);
    overtimeStartedAt = overtimeMode === 'clock-out' ? new Date(`${masuk.slice(0, 19).replace(' ', 'T')}+07:00`) : null;
    $('display-overtime-duration').textContent = overtimeMode === 'done' ? fmtDurasi(ot.overtime_duration_seconds || 0) : '–';
    tickClock();

    if (overtimeMode === 'clock-in') setOvertimeBadge('k-badge-idle', 'Belum mulai');
    else if (overtimeMode === 'clock-out') setOvertimeBadge('k-badge-wait', 'Sedang lembur');
    else {
      const [kelas, teks] = {
        approved: ['k-badge-ok', 'Disetujui'],
        rejected: ['k-badge-no', 'Ditolak'],
        under_review: ['k-badge-info', 'Sedang ditinjau']
      }[ot.overtime_status] || ['k-badge-wait', 'Menunggu persetujuan'];
      setOvertimeBadge(kelas, teks);
    }

    $('overtime-camera-title').textContent = {
      'clock-in': 'Mulai lembur', 'clock-out': 'Selesaikan lembur', done: 'Lembur hari ini selesai'
    }[overtimeMode];
    const tugas = overtimeMode !== 'clock-in' && ot.overtime_task_reason;
    $('overtime-task-text').classList.toggle('hidden', !tugas);
    $('overtime-task-text').textContent = tugas ? `Tugas: ${tugas}` : '';
    const catatan = overtimeMode === 'done' && ot.overtime_review_note;
    $('overtime-review-note').classList.toggle('hidden', !catatan);
    $('overtime-review-note').textContent = catatan ? `Catatan admin: ${catatan}` : '';

    $('overtime-form').classList.toggle('hidden', overtimeMode === 'done');
    $('wrapper-overtime-task-reason').classList.toggle('hidden', overtimeMode !== 'clock-in');
    $('overtime-hint').classList.toggle('hidden', overtimeMode !== 'clock-in');
    $('wrapper-overtime-work-attachment').classList.toggle('hidden', overtimeMode !== 'clock-out');
    $('start-overtime-label').textContent = overtimeMode === 'clock-out' ? 'Absen Pulang Lembur' : 'Absen Masuk Lembur';
    $('btn-start-overtime-camera').disabled = overtimeMode === 'done';
  } catch (err) {
    console.error('Gagal memuat status lembur:', err);
    setOvertimeBadge('k-badge-idle', 'Gagal dimuat');
  }
}

// Aplikasi yang dibiarkan terbuka (mis. sampai besok) diperbarui saat dibuka lagi
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !currentUser || currentView === 'kamera') return;
  loadSubmissions(true); // sekaligus memastikan sesi masih berlaku
  loadTodayStatus();
  loadTodayOvertimeStatus();
});

const otWorkFileEl = $('overtime-work-attachment');
const otFileInfoEl = $('overtime-file-info');
const otFileNameEl = $('overtime-file-name');

// Lampiran hasil kerja lembur yang SUDAH dibaca ke memori HP (dan dikecilkan bila gambar).
// Dibaca saat dipilih, bukan saat dikirim: berkas dari Google Drive/penyimpanan awan atau
// yang izinnya kedaluwarsa bisa macet dibaca di tengah unggahan -> server menunggu
// lalu 408 (terjadi 2 Des 2026). Gambar besar dikecilkan agar unggahan cepat di sinyal lemah.
let otPreparedFile = null;
const OT_MAX_BYTES = 10 * 1024 * 1024; // sama dengan batas server (uploadConfig.js)

async function kecilkanGambar(file, maxDim = 1920, quality = 0.8) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('gambar tidak bisa dibuka'));
      el.src = url;
    });
    const skala = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * skala);
    canvas.height = Math.round(img.naturalHeight * skala);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file; // tidak lebih kecil: pakai aslinya
    const nama = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], nama, { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function siapkanLampiranLembur(f) {
  // Paksa baca isi berkas sekarang (salinan di memori); gagal = berkas belum ada di HP.
  let salinan;
  try {
    salinan = new File([await f.arrayBuffer()], f.name, { type: f.type || 'application/octet-stream' });
  } catch (e) {
    throw new Error('Berkas tidak bisa dibaca. Jika berkas dari Google Drive/WhatsApp, unduh/simpan dulu ke HP lalu pilih lagi.');
  }
  if (/^image\/(jpeg|png|webp)$/.test(salinan.type) && salinan.size > 1.5 * 1024 * 1024) {
    try { salinan = await kecilkanGambar(salinan); } catch (e) { /* tetap kirim aslinya */ }
  }
  if (salinan.size > OT_MAX_BYTES) {
    throw new Error(`Ukuran berkas ${(salinan.size / 1048576).toFixed(1)} MB, maksimal 10 MB. Kecilkan/kompres dulu (mis. foto layar atau PDF yang lebih ringan).`);
  }
  return salinan;
}


otWorkFileEl.addEventListener('change', async () => {
  otPreparedFile = null;
  hideAlert();
  const f = otWorkFileEl.files[0];
  $('overtime-file-label').textContent = f ? 'Ganti berkas' : 'Pilih berkas';
  otFileInfoEl.classList.toggle('hidden', !f);
  if (!f) return;
  otFileNameEl.textContent = `${f.name} (menyiapkan...)`;
  try {
    const siap = await siapkanLampiranLembur(f);
    if (otWorkFileEl.files[0] !== f) return; // sudah diganti berkas lain
    otPreparedFile = siap;
    otFileNameEl.textContent = `${f.name} (${(siap.size / 1048576).toFixed(2)} MB)`;
  } catch (err) {
    resetLampiranLembur();
    showAlert(err.message);
  }
});

function resetLampiranLembur() {
  otWorkFileEl.value = '';
  otPreparedFile = null;
  otFileInfoEl.classList.add('hidden');
  $('overtime-file-label').textContent = 'Pilih berkas';
}

/* ---------------------------------------------------------
   Kamera: satu layar untuk absen harian dan lembur
--------------------------------------------------------- */
const videoEl = $('camera-preview');
const camera = new LiveCamera(videoEl);
const captureBtn = $('btn-capture');
let cam = null; // { kind: 'absen' | 'lembur', mode, position, watch }

function setCaptureLabel(teks) { $('capture-label').textContent = teks; }

function setGps(teks, siap = false) {
  $('gps-text').textContent = teks;
  $('gps-status').classList.toggle('text-light-primary', siap);
  $('gps-status').classList.toggle('text-light-on-surface-variant', !siap);
}

async function openCamera(kind) {
  const sesi = { kind, mode: kind === 'absen' ? mode : overtimeMode, position: null, watch: null };
  cam = sesi;
  const pulang = sesi.mode === 'clock-out';
  $('camera-title').textContent = `Absen ${pulang ? 'Pulang' : 'Masuk'}${kind === 'lembur' ? ' Lembur' : ''}`;
  $('camera-work-hours').textContent = kind === 'absen' ? (todayLabel === 'Libur' ? 'Hari libur' : `Jam kerja ${todayLabel}`) : '';
  $('note-wrapper').classList.toggle('hidden', kind !== 'absen'); // catatan lembur sudah diisi di halaman Lembur
  $('camera-placeholder').textContent = 'Membuka kamera...';
  $('camera-placeholder').classList.remove('hidden');
  captureBtn.disabled = true;
  setCaptureLabel('Ambil Foto dan Kirim');
  setGps('Mencari lokasi');
  openView('kamera');

  sesi.watch = watchPosition(
    (pos) => {
      if (cam !== sesi) return;
      sesi.position = pos;
      setGps(pos.isIpFallback ? 'Lokasi perkiraan' : 'Lokasi siap', true);
    },
    (msg) => { if (cam === sesi && !sesi.position) setGps(msg); }
  );

  try {
    await camera.start();
    if (cam !== sesi) { if (!cam) camera.stop(); return; } // layar sudah ditutup saat kamera masih dibuka
    $('camera-placeholder').classList.add('hidden');
    captureBtn.disabled = false;
  } catch (err) {
    if (cam === sesi) $('camera-placeholder').textContent = err.message;
  }
}

function stopCamera() {
  if (cam) clearWatch(cam.watch);
  cam = null;
  camera.stop();
  videoEl.srcObject = null;
}

$('btn-start-camera').addEventListener('click', () => {
  if (mode === 'done') return;
  mintaIzinPush();
  openCamera('absen');
});

$('btn-start-overtime-camera').addEventListener('click', () => {
  hideAlert();
  if (overtimeMode === 'clock-in' && !$('overtime-task-reason').value.trim()) {
    showAlert('Isi dulu tugas yang dikerjakan.');
    $('overtime-task-reason').focus();
    return;
  }
  if (overtimeMode === 'clock-out' && !otPreparedFile) {
    showAlert(otWorkFileEl.files[0]
      ? 'Berkas masih disiapkan. Tunggu sebentar, atau pilih ulang berkasnya.'
      : 'Pilih dulu berkas bukti hasil kerja.');
    return;
  }
  mintaIzinPush();
  openCamera('lembur');
});

captureBtn.addEventListener('click', async () => {
  hideAlert();
  const sesi = cam;
  if (!sesi) return;
  if (!sesi.position) {
    showAlert('Lokasi belum ditemukan. Tunggu sebentar, lalu coba lagi.');
    return;
  }

  captureBtn.disabled = true;
  setCaptureLabel('Mengirim...');
  try {
    const formData = new FormData();
    formData.append('photo', await camera.capture(), sesi.kind === 'lembur' ? 'absen-lembur.jpg' : 'absensi.jpg');
    formData.append('latitude', sesi.position.latitude);
    formData.append('longitude', sesi.position.longitude);

    let result;
    if (sesi.kind === 'absen') {
      const note = $('attendance-note').value.trim();
      if (note) formData.append('note', note);
      result = await apiPostForm(`/attendance/${sesi.mode}`, formData);
      $('attendance-note').value = '';
    } else {
      const note = $('overtime-attendance-note').value.trim();
      if (note) formData.append('note', note);
      if (sesi.mode === 'clock-in') formData.append('task_reason', $('overtime-task-reason').value.trim());
      else formData.append('work_attachment', otPreparedFile, otPreparedFile.name);
      result = await apiPostFormProgress(`/attendance/overtime/${sesi.mode}`, formData, {
        onProgress: (p) => { if (cam === sesi) setCaptureLabel(p < 100 ? `Mengirim... ${p}%` : 'Memproses...'); }
      });
      $('overtime-attendance-note').value = '';
      $('overtime-task-reason').value = '';
      resetLampiranLembur();
    }

    if (cam === sesi) closeView();
    showAlert(result.message, 'success');
    await (sesi.kind === 'absen' ? loadTodayStatus() : loadTodayOvertimeStatus());
  } catch (err) {
    showAlert(err.message);
    if (cam === sesi) {
      captureBtn.disabled = false;
      setCaptureLabel('Coba Kirim Lagi');
    }
  }
});

/* ---------------------------------------------------------
   Buat pengajuan (izin / cuti / sakit)
--------------------------------------------------------- */
const formSub = $('form-submission');
const subType = $('sub-type');
const subStart = $('sub-start');
const subEnd = $('sub-end');
const JENIS_NOTE = {
  izin: 'Izin diajukan paling lambat H-3.',
  cuti: 'Cuti diajukan paling lambat H-3.',
  sakit: 'Sakit boleh diajukan menyusul. Lampirkan foto surat dokter.'
};

function getH3MinDate() {
  const d = tgl(jakartaToday());
  d.setUTCDate(d.getUTCDate() + 3);
  return d.toISOString().slice(0, 10);
}

function setJenis(val) {
  subType.value = val;
  document.querySelectorAll('[data-jenis]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.jenis === val)));
  $('sub-type-note').textContent = JENIS_NOTE[val];
  $('wrapper-handover-cuti').classList.toggle('hidden', val !== 'cuti');
  if (val === 'sakit') subStart.removeAttribute('min'); else subStart.min = getH3MinDate();
  renderLampiranLabel();
  updateLeavePreview();
}

function renderLampiranLabel() {
  const f = $('sub-attachment').files[0];
  const sakit = subType.value === 'sakit';
  $('sub-attachment-label').textContent = f ? f.name : sakit ? 'Tambah surat dokter' : 'Tambah lampiran';
  $('sub-attachment-hint').textContent = f ? 'Ganti' : sakit ? '' : 'opsional';
}

document.querySelectorAll('[data-jenis]').forEach((b) => b.addEventListener('click', () => {
  if (b.getAttribute('aria-disabled') === 'true') {
    showAlert('Anda belum berhak cuti tahunan. Gunakan Izin bila perlu tidak masuk kerja.');
    return;
  }
  hideAlert();
  setJenis(b.dataset.jenis);
}));
$('sub-attachment').addEventListener('change', renderLampiranLabel);
subStart.addEventListener('change', () => {
  subEnd.min = subStart.value;
  if (!subEnd.value || subEnd.value < subStart.value) subEnd.value = subStart.value;
  updateLeavePreview();
});
subEnd.addEventListener('change', updateLeavePreview);

formSub.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert();
  const jenis = subType.value;
  const file = $('sub-attachment').files[0];
  if (subEnd.value < subStart.value) {
    showAlert('Tanggal selesai tidak boleh sebelum tanggal mulai.');
    return;
  }
  if (file && file.size > 10 * 1024 * 1024) {
    showAlert('Lampiran terlalu besar. Maksimal 10 MB.');
    return;
  }
  if (jenis === 'cuti' && leaveState.previewBlocked) {
    showAlert(leaveState.previewBlocked);
    return;
  }

  const submitBtn = formSub.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Mengirim...';
  try {
    const formData = new FormData();
    formData.append('type', jenis);
    formData.append('start_date', subStart.value);
    formData.append('end_date', subEnd.value);
    formData.append('reason', $('sub-reason').value);
    if (jenis === 'cuti') {
      formData.append('handover_plan', $('sub-handover-plan').value);
      formData.append('handover_to_name', $('sub-handover-to-name').value);
      formData.append('handover_to_position', $('sub-handover-to-position').value);
    }
    if (file) formData.append('attachment', file);

    const result = await apiPostForm('/submissions', formData);
    formSub.reset();
    subEnd.removeAttribute('min');
    setJenis('izin');
    currentTab = 'pengajuan';
    tabScroll = 0;
    if (currentView === 'buat-pengajuan') closeView();
    showAlert(result.message, 'success');
    await loadSubmissions();
  } catch (err) {
    showAlert(err.message);
    if (/belum berhak/i.test(err.message || '')) loadLeave();
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Kirim Pengajuan';
  }
});

/* ---------------------------------------------------------
   Jatah cuti tahunan
--------------------------------------------------------- */
const leaveState = { data: null, previewBlocked: null, previewSeq: 0 };

function updateCutiOption() {
  const blocked = !leaveState.data.summary.is_eligible;
  document.querySelector('[data-jenis="cuti"]').setAttribute('aria-disabled', String(blocked));
  $('cuti-gembok').classList.toggle('hidden', !blocked);
  if (blocked && subType.value === 'cuti') setJenis('izin');
}

function renderLeave() {
  const { summary: s, leave_start_date: mulai } = leaveState.data;
  const belumMulai = jakartaToday() < mulai;
  // Belum berhak cuti: kartu sisa cuti tidak ditampilkan sama sekali
  $('leave-card').classList.toggle('hidden', !s.is_eligible);
  $('leave-mini-card').classList.toggle('hidden', !s.is_eligible);
  if (!s.is_eligible) return;

  $('leave-card-title').textContent = `Sisa cuti ${s.year}`;
  $('leave-adjustments').classList.toggle('hidden', s.adjustments.length === 0);

  const minus = s.remaining_days < 0;
  const sisa = minus ? `Kelebihan ${Math.abs(s.remaining_days)} hari` : `${s.remaining_days} hari`;
  $('leave-card-value').textContent = sisa;
  $('leave-card-value').classList.toggle('text-light-primary', !minus);
  $('leave-card-value').classList.toggle('text-light-error', minus);
  $('leave-card-note').textContent = `${belumMulai ? `Berlaku mulai ${fmtTanggal(mulai)}. ` : ''}Sisa hangus di akhir tahun.`;
  $('leave-mini-title').textContent = minus ? `Cuti ${sisa.toLowerCase()}` : `Sisa cuti ${sisa}`;
  $('leave-mini-value').textContent = `Tahun ${s.year}${s.pending_days ? `, ${s.pending_days} hari menunggu persetujuan` : ''}`;

  const stat = (label, hari, kelas = '') => `
    <div class="min-w-0">
      <p class="text-label-sm text-light-on-surface-variant">${label}</p>
      <p class="mt-1 text-label-lg tabular-nums ${kelas}">${hari} hari</p>
    </div>`;
  $('leave-card-stats').innerHTML = stat('Jatah', s.quota_days) + stat('Terpakai', s.used_days)
    + stat('Menunggu', s.pending_days, s.pending_days ? 'text-light-secondary' : '');
  $('leave-adjustments').innerHTML = s.adjustments.map((a) => `
    <p class="flex justify-between gap-gutter-md">
      <span class="min-w-0 break-words text-light-on-surface-variant">Penyesuaian: ${escapeHtml(a.reason)}</span>
      <span class="shrink-0 text-label-md tabular-nums">${a.days > 0 ? '+' : ''}${a.days} hari</span>
    </p>`).join('');
}

async function loadLeave() {
  try {
    leaveState.data = await apiGet('/leave/me');
    renderLeave();
    updateCutiOption();
    renderSubmissions(); // jumlah hari kerja cuti berasal dari data jatah
  } catch (err) {
    console.warn('Gagal memuat jatah cuti:', err.message);
  }
}

async function updateLeavePreview() {
  const box = $('leave-preview');
  const start = subStart.value;
  const end = subEnd.value || start;
  const seq = ++leaveState.previewSeq;
  leaveState.previewBlocked = null;
  if (subType.value !== 'cuti' || !start || end < start) {
    box.classList.add('hidden');
    return;
  }
  const tampil = (html, warning = false) => {
    box.className = `rounded-lg border p-gutter-md text-body-md tabular-nums ${warning
      ? 'bg-light-secondary-container/20 border-light-secondary-container text-light-on-secondary-container'
      : 'bg-light-surface-container-low border-light-outline-variant/50'}`;
    box.innerHTML = html;
  };
  try {
    const { info } = await apiGet('/leave/preview', { start_date: start, end_date: end });
    if (seq !== leaveState.previewSeq) return;
    if (!info.applicable) {
      box.classList.add('hidden');
    } else if (!info.is_eligible) {
      leaveState.previewBlocked = 'Anda belum berhak cuti tahunan. Gunakan Izin.';
      tampil('Anda belum berhak cuti untuk tanggal ini. <button type="button" id="btn-switch-to-izin" class="block min-h-[44px] font-semibold underline cursor-pointer">Ganti ke Izin</button>', true);
      $('btn-switch-to-izin').addEventListener('click', () => setJenis('izin'));
    } else if (info.days === 0) {
      leaveState.previewBlocked = 'Tanggal yang dipilih bukan hari kerja, jadi tidak perlu cuti.';
      tampil('Tanggal ini bukan hari kerja, jadi tidak perlu cuti.', true);
    } else {
      const banyakTahun = info.years.length > 1;
      tampil(info.years.map((y) => `<p><strong class="font-semibold">${y.days} hari kerja${banyakTahun ? ` di ${y.year}` : ''}.</strong> ${y.remaining_after < 0
        ? `Melebihi sisa cuti ${Math.abs(y.remaining_after)} hari.`
        : `Bila disetujui, sisa cuti menjadi ${y.remaining_after} hari.`}</p>`).join('')
        + (info.exceeds ? '<p class="mt-1">Tetap bisa diajukan, keputusan ada pada atasan.</p>' : ''), info.exceeds);
    }
  } catch (err) {
    if (seq === leaveState.previewSeq) box.classList.add('hidden');
  }
}

setJenis('izin');

/* ---------------------------------------------------------
   Daftar pengajuan
--------------------------------------------------------- */
const JENIS = { izin: 'Izin', cuti: 'Cuti', sakit: 'Sakit' };
const STATUS = {
  approved: ['k-badge-ok', 'Disetujui'],
  rejected: ['k-badge-no', 'Ditolak'],
  under_review: ['k-badge-info', 'Ditinjau'],
  pending: ['k-badge-wait', 'Menunggu']
};
const namaJenis = (s) => JENIS[s.type] || escapeHtml(s.type);
const badgeStatus = (s) => {
  const [kelas, teks] = STATUS[s.status] || ['k-badge-idle', escapeHtml(s.status)];
  return `<span class="k-badge ${kelas}">${teks}</span>`;
};

let submissions = null;
let lastSubHash = '';

function lamaPengajuan(s) {
  if (s.type !== 'cuti') return `, ${jumlahHari(s.start_date, s.end_date)} hari`;
  const cuti = leaveState.data && leaveState.data.summary.submissions
    .find((x) => x.start_date === s.start_date && x.end_date === s.end_date);
  return cuti ? `, ${cuti.days} hari` : '';
}

function renderSubmissions() {
  if (!submissions) return;
  const kosong = '<p class="py-3">Belum ada pengajuan.</p>';

  $('recent-submissions').innerHTML = submissions.slice(0, 2).map((s) => `
    <div class="flex items-center justify-between gap-gutter-md py-3 last:pb-0">
      <div class="min-w-0">
        <p class="text-label-lg text-light-on-surface">${namaJenis(s)}</p>
        <p class="mt-1 tabular-nums">${fmtRentang(s.start_date, s.end_date)}</p>
      </div>
      ${badgeStatus(s)}
    </div>`).join('') || kosong;

  // Rincian yang sedang dibuka tetap terbuka setelah daftar diperbarui
  const terbuka = new Set([...document.querySelectorAll('#submission-list details[open]')].map((d) => d.dataset.id));
  $('submission-list').innerHTML = submissions.map((s) => {
    const serah = s.type === 'cuti' && (s.handover_plan || s.handover_to_name);
    return `
    <details data-id="${s.id}" class="group py-3 last:pb-0" ${terbuka.has(String(s.id)) ? 'open' : ''}>
      <summary class="flex items-center justify-between gap-gutter-sm min-h-[44px] cursor-pointer">
        <div class="min-w-0 flex-1">
          <p class="text-label-lg text-light-on-surface">${namaJenis(s)}</p>
          <p class="mt-1 tabular-nums">${fmtRentang(s.start_date, s.end_date)}${lamaPengajuan(s)}</p>
        </div>
        ${badgeStatus(s)}
        ${ikon('expand-more', 'k-ikon transition-transform group-open:rotate-180')}
      </summary>
      <dl class="mt-3 rounded-md bg-light-surface-container-low p-gutter-md space-y-3 break-words">
        <div><dt class="text-label-sm">Alasan</dt><dd class="text-light-on-surface">${escapeHtml(s.reason)}</dd></div>
        ${serah ? `<div><dt class="text-label-sm">Serah terima</dt><dd class="text-light-on-surface">${[
          s.handover_to_name ? `${escapeHtml(s.handover_to_name)}${s.handover_to_position ? `, ${escapeHtml(s.handover_to_position)}` : ''}` : '',
          escapeHtml(s.handover_plan || '')
        ].filter(Boolean).join('<br>')}</dd></div>` : ''}
        ${s.review_note ? `<div><dt class="text-label-sm">Catatan admin</dt><dd class="text-light-on-surface">${escapeHtml(s.review_note)}</dd></div>` : ''}
        ${s.attachment ? `<button type="button" class="btn-view-emp-attachment inline-flex items-center gap-gutter-sm min-h-[44px] text-label-md text-light-primary cursor-pointer" data-url="${escapeHtml(s.attachment.replace('/uploads/', '/secure-uploads/'))}" data-title="Lampiran ${namaJenis(s)}">${ikon('attach-file')} Lihat lampiran</button>` : ''}
      </dl>
    </details>`;
  }).join('') || kosong;
}

async function loadSubmissions(silent = false) {
  try {
    const res = await apiGet('/submissions/mine');
    const daftar = (res.submissions || []).filter((s) => s.type !== 'lembur');
    const hash = JSON.stringify(daftar);
    if (silent && hash === lastSubHash) return;
    lastSubHash = hash;
    submissions = daftar;
    renderSubmissions();
    loadLeave(); // status pengajuan berubah -> perbarui sisa jatah cuti
  } catch (err) {
    if (err.status === 401) { // sesi berakhir saat aplikasi terbuka -> langsung ke halaman Masuk
      sessionStorage.setItem('sesi_berakhir', '1');
      window.location.replace('/index.html#masuk');
      return;
    }
    if (silent || submissions) return;
    $('submission-list').innerHTML = $('recent-submissions').innerHTML = '<p class="py-3">Daftar pengajuan gagal dimuat.</p>';
  }
}

// Perubahan status dari admin langsung terlihat (tiap 4 detik, hanya saat aplikasi terbuka)
setInterval(() => { if (document.visibilityState === 'visible') loadSubmissions(true); }, 4000);

/* ---------------------------------------------------------
   Profil: kontak & alamat
--------------------------------------------------------- */
$('form-profile').addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Menyimpan...';
  const data = {
    full_name: $('profile-name').value.trim(),
    whatsapp: $('profile-whatsapp').value.trim(),
    address: $('profile-address').value.trim()
  };
  try {
    const res = await apiPost('/auth/update-profile', data);
    Object.assign(currentUser, data);
    renderUser();
    closeView();
    showAlert(res.message, 'success');
  } catch (err) {
    showAlert(err.message);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Simpan';
  }
});

/* ---------------------------------------------------------
   Profil: kata sandi
--------------------------------------------------------- */
let myPlainPassword = '';
const passDisplay = $('current-password-display');

function renderPassword(tampil) {
  passDisplay.type = tampil ? 'text' : 'password';
  passDisplay.value = tampil ? (myPlainPassword || 'Tidak tersedia') : '••••••••';
  const btn = $('btn-toggle-current-pass');
  btn.setAttribute('aria-label', tampil ? 'Sembunyikan kata sandi' : 'Lihat kata sandi');
  btn.querySelector('.icon-eye').classList.toggle('hidden', tampil);
  btn.querySelector('.icon-eye-off').classList.toggle('hidden', !tampil);
}

async function loadMyPassword() {
  renderPassword(false);
  try {
    const res = await apiGet('/auth/my-password');
    myPlainPassword = res.plain_password || '';
  } catch (err) {
    console.warn('Gagal memuat info kata sandi akun:', err);
  }
}

$('btn-toggle-current-pass').addEventListener('click', () => renderPassword(passDisplay.type === 'password'));

$('btn-copy-current-pass').addEventListener('click', async () => {
  if (!myPlainPassword) {
    showAlert('Kata sandi tidak tersedia untuk disalin.');
    return;
  }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(myPlainPassword);
    } else {
      const temp = document.createElement('input');
      temp.value = myPlainPassword;
      document.body.appendChild(temp);
      temp.select();
      document.execCommand('copy');
      document.body.removeChild(temp);
    }
    showAlert('Kata sandi disalin.', 'success');
  } catch (err) {
    showAlert('Kata sandi gagal disalin.');
  }
});

$('form-change-password').addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert();
  const newPass = $('input-new-password').value;
  const confirmPass = $('input-confirm-password').value;
  if (newPass.length < 6) {
    showAlert('Kata sandi baru minimal 6 karakter.');
    return;
  }
  if (newPass !== confirmPass) {
    showAlert('Kedua kata sandi baru tidak sama.');
    return;
  }
  const btn = $('btn-save-password');
  btn.disabled = true;
  btn.textContent = 'Menyimpan...';
  try {
    const res = await apiPut('/auth/change-password', { new_password: newPass, confirm_password: confirmPass });
    myPlainPassword = newPass;
    e.target.reset();
    closeView();
    showAlert(res.message || 'Kata sandi berhasil diganti.', 'success');
  } catch (err) {
    showAlert(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Simpan Kata Sandi';
  }
});

/* ---------------------------------------------------------
   Pratinjau lampiran
--------------------------------------------------------- */
const modalAttachment = $('modal-attachment-viewer');

function openAttachmentModal(url, title) {
  const aman = escapeHtml(url);
  $('attachment-modal-title').textContent = title;
  $('attachment-modal-download').href = url;
  $('attachment-modal-body').innerHTML = /\.(jpe?g|png|webp|gif)($|\?)/i.test(url)
    ? `<img src="${aman}" alt="${escapeHtml(title)}" class="max-h-[60vh] max-w-full object-contain" />`
    : /\.pdf($|\?)/i.test(url)
      ? `<iframe src="${aman}" title="${escapeHtml(title)}" class="w-full h-[60vh]"></iframe>`
      : '<p class="p-gutter-lg text-body-md text-light-on-surface-variant">Berkas ini tidak bisa ditampilkan di sini. Tekan Unduh untuk membukanya.</p>';
  modalAttachment.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  document.body.dataset.ptr = 'off';
}

function closeAttachmentModal() {
  modalAttachment.classList.add('hidden');
  $('attachment-modal-body').innerHTML = '';
  document.body.style.overflow = '';
  document.body.dataset.ptr = currentView ? 'off' : '';
}

document.body.addEventListener('click', (e) => {
  const btn = e.target.closest('.btn-view-emp-attachment');
  if (btn) openAttachmentModal(btn.dataset.url, btn.dataset.title || 'Lampiran');
});
$('btn-close-attachment-modal').addEventListener('click', closeAttachmentModal);
modalAttachment.addEventListener('click', (e) => { if (e.target === modalAttachment) closeAttachmentModal(); });

/* ---------------------------------------------------------
   Pencegahan Pinch Zoom & Gestur Zooming di Handphone
--------------------------------------------------------- */
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('gesturechange', (e) => e.preventDefault());
document.addEventListener('gestureend', (e) => e.preventDefault());

let lastTouchTime = 0;
document.addEventListener('touchend', (e) => {
  const now = Date.now();
  if (now - lastTouchTime <= 300) {
    e.preventDefault();
  }
  lastTouchTime = now;
}, { passive: false });

/* ---------------------------------------------------------
   Jadwal shift (karyawan roster)
--------------------------------------------------------- */
const SHIFT = {
  P: 'Pagi', S: 'Siang', R: 'Sore', VK: 'Kantor', VW: 'Kantor, PIC WA', VH: 'Setengah hari',
  PL: 'Pengelola lapangan', SAT: 'Satpam', REG: 'Reguler', L: 'Libur', OFF: 'Libur'
};
const monthInput = $('my-roster-month-input');
monthInput.addEventListener('change', () => loadMyRosterSchedule(monthInput.value));

async function loadMyRosterSchedule(bulan) {
  const box = $('my-roster-content');
  const target = bulan || jakartaToday().slice(0, 7);
  monthInput.value = target;
  box.innerHTML = '<p class="py-3">Memuat...</p>';
  try {
    const data = await apiGet('/attendance/my-roster', { month: target });
    if (monthInput.value !== target) return; // bulan sudah diganti lagi
    const jadwal = new Map((data.schedules || []).map((s) => [String(s.schedule_date).slice(0, 10), s]));
    const [y, m] = target.split('-').map(Number);
    const hariIni = jakartaToday();
    let html = '';
    for (let d = 1; d <= new Date(y, m, 0).getDate(); d += 1) {
      const tanggal = `${target}-${String(d).padStart(2, '0')}`;
      const s = jadwal.get(tanggal);
      const libur = Boolean(s && (s.is_day_off || s.shift_code === 'L' || s.shift_code === 'OFF'));
      const jamSumber = s && s.start_time ? s : data.user_shift || {};
      const isToday = tanggal === hariIni;
      html += `
        <div ${isToday ? 'id="roster-hari-ini"' : ''} class="flex items-center justify-between gap-gutter-md py-3">
          <div class="min-w-0">
            <p class="text-label-lg ${isToday ? 'text-light-primary' : 'text-light-on-surface'}">${fmtTanggal(tanggal, { weekday: 'long', day: 'numeric', month: 'long' })}${isToday ? ' (hari ini)' : ''}</p>
            <p class="mt-1 tabular-nums">${libur ? 'Tidak ada shift' : s ? `${fmtJam(jamSumber.start_time)}–${fmtJam(jamSumber.end_time)}` : 'Jadwal belum diisi'}</p>
          </div>
          ${s ? `<span class="k-badge ${libur ? 'k-badge-idle' : 'k-badge-info'}">${libur ? 'Libur' : escapeHtml(SHIFT[s.shift_code] || s.shift_code)}</span>` : ''}
        </div>`;
    }
    box.innerHTML = html;
    if (currentView === 'roster') $('roster-hari-ini')?.scrollIntoView({ block: 'center' });
  } catch (err) {
    box.innerHTML = `<p class="py-3">${escapeHtml(err.message)}</p>`;
  }
}
