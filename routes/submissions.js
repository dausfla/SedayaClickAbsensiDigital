// routes/submissions.js
// Step 3: Formulir Pengajuan Izin / Cuti / Sakit oleh karyawan.
// Karyawan HANYA boleh melihat daftar pengajuannya sendiri (bukan rekap divisi/semua orang).

const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole, requireActiveAccount } = require('../middleware/auth');
const { uploadSubmissionAttachment } = require('../utils/uploadConfig');
const { leaveInfoForRange, computeSummaries, defaultLeaveYear } = require('../utils/leaveCalc');

const router = express.Router();

/**
 * POST /api/submissions
 * multipart/form-data: type, start_date, end_date, reason, attachment(optional file)
 */
router.post(
  '/',
  requireAuth,
  requireRole('employee'),
  requireActiveAccount,
  uploadSubmissionAttachment.single('attachment'),
  async (req, res) => {
    try {
      const { type, start_date, end_date, start_time, end_time, reason, handover_plan, handover_to_name, handover_to_position } = req.body;
      const userId = req.session.user.id;

      if (!type || !['izin', 'cuti', 'sakit', 'lembur'].includes(type)) {
        return res.status(400).json({ success: false, message: 'Jenis pengajuan tidak valid.' });
      }

      const effectiveStartDate = start_date || req.body.overtime_date;
      const effectiveEndDate = end_date || effectiveStartDate;

      if (!effectiveStartDate || !reason || !reason.trim()) {
        return res.status(400).json({ success: false, message: 'Tanggal dan alasan wajib diisi.' });
      }
      if (new Date(effectiveEndDate) < new Date(effectiveStartDate)) {
        return res.status(400).json({ success: false, message: 'Tanggal selesai tidak boleh sebelum tanggal mulai.' });
      }

      if (type === 'lembur' && (!start_time || !end_time)) {
        return res.status(400).json({ success: false, message: 'Jam mulai dan jam selesai lembur wajib diisi.' });
      }

      // Aturan Bisnis URF: Pengajuan cuti atau izin operasional wajib diajukan minimal H-3 sebelum tanggal pelaksanaan (sakit dikecualikan)
      if (['cuti', 'izin'].includes(type)) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const targetDate = new Date(effectiveStartDate);
        targetDate.setHours(0, 0, 0, 0);
        const diffTime = targetDate.getTime() - today.getTime();
        const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
        if (diffDays < 3) {
          return res.status(400).json({
            success: false,
            message: 'Pengajuan cuti dan izin operasional wajib diajukan minimal H-3 sebelum tanggal pelaksanaan.'
          });
        }
      }

      // Jatah cuti tahunan: hanya karyawan yang berhak yang boleh mengajukan cuti, termasuk untuk
      // tanggal sebelum LEAVE_START_DATE (dinilai dari hak cuti tahun berjalan).
      // Karyawan yang belum berhak diarahkan memakai pengajuan Izin.
      if (type === 'cuti') {
        const info = await leaveInfoForRange(userId, effectiveStartDate, effectiveEndDate);
        const isEligible = info.applicable
          ? info.is_eligible
          : (await computeSummaries([userId], defaultLeaveYear())).get(userId).is_eligible;
        if (!isEligible) {
          return res.status(400).json({
            success: false,
            code: 'LEAVE_NOT_ELIGIBLE',
            message: 'Anda belum berhak mengambil cuti tahunan. Silakan gunakan pengajuan Izin.'
          });
        }
        if (info.applicable && info.days === 0) {
          return res.status(400).json({
            success: false,
            message: 'Tanggal yang dipilih tidak mengandung hari kerja (akhir pekan / libur), tidak perlu mengajukan cuti.'
          });
        }
      }

      const attachmentPath = req.file ? `/uploads/submissions/${req.file.filename}` : null;

      const finalHandoverPlan = type === 'cuti' && handover_plan ? handover_plan.trim() : null;
      const finalHandoverToName = type === 'cuti' && handover_to_name ? handover_to_name.trim() : null;
      const finalHandoverToPos = type === 'cuti' && handover_to_position ? handover_to_position.trim() : null;

      const [result] = await pool.query(
        `INSERT INTO submissions (user_id, type, start_date, end_date, start_time, end_time, reason, attachment, handover_plan, handover_to_name, handover_to_position, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
        [userId, type, effectiveStartDate, effectiveEndDate, start_time || null, end_time || null, reason.trim(), attachmentPath, finalHandoverPlan, finalHandoverToName, finalHandoverToPos]
      );

      res.status(201).json({
        success: true,
        message: type === 'lembur' 
          ? 'Pengajuan lembur berhasil dikirim dan menunggu persetujuan Admin Manager.' 
          : 'Pengajuan berhasil dikirim dan menunggu persetujuan Admin Manager.',
        submission_id: result.insertId
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ success: false, message: 'Gagal mengirim pengajuan.' });
    }
  }
);

/**
 * GET /api/submissions/mine
 * Daftar pengajuan milik user yang login.
 */
router.get('/mine', requireAuth, requireRole('employee'), requireActiveAccount, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, type, start_date, end_date, start_time, end_time, reason, attachment, handover_plan, handover_to_name, handover_to_position, status, review_note, reviewed_at, created_at
       FROM submissions WHERE user_id = ? ORDER BY created_at DESC`,
      [req.session.user.id]
    );
    res.json({ success: true, submissions: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Gagal memuat daftar pengajuan.' });
  }
});

module.exports = router;
