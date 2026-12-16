// public/js/auth-page.js
import { apiGet, apiPost, escapeHtml } from './api.js';
import { bindInstallButton } from './pwa-register.js';

const formLogin = document.getElementById('form-login');
const formRegister = document.getElementById('form-register');
const alertBox = document.getElementById('alert-box');

const ALERT_ERROR = ['bg-light-error-container', 'text-light-on-error-container'];
const ALERT_OK = ['bg-light-success-container', 'text-light-on-success-container'];

function showAlert(message, type = 'error') {
  alertBox.textContent = message;
  alertBox.classList.remove('hidden', ...ALERT_ERROR, ...ALERT_OK);
  alertBox.classList.add(...(type === 'error' ? ALERT_ERROR : ALERT_OK));
}
function hideAlert() {
  alertBox.classList.add('hidden');
}

/* Tiga layar dalam satu halaman: Welcome -> Masuk -> Daftar.
   Memakai #hash supaya tombol Kembali di HP berjalan seperti di aplikasi. */
const VIEWS = ['welcome', 'masuk', 'daftar'];
function showView() {
  const hash = window.location.hash.slice(1);
  const name = VIEWS.includes(hash) ? hash : 'welcome';
  hideAlert();
  VIEWS.forEach((v) => document.getElementById(`view-${v}`).classList.toggle('hidden', v !== name));
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', showView);
showView();

let langkah = 0;
if (sessionStorage.getItem('sesi_berakhir')) {
  sessionStorage.removeItem('sesi_berakhir');
  showAlert('Sesi Anda sudah berakhir. Silakan masuk lagi.');
}

const goTo = (name) => { langkah += 1; window.location.hash = name; };
const goBack = (name) => {
  if (langkah > 0) { langkah -= 1; window.history.back(); } else window.location.hash = name;
};
// Halaman yang dipulihkan browser (tombol Kembali setelah masuk) dimuat ulang agar tombolnya tidak macet
window.addEventListener('pageshow', (e) => { if (e.persisted) window.location.reload(); });
document.getElementById('btn-ke-masuk').addEventListener('click', () => goTo('masuk'));
document.getElementById('btn-masuk-kembali').addEventListener('click', () => goBack('welcome'));
document.getElementById('tab-register').addEventListener('click', () => goTo('daftar'));
document.getElementById('tab-login').addEventListener('click', () => goBack('masuk'));

// Tombol Lihat / Tutup kata sandi
document.querySelectorAll('[data-lihat]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = document.getElementById(btn.dataset.lihat);
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? 'Tutup' : 'Lihat';
  });
});

function redirectByRole(role) {
  if (role === 'employee') window.location.href = '/employee/dashboard.html';
  else if (role === 'admin_manager') window.location.href = '/admin/dashboard.html';
  else if (role === 'super_admin') window.location.href = '/superadmin/dashboard.html';
}

// Cek apakah sudah login sebelumnya (mis. buka ulang PWA) -> langsung redirect.
(async () => {
  try {
    const { loggedIn, user } = await apiGet('/auth/session');
    if (loggedIn) {
      redirectByRole(user.role);
      return;
    }
  } catch (e) { /* diam saja, biarkan user login manual */ }

  // Auto-fill email jika 'Ingatkan Saya' sebelumnya aktif
  if (localStorage.getItem('remember_me') === 'true') {
    const savedEmail = localStorage.getItem('saved_email');
    const emailInput = document.getElementById('login-email');
    const rememberCheckbox = document.getElementById('login-remember-me');
    if (savedEmail && emailInput) emailInput.value = savedEmail;
    if (rememberCheckbox) rememberCheckbox.checked = true;
  }
})();

// Muat data divisi & jabatan untuk form pendaftaran.
(async () => {
  try {
    const { divisions, positions } = await apiGet('/auth/meta');
    const divSelect = document.getElementById('reg-division');
    const posSelect = document.getElementById('reg-position');
    divSelect.innerHTML = '<option value="">Pilih divisi</option>' +
      divisions.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join('');
    posSelect.innerHTML = '<option value="">Pilih jabatan</option>' +
      positions.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
  } catch (e) {
    console.error('Gagal memuat data master:', e);
  }
})();

formLogin.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert();
  const submitBtn = formLogin.querySelector('button[type="submit"]');
  const originalHtml = submitBtn.innerHTML;
  
  submitBtn.disabled = true;
  submitBtn.textContent = 'Memeriksa...';

  const emailVal = document.getElementById('login-email').value.trim();
  const passwordVal = document.getElementById('login-password').value;
  const rememberMeVal = document.getElementById('login-remember-me')?.checked || false;

  try {
    const { user } = await apiPost('/auth/login', {
      email: emailVal,
      password: passwordVal,
      remember_me: rememberMeVal
    });

    if (rememberMeVal) {
      localStorage.setItem('remember_me', 'true');
      localStorage.setItem('saved_email', emailVal);
    } else {
      localStorage.removeItem('remember_me');
      localStorage.removeItem('saved_email');
    }

    submitBtn.textContent = 'Membuka aplikasi...';
    redirectByRole(user.role);
  } catch (err) {
    showAlert(err.message);
    submitBtn.disabled = false;
    submitBtn.innerHTML = originalHtml;
  }
});

formRegister.addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert();
  const submitBtn = formRegister.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Memproses...';
  try {
    const payload = {
      full_name: document.getElementById('reg-full-name').value.trim(),
      email: document.getElementById('reg-email').value.trim(),
      password: document.getElementById('reg-password').value,
      division_id: document.getElementById('reg-division').value,
      position_id: document.getElementById('reg-position').value,
      whatsapp: document.getElementById('reg-whatsapp').value.trim(),
      address: document.getElementById('reg-address').value.trim()
    };
    const result = await apiPost('/auth/register', payload);
    showAlert(result.message, 'success');
    formRegister.reset();
    setTimeout(() => goTo('masuk'), 4000);
  } catch (err) {
    showAlert(err.message);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Daftar';
  }
});

bindInstallButton();
