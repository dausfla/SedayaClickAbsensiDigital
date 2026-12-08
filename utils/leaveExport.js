// utils/leaveExport.js
// Ekspor jatah cuti mengikuti format spreadsheet manual "DATA CUTI KARYAWAN":
// No | NAMA | JOIN DATE | Cuti Yang Terpakai | slot 1–6 (Januari - Juni) | slot 7–12 (Juli - Desember) | Mines Cuti | Sisa Cuti
// Bila jatah < 12, slot di depan dibiarkan kosong; tanggal cuti yang melebihi jatah masuk kolom "Mines Cuti".

const ExcelJS = require('exceljs');
const { formatTanggalIndo, toDateStr } = require('./leaveCalc');

const BORDER = { style: 'thin', color: { argb: 'FF94A3B8' } };
const ALL_BORDERS = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER };

async function generateLeaveXLSX(year, rows) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SedayaClick';
  const ws = wb.addWorksheet(`Cuti ${year}`, { views: [{ state: 'frozen', xSplit: 4, ySplit: 2 }] });

  // Siapkan isi slot per karyawan terlebih dulu agar jumlah kolom bisa dihitung.
  const prepared = rows.map((r) => {
    const s = r.summary;
    const items = [
      ...s.used_dates.map((d) => ({ date: d, label: formatTanggalIndo(d) })),
      ...s.cuti_bersama.map((cb) => ({ date: cb.date, label: `${formatTanggalIndo(cb.date)} (Cuti Bersama)` }))
    ].sort((a, b) => a.date.localeCompare(b.date));
    const capacity = Math.max(0, s.quota_days + s.adjustment_days);
    return { r, s, items, capacity };
  });

  const mainSlots = Math.max(12, ...prepared.map((p) => p.capacity));
  const half = Math.ceil(mainSlots / 2);
  const minusSlots = Math.max(4, ...prepared.map((p) => Math.max(0, p.items.length - p.capacity)));

  const firstSlotCol = 5;
  const minusCol = firstSlotCol + mainSlots;
  const sisaCol = minusCol + minusSlots;

  // Baris 1: judul kelompok kolom
  const h1 = ws.getRow(1);
  h1.getCell(1).value = 'No';
  h1.getCell(2).value = 'NAMA';
  h1.getCell(3).value = 'JOIN DATE';
  h1.getCell(4).value = 'Cuti Yang Terpakai';
  h1.getCell(firstSlotCol).value = `Januari - Juni ${year}`;
  h1.getCell(firstSlotCol + half).value = `Juli - Desember ${year}`;
  h1.getCell(minusCol).value = 'Mines Cuti';
  h1.getCell(sisaCol).value = 'Sisa Cuti';
  for (const c of [1, 2, 3, 4, sisaCol]) ws.mergeCells(1, c, 2, c);
  ws.mergeCells(1, firstSlotCol, 1, firstSlotCol + half - 1);
  ws.mergeCells(1, firstSlotCol + half, 1, minusCol - 1);
  ws.mergeCells(1, minusCol, 1, sisaCol - 1);

  // Baris 2: nomor slot
  const h2 = ws.getRow(2);
  for (let i = 0; i < mainSlots; i++) h2.getCell(firstSlotCol + i).value = i + 1;
  for (let i = 0; i < minusSlots; i++) h2.getCell(minusCol + i).value = i + 1;

  for (const row of [h1, h2]) {
    for (let c = 1; c <= sisaCol; c++) {
      const cell = row.getCell(c);
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = ALL_BORDERS;
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: c >= minusCol && c < sisaCol ? 'FFFECACA' : 'FFE2E8F0' }
      };
    }
  }
  h1.height = 30;

  prepared.forEach((p, idx) => {
    const row = ws.getRow(idx + 3);
    row.getCell(1).value = idx + 1;
    row.getCell(2).value = p.r.full_name;
    row.getCell(3).value = p.r.join_date ? formatTanggalIndo(toDateStr(p.r.join_date)) : '';
    row.getCell(4).value = p.s.used_days + p.s.cuti_bersama_days;

    const capacityInMain = Math.min(p.capacity, mainSlots);
    const blanks = mainSlots - capacityInMain;
    p.items.forEach((it, i) => {
      if (i < capacityInMain) {
        row.getCell(firstSlotCol + blanks + i).value = it.label;
      } else {
        row.getCell(minusCol + (i - capacityInMain)).value = it.label;
      }
    });
    row.getCell(sisaCol).value = p.s.remaining_days;

    for (let c = 1; c <= sisaCol; c++) {
      const cell = row.getCell(c);
      cell.border = ALL_BORDERS;
      cell.alignment = { vertical: 'middle', horizontal: c === 2 ? 'left' : 'center', wrapText: c >= firstSlotCol };
      if (c >= firstSlotCol && c < firstSlotCol + blanks) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      }
    }
    if (p.s.remaining_days < 0) row.getCell(sisaCol).font = { bold: true, color: { argb: 'FFDC2626' } };
  });

  ws.getColumn(1).width = 5;
  ws.getColumn(2).width = 28;
  ws.getColumn(3).width = 18;
  ws.getColumn(4).width = 12;
  for (let c = firstSlotCol; c < sisaCol; c++) ws.getColumn(c).width = 17;
  ws.getColumn(sisaCol).width = 10;

  return wb.xlsx.writeBuffer();
}

module.exports = { generateLeaveXLSX };
