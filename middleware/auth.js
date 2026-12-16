// middleware/auth.js
// Middleware autentikasi berbasis session + Role-Based Access Control (RBAC).

/**
 * Memastikan user sudah login (ada session aktif).
 */
function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ success: false, message: 'Anda belum login. Silakan login terlebih dahulu.' });
  }
  next();
}

/**
 * Membatasi akses hanya untuk role tertentu.
 * Penggunaan: requireRole('super_admin') atau requireRole('super_admin', 'admin_manager')
 */
function requireRole(...allowedRoles) {
  const flatRoles = allowedRoles.flat(Infinity);
  return (req, res, next) => {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ success: false, message: 'Anda belum login.' });
    }
    if (!flatRoles.includes(req.session.user.role)) {
      return res.status(403).json({ success: false, message: 'Anda tidak memiliki akses ke fitur ini.' });
    }
    next();
  };
}

/**
 * Memastikan akun berstatus 'active'. Akun 'pending' atau 'inactive' ditolak
 * walaupun kredensial login benar (dicek lagi di sini untuk jaga-jaga jika
 * status berubah setelah session dibuat).
 */
function requireActiveAccount(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ success: false, message: 'Anda belum login.' });
  }
  if (req.session.user.status !== 'active') {
    return res.status(403).json({ success: false, message: 'Akun Anda belum aktif. Hubungi Super Admin.' });
  }
  next();
}

// Semua karyawan yang login sebelum waktu ini diminta login ulang begitu waktunya tiba.
// Admin & super admin tidak terpengaruh. Majukan tanggalnya bila perlu mengeluarkan karyawan lagi.
const EMPLOYEE_RELOGIN_AT = Date.parse(process.env.EMPLOYEE_RELOGIN_AT || '2026-12-16T18:00:00+07:00');

function forceEmployeeRelogin(req, res, next) {
  const s = req.session;
  if (!s || !s.user || s.user.role !== 'employee') return next();
  if (Date.now() < EMPLOYEE_RELOGIN_AT || (s.loginAt || 0) >= EMPLOYEE_RELOGIN_AT) return next();
  // Ganti dengan session kosong (bukan destroy) supaya login pada request yang sama tetap bisa jalan
  s.regenerate(next);
}

module.exports = { forceEmployeeRelogin, requireAuth, requireRole, requireActiveAccount };
