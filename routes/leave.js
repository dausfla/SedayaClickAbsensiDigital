// routes/leave.js
// Modul Jatah Cuti Tahunan.
// - Karyawan: lihat sisa jatah & riwayat cuti miliknya sendiri.
// - Super Admin: atur siapa yang berhak cuti, jatah, penyesuaian/saldo awal, kalender libur, ekspor Excel.
// Persetujuan cuti tetap di modul Pengajuan (Admin Manager & Super Admin).

const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole, requireActiveAccount } = require('../middleware/auth');
const {
  LEAVE_START_DATE,
  LEAVE_START_YEAR,
  DEFAULT_QUOTA,
  defaultLeaveYear,
  parseYear,
  computeSummaries,
  leaveInfoForRange
} = require('../utils/leaveCalc');
const { generateLeaveXLSX } = require('../utils/leaveExport');

const router = express.Router();

const employeeOnly = [requireAuth, requireRole('employee'), requireActiveAccount];
const superOnly = [requireAuth, requireRole('super_admin'), requireActiveAccount];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(s) {
  if (!DATE_RE.test(s || '')) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function handleError(res, err, fallback) {
  if (err.status === 400) return res.status(400).json({ success: false, message: err.message });
  console.error(err);
  return res.status(500).json({ success: false, message: fallback });
}

function parseQuota(raw) {
  const q = raw === undefined || raw === null || raw === '' ? DEFAULT_QUOTA : Number(raw);
  if (!Number.isInteger(q) || q < 0 || q > 365) {
    const err = new Error('Jatah cuti harus bilangan bulat 0–365.');
    err.status = 400;
    throw err;
  }
  return q;
}

/* ------------------------------------------------------------------ */
/* Karyawan                                                            */
/* ------------------------------------------------------------------ */

/**
 * GET /api/leave/me?year=
 * Ringkasan jatah cuti + riwayat milik karyawan yang login.
 */
router.get('/me', ...employeeOnly, async (req, res) => {
  try {
    const year = parseYear(req.query.year);
    const userId = req.session.user.id;
    // Catatan hak cuti bersifat internal HRD: jangan dikirim ke karyawan.
    // eslint-disable-next-line no-unused-vars
    const { entitlement_note, ...summary } = (await computeSummaries([userId], year)).get(userId);
    res.json({
      success: true,
      leave_start_date: LEAVE_START_DATE,
      leave_start_year: LEAVE_START_YEAR,
      default_year: defaultLeaveYear(),
      summary
    });
  } catch (err) {
    handleError(res, err, 'Gagal memuat jatah cuti.');
  }
});

/**
 * GET /api/leave/preview?start_date=&end_date=
 * Hitung berapa hari jatah yang terpakai oleh rentang tanggal (untuk form pengajuan).
 */
router.get('/preview', ...employeeOnly, async (req, res) => {
  try {
    const { start_date, end_date } = req.query;
    if (!isValidDate(start_date) || !isValidDate(end_date || start_date)) {
      return res.status(400).json({ success: false, message: 'Tanggal tidak valid.' });
    }
    const info = await leaveInfoForRange(req.session.user.id, start_date, end_date || start_date);
    res.json({ success: true, info });
  } catch (err) {
    handleError(res, err, 'Gagal menghitung hari cuti.');
  }
});

/* ------------------------------------------------------------------ */
/* Super Admin                                                         */
/* ------------------------------------------------------------------ */

async function loadEmployees({ division_id, q } = {}) {
  const conditions = ["u.role = 'employee'", "u.status = 'active'"];
  const params = [];
  if (division_id && division_id !== 'all') {
    conditions.push('u.division_id = ?');
    params.push(division_id);
  }
  if (q && q.trim()) {
    conditions.push('u.full_name LIKE ?');
    params.push(`%${q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
  }
  const [rows] = await pool.query(
    `SELECT u.id, u.full_name, u.join_date, d.name AS division_name, p.name AS position_name
     FROM users u
     LEFT JOIN divisions d ON d.id = u.division_id
     LEFT JOIN positions p ON p.id = u.position_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY u.full_name ASC`,
    params
  );
  return rows;
}

/**
 * GET /api/leave/summary?year=&division_id=&q=&eligibility=all|eligible|not_eligible
 */
router.get('/summary', ...superOnly, async (req, res) => {
  try {
    const year = parseYear(req.query.year);
    const employees = await loadEmployees(req.query);
    const sums = await computeSummaries(employees.map((e) => e.id), year);

    let rows = employees.map((e) => {
      const s = sums.get(e.id);
      return {
        user_id: e.id,
        full_name: e.full_name,
        division_name: e.division_name,
        position_name: e.position_name,
        join_date: e.join_date,
        is_eligible: s.is_eligible,
        configured: s.configured,
        entitlement_inherited: s.entitlement_inherited,
        entitlement_source_year: s.entitlement_source_year,
        entitlement_note: s.entitlement_note,
        quota_days: s.quota_days,
        adjustment_days: s.adjustment_days,
        used_days: s.used_days,
        pending_days: s.pending_days,
        cuti_bersama_days: s.cuti_bersama_days,
        remaining_days: s.remaining_days
      };
    });

    if (req.query.eligibility === 'eligible') rows = rows.filter((r) => r.is_eligible);
    if (req.query.eligibility === 'not_eligible') rows = rows.filter((r) => !r.is_eligible);

    res.json({
      success: true,
      year,
      leave_start_date: LEAVE_START_DATE,
      leave_start_year: LEAVE_START_YEAR,
      default_year: defaultLeaveYear(),
      employees: rows
    });
  } catch (err) {
    handleError(res, err, 'Gagal memuat ringkasan cuti.');
  }
});

/**
 * GET /api/leave/employees/:userId?year=
 * Detail satu karyawan (riwayat pengajuan cuti, penyesuaian, cuti bersama).
 */
router.get('/employees/:userId', ...superOnly, async (req, res) => {
  try {
    const year = parseYear(req.query.year);
    const userId = Number(req.params.userId);
    const [users] = await pool.query(
      `SELECT u.id, u.full_name, u.join_date, d.name AS division_name
       FROM users u LEFT JOIN divisions d ON d.id = u.division_id WHERE u.id = ?`,
      [userId]
    );
    if (!users.length) return res.status(404).json({ success: false, message: 'Karyawan tidak ditemukan.' });
    const summary = (await computeSummaries([userId], year)).get(userId);
    res.json({ success: true, employee: users[0], summary });
  } catch (err) {
    handleError(res, err, 'Gagal memuat detail cuti karyawan.');
  }
});

async function upsertEntitlement(conn, userId, year, isEligible, quota, note, updatedBy) {
  await conn.query(
    `INSERT INTO leave_entitlements (user_id, year, is_eligible, quota_days, note, updated_by)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE is_eligible = VALUES(is_eligible), quota_days = VALUES(quota_days),
       note = VALUES(note), updated_by = VALUES(updated_by)`,
    [userId, year, isEligible ? 1 : 0, quota, note, updatedBy]
  );
}

/**
 * PUT /api/leave/entitlements/:userId
 * body: { year, is_eligible, quota_days, note, join_date }
 * Berlaku untuk tahun tsb dan otomatis berlanjut ke tahun-tahun berikutnya sampai diubah.
 */
router.put('/entitlements/:userId', ...superOnly, async (req, res) => {
  try {
    const userId = Number(req.params.userId);
    const year = parseYear(req.body.year);
    const quota = parseQuota(req.body.quota_days);
    const isEligible = req.body.is_eligible === true || req.body.is_eligible === 1 || req.body.is_eligible === '1' || req.body.is_eligible === 'true';
    const note = req.body.note ? String(req.body.note).trim().slice(0, 255) : null;

    const [users] = await pool.query("SELECT id FROM users WHERE id = ? AND role = 'employee'", [userId]);
    if (!users.length) return res.status(404).json({ success: false, message: 'Karyawan tidak ditemukan.' });

    if (req.body.join_date !== undefined) {
      const jd = req.body.join_date || null;
      if (jd && !isValidDate(jd)) return res.status(400).json({ success: false, message: 'Tanggal bergabung tidak valid.' });
      await pool.query('UPDATE users SET join_date = ? WHERE id = ?', [jd, userId]);
    }

    await upsertEntitlement(pool, userId, year, isEligible, quota, note, req.session.user.id);
    res.json({ success: true, message: 'Hak cuti karyawan berhasil disimpan.' });
  } catch (err) {
    handleError(res, err, 'Gagal menyimpan hak cuti.');
  }
});

/**
 * POST /api/leave/entitlements/bulk
 * body: { year, user_ids: [], is_eligible, quota_days }
 */
router.post('/entitlements/bulk', ...superOnly, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const year = parseYear(req.body.year);
    const quota = parseQuota(req.body.quota_days);
    const isEligible = req.body.is_eligible === true || req.body.is_eligible === 1 || req.body.is_eligible === '1' || req.body.is_eligible === 'true';
    const ids = [...new Set((Array.isArray(req.body.user_ids) ? req.body.user_ids : []).map(Number).filter(Number.isInteger))];
    if (!ids.length) return res.status(400).json({ success: false, message: 'Pilih minimal satu karyawan.' });

    const [valid] = await conn.query("SELECT id FROM users WHERE id IN (?) AND role = 'employee'", [ids]);
    await conn.beginTransaction();
    for (const u of valid) {
      await upsertEntitlement(conn, u.id, year, isEligible, quota, null, req.session.user.id);
    }
    await conn.commit();
    res.json({ success: true, message: `${valid.length} karyawan berhasil diperbarui.`, updated: valid.length });
  } catch (err) {
    await conn.rollback().catch(() => {});
    handleError(res, err, 'Gagal memperbarui hak cuti massal.');
  } finally {
    conn.release();
  }
});

/**
 * GET /api/leave/adjustments?year=&user_id=
 */
router.get('/adjustments', ...superOnly, async (req, res) => {
  try {
    const year = parseYear(req.query.year);
    const conditions = ['a.year = ?'];
    const params = [year];
    if (req.query.user_id) {
      conditions.push('a.user_id = ?');
      params.push(Number(req.query.user_id));
    }
    const [rows] = await pool.query(
      `SELECT a.id, a.user_id, a.year, a.days, a.reason, a.created_at, u.full_name, d.name AS division_name, c.full_name AS created_by_name
       FROM leave_adjustments a
       JOIN users u ON u.id = a.user_id
       LEFT JOIN divisions d ON d.id = u.division_id
       LEFT JOIN users c ON c.id = a.created_by
       WHERE ${conditions.join(' AND ')}
       ORDER BY a.created_at DESC, a.id DESC`,
      params
    );
    res.json({ success: true, adjustments: rows });
  } catch (err) {
    handleError(res, err, 'Gagal memuat penyesuaian cuti.');
  }
});

/**
 * POST /api/leave/adjustments
 * body: { user_id, year, days (+ tambah / − kurangi), reason }
 * Contoh saldo awal: karyawan sudah cuti 3 hari sebelum sistem dipakai → days = -3.
 */
router.post('/adjustments', ...superOnly, async (req, res) => {
  try {
    const year = parseYear(req.body.year);
    const userId = Number(req.body.user_id);
    const days = Number(req.body.days);
    const reason = String(req.body.reason || '').trim().slice(0, 255);
    if (!Number.isInteger(days) || days === 0 || Math.abs(days) > 365) {
      return res.status(400).json({ success: false, message: 'Jumlah hari harus bilangan bulat selain 0.' });
    }
    if (!reason) return res.status(400).json({ success: false, message: 'Keterangan wajib diisi.' });
    const [users] = await pool.query("SELECT id FROM users WHERE id = ? AND role = 'employee'", [userId]);
    if (!users.length) return res.status(404).json({ success: false, message: 'Karyawan tidak ditemukan.' });

    const [r] = await pool.query(
      'INSERT INTO leave_adjustments (user_id, year, days, reason, created_by) VALUES (?, ?, ?, ?, ?)',
      [userId, year, days, reason, req.session.user.id]
    );
    res.status(201).json({ success: true, message: 'Penyesuaian cuti tersimpan.', id: r.insertId });
  } catch (err) {
    handleError(res, err, 'Gagal menyimpan penyesuaian cuti.');
  }
});

router.delete('/adjustments/:id', ...superOnly, async (req, res) => {
  try {
    const [r] = await pool.query('DELETE FROM leave_adjustments WHERE id = ?', [Number(req.params.id)]);
    if (!r.affectedRows) return res.status(404).json({ success: false, message: 'Data tidak ditemukan.' });
    res.json({ success: true, message: 'Penyesuaian dihapus.' });
  } catch (err) {
    handleError(res, err, 'Gagal menghapus penyesuaian.');
  }
});

/**
 * GET /api/leave/holidays?year=
 */
router.get('/holidays', ...superOnly, async (req, res) => {
  try {
    const year = parseYear(req.query.year);
    const [rows] = await pool.query(
      `SELECT id, holiday_date, type, name FROM leave_holidays
       WHERE holiday_date BETWEEN ? AND ? ORDER BY holiday_date ASC`,
      [`${year}-01-01`, `${year}-12-31`]
    );
    res.json({ success: true, holidays: rows });
  } catch (err) {
    handleError(res, err, 'Gagal memuat kalender libur.');
  }
});

/**
 * POST /api/leave/holidays
 * body: { holiday_date, type: 'libur'|'cuti_bersama', name }
 */
router.post('/holidays', ...superOnly, async (req, res) => {
  try {
    const { holiday_date, type } = req.body;
    const name = String(req.body.name || '').trim().slice(0, 150);
    if (!isValidDate(holiday_date)) return res.status(400).json({ success: false, message: 'Tanggal tidak valid.' });
    if (!['libur', 'cuti_bersama'].includes(type)) return res.status(400).json({ success: false, message: 'Jenis libur tidak valid.' });
    if (!name) return res.status(400).json({ success: false, message: 'Keterangan libur wajib diisi.' });

    const [r] = await pool.query(
      `INSERT INTO leave_holidays (holiday_date, type, name, created_by) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE type = VALUES(type), name = VALUES(name)`,
      [holiday_date, type, name, req.session.user.id]
    );
    res.status(201).json({ success: true, message: 'Tanggal libur tersimpan.', id: r.insertId });
  } catch (err) {
    handleError(res, err, 'Gagal menyimpan tanggal libur.');
  }
});

router.delete('/holidays/:id', ...superOnly, async (req, res) => {
  try {
    const [r] = await pool.query('DELETE FROM leave_holidays WHERE id = ?', [Number(req.params.id)]);
    if (!r.affectedRows) return res.status(404).json({ success: false, message: 'Data tidak ditemukan.' });
    res.json({ success: true, message: 'Tanggal libur dihapus.' });
  } catch (err) {
    handleError(res, err, 'Gagal menghapus tanggal libur.');
  }
});

/**
 * GET /api/leave/export?year=&division_id=
 * Excel dengan format seperti "DATA CUTI KARYAWAN" (satu baris per karyawan yang berhak cuti).
 */
router.get('/export', ...superOnly, async (req, res) => {
  try {
    const year = parseYear(req.query.year);
    const employees = await loadEmployees(req.query);
    const sums = await computeSummaries(employees.map((e) => e.id), year);
    const rows = employees
      .map((e) => ({ ...e, summary: sums.get(e.id) }))
      .filter((r) => r.summary.is_eligible);

    const buffer = await generateLeaveXLSX(year, rows);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Data_Cuti_Karyawan_${year}.xlsx"`);
    res.send(Buffer.from(buffer));
  } catch (err) {
    handleError(res, err, 'Gagal mengekspor data cuti.');
  }
});

module.exports = router;
