// utils/leaveCalc.js
// Perhitungan jatah cuti tahunan.
//
// Aturan (disepakati dengan HRD):
// - Jatah default 12 hari per tahun, sisa hangus di akhir tahun (tidak dibawa ke tahun berikutnya).
// - Mulai berlaku LEAVE_START_DATE (default 1 Januari 2027). Cuti sebelum tanggal itu tidak dihitung.
// - Hari yang dihitung: Senin–Jumat, dikurangi tanggal merah & cuti bersama (tabel leave_holidays).
//   Karyawan roster: bila tanggal tsb ada di employee_schedules, pakai jadwalnya (hari libur roster tidak dihitung).
// - Sisa = jatah + penyesuaian (±) − cuti disetujui − cuti bersama.
// - Hak cuti per tahun mewarisi pengaturan tahun terakhir sebelumnya; belum pernah diatur = belum berhak.

const pool = require('../config/db');

const LEAVE_START_DATE = /^\d{4}-\d{2}-\d{2}$/.test(process.env.LEAVE_START_DATE || '')
  ? process.env.LEAVE_START_DATE
  : '2027-01-01';
const LEAVE_START_YEAR = Number(LEAVE_START_DATE.slice(0, 4));
const DEFAULT_QUOTA = 12;

const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

function toDateStr(v) {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function eachDate(start, end) {
  const out = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

function isWeekday(dateStr) {
  const day = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
  return day >= 1 && day <= 5;
}

function formatTanggalIndo(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${d} ${BULAN[m - 1]} ${y}`;
}

function jakartaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
}

/** Tahun yang ditampilkan bawaan: tahun berjalan, tapi tidak sebelum tahun mulai berlaku. */
function defaultLeaveYear() {
  return Math.max(Number(jakartaToday().slice(0, 4)), LEAVE_START_YEAR);
}

function parseYear(raw) {
  const y = Number(raw);
  if (!raw) return defaultLeaveYear();
  if (!Number.isInteger(y) || y < LEAVE_START_YEAR || y > 2100) {
    const err = new Error(`Tahun tidak valid (mulai ${LEAVE_START_YEAR}).`);
    err.status = 400;
    throw err;
  }
  return y;
}

/** Ambil data pendukung (libur & jadwal roster) untuk rentang tanggal tertentu. */
async function loadCalendar(userIds, start, end, conn = pool) {
  const [holidayRows] = await conn.query(
    'SELECT id, holiday_date, type, name FROM leave_holidays WHERE holiday_date BETWEEN ? AND ? ORDER BY holiday_date',
    [start, end]
  );
  const holidays = new Map(holidayRows.map((h) => [toDateStr(h.holiday_date), h]));

  const schedules = new Map(); // `${userId}|${date}` -> is_day_off
  if (userIds.length) {
    const [schedRows] = await conn.query(
      `SELECT user_id, schedule_date, is_day_off FROM employee_schedules
       WHERE user_id IN (?) AND schedule_date BETWEEN ? AND ?`,
      [userIds, start, end]
    );
    for (const r of schedRows) schedules.set(`${r.user_id}|${toDateStr(r.schedule_date)}`, Number(r.is_day_off) === 1);
  }
  return { holidays, schedules };
}

/** Apakah tanggal ini hari kerja bagi karyawan (tanpa memperhitungkan libur nasional). */
function isWorkdayFor(userId, dateStr, cal) {
  const key = `${userId}|${dateStr}`;
  if (cal.schedules.has(key)) return !cal.schedules.get(key);
  return isWeekday(dateStr);
}

/**
 * Daftar tanggal yang memotong jatah cuti untuk satu rentang pengajuan.
 * Tanggal sebelum LEAVE_START_DATE diabaikan.
 */
function countableDates(userId, start, end, cal) {
  const from = start < LEAVE_START_DATE ? LEAVE_START_DATE : start;
  if (from > end) return [];
  return eachDate(from, end).filter((d) => !cal.holidays.has(d) && isWorkdayFor(userId, d, cal));
}

/** Hak cuti efektif per user untuk tahun tertentu (mewarisi tahun terakhir <= year). */
async function loadEntitlements(userIds, year, conn = pool) {
  const result = new Map();
  if (!userIds.length) return result;
  const [rows] = await conn.query(
    `SELECT user_id, year, is_eligible, quota_days, note FROM leave_entitlements
     WHERE user_id IN (?) AND year <= ? ORDER BY user_id, year DESC`,
    [userIds, year]
  );
  for (const r of rows) {
    if (result.has(r.user_id)) continue;
    result.set(r.user_id, {
      is_eligible: Number(r.is_eligible) === 1,
      quota_days: Number(r.quota_days),
      note: r.note,
      source_year: r.year,
      inherited: r.year !== year
    });
  }
  return result;
}

/**
 * Hitung ringkasan cuti untuk beberapa karyawan pada satu tahun.
 * Mengembalikan Map userId -> ringkasan (termasuk daftar tanggal & riwayat pengajuan).
 */
async function computeSummaries(userIds, year, conn = pool) {
  const out = new Map();
  if (!userIds.length) return out;

  const yStart = `${year}-01-01` < LEAVE_START_DATE ? LEAVE_START_DATE : `${year}-01-01`;
  const yEnd = `${year}-12-31`;

  const [ents, cal, [subRows], [adjRows]] = await Promise.all([
    loadEntitlements(userIds, year, conn),
    loadCalendar(userIds, yStart, yEnd, conn),
    conn.query(
      `SELECT id, user_id, start_date, end_date, status, reason, review_note, created_at
       FROM submissions
       WHERE type = 'cuti' AND user_id IN (?) AND status IN ('pending','under_review','approved','rejected')
         AND start_date <= ? AND end_date >= ?
       ORDER BY start_date ASC, id ASC`,
      [userIds, yEnd, yStart]
    ),
    conn.query(
      `SELECT a.id, a.user_id, a.days, a.reason, a.created_at, c.full_name AS created_by_name
       FROM leave_adjustments a LEFT JOIN users c ON c.id = a.created_by
       WHERE a.user_id IN (?) AND a.year = ? ORDER BY a.created_at ASC, a.id ASC`,
      [userIds, year]
    )
  ]);

  const cutiBersama = [...cal.holidays.values()]
    .filter((h) => h.type === 'cuti_bersama')
    .map((h) => ({ date: toDateStr(h.holiday_date), name: h.name }));

  for (const uid of userIds) {
    const ent = ents.get(uid) || { is_eligible: false, quota_days: DEFAULT_QUOTA, note: null, source_year: null, inherited: false };
    out.set(uid, {
      user_id: uid,
      year,
      is_eligible: ent.is_eligible,
      quota_days: ent.quota_days,
      entitlement_note: ent.note,
      entitlement_source_year: ent.source_year,
      entitlement_inherited: ent.inherited,
      configured: ent.source_year !== null,
      adjustment_days: 0,
      used_days: 0,
      pending_days: 0,
      cuti_bersama_days: 0,
      remaining_days: 0,
      used_dates: [],
      cuti_bersama: [],
      submissions: [],
      adjustments: []
    });
  }

  for (const s of subRows) {
    const sum = out.get(s.user_id);
    const start = toDateStr(s.start_date) < yStart ? yStart : toDateStr(s.start_date);
    const end = toDateStr(s.end_date) > yEnd ? yEnd : toDateStr(s.end_date);
    const dates = countableDates(s.user_id, start, end, cal);
    sum.submissions.push({
      id: s.id,
      start_date: toDateStr(s.start_date),
      end_date: toDateStr(s.end_date),
      status: s.status,
      reason: s.reason,
      review_note: s.review_note,
      created_at: s.created_at,
      days: dates.length
    });
    if (s.status === 'approved') {
      sum.used_days += dates.length;
      sum.used_dates.push(...dates);
    } else if (s.status === 'pending' || s.status === 'under_review') {
      sum.pending_days += dates.length;
    }
  }

  for (const a of adjRows) {
    const sum = out.get(a.user_id);
    sum.adjustment_days += Number(a.days);
    sum.adjustments.push({ id: a.id, days: Number(a.days), reason: a.reason, created_at: a.created_at, created_by_name: a.created_by_name });
  }

  for (const sum of out.values()) {
    if (sum.is_eligible) {
      // Cuti bersama memotong jatah hanya pada hari kerja karyawan tsb & bila tidak sudah tercatat sebagai cuti.
      const used = new Set(sum.used_dates);
      sum.cuti_bersama = cutiBersama.filter((cb) => isWorkdayFor(sum.user_id, cb.date, { schedules: cal.schedules }) && !used.has(cb.date));
      sum.cuti_bersama_days = sum.cuti_bersama.length;
    }
    sum.used_dates = [...new Set(sum.used_dates)].sort();
    sum.remaining_days = sum.quota_days + sum.adjustment_days - sum.used_days - sum.cuti_bersama_days;
  }
  return out;
}

/**
 * Informasi jatah untuk satu pengajuan cuti (dipakai kartu persetujuan & validasi pengajuan).
 * Hanya bagian rentang yang jatuh di/ setelah LEAVE_START_DATE yang dihitung, dipecah per tahun.
 */
async function leaveInfoForRange(userId, start, end, { excludeSubmissionId = null, conn = pool } = {}) {
  start = toDateStr(start);
  end = toDateStr(end);
  if (!start || !end || end < LEAVE_START_DATE) return { applicable: false };

  const from = start < LEAVE_START_DATE ? LEAVE_START_DATE : start;
  const cal = await loadCalendar([userId], from, end, conn);
  const dates = countableDates(userId, from, end, cal);

  const years = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(end.slice(0, 4)); y++) years.push(y);

  const perYear = [];
  for (const y of years) {
    const days = dates.filter((d) => d.startsWith(`${y}-`)).length;
    const sum = (await computeSummaries([userId], y, conn)).get(userId);
    let remainingBefore = sum.remaining_days;
    let otherPending = sum.pending_days;
    // Keluarkan pengajuan ini sendiri dari angka "sebelum" dan dari "pengajuan lain yang menunggu".
    if (excludeSubmissionId) {
      const own = sum.submissions.find((s) => s.id === excludeSubmissionId);
      if (own && own.status === 'approved') remainingBefore += own.days;
      if (own && (own.status === 'pending' || own.status === 'under_review')) otherPending -= own.days;
    }
    perYear.push({
      year: y,
      days,
      is_eligible: sum.is_eligible,
      configured: sum.configured,
      quota_days: sum.quota_days,
      remaining_before: remainingBefore,
      remaining_after: remainingBefore - days,
      pending_days: otherPending
    });
  }

  return {
    applicable: true,
    days: dates.length,
    is_eligible: perYear.every((p) => p.is_eligible),
    exceeds: perYear.some((p) => p.remaining_after < 0),
    years: perYear
  };
}

/** Tambahkan field leave_info pada baris pengajuan bertipe cuti. */
async function attachLeaveInfo(rows) {
  for (const row of rows) {
    if (row.type !== 'cuti') continue;
    try {
      row.leave_info = await leaveInfoForRange(row.user_id, row.start_date, row.end_date, { excludeSubmissionId: row.id });
    } catch (err) {
      console.warn('[LEAVE] Gagal menghitung info cuti:', err.message);
    }
  }
  return rows;
}

module.exports = {
  LEAVE_START_DATE,
  LEAVE_START_YEAR,
  DEFAULT_QUOTA,
  toDateStr,
  formatTanggalIndo,
  defaultLeaveYear,
  parseYear,
  computeSummaries,
  leaveInfoForRange,
  attachLeaveInfo
};
