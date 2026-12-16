// Styled Excel files (borders, merged cells, print layout) with ExcelJS.
// ExcelJS is ~1 MB, so it is loaded from the CDN only when someone downloads such a file.
import { EXCELJS_URL } from './config.js';

let loading = null;
export function excel() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  if (!loading) {
    loading = new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = EXCELJS_URL;
      s.onload = () => (window.ExcelJS ? ok(window.ExcelJS) : fail(new Error('Excel library did not load.')));
      s.onerror = () => { loading = null; fail(new Error('Could not load the Excel library. Check the internet connection.')); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function toBlob(wb) {
  return new Blob([await wb.xlsx.writeBuffer()], { type: XLSX_TYPE });
}

export function saveBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// Share the file through the phone's share sheet (Gmail, WhatsApp, Outlook…) when the browser can.
export async function shareFile(blob, filename, title, text) {
  const file = new File([blob], filename, { type: XLSX_TYPE });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title, text }); return 'shared'; }
    catch (e) { if (e?.name === 'AbortError') return 'cancelled'; }
  }
  return 'unsupported';
}

// ---------- small style helpers ----------
export const thin = { style: 'thin' };
export const medium = { style: 'medium' };
export const box = (b = thin) => ({ top: b, left: b, bottom: b, right: b });
export const FILL = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

// Set a value (and optional style) on a cell or a merged range like 'A1:I1'.
export function put(ws, range, value, style = {}) {
  const [a] = range.split(':');
  if (range.includes(':')) ws.mergeCells(range);
  const c = ws.getCell(a);
  if (value !== undefined) c.value = value;
  if (style.font) c.font = style.font;
  if (style.alignment) c.alignment = style.alignment;
  if (style.fill) c.fill = style.fill;
  if (style.numFmt) c.numFmt = style.numFmt;
  return c;
}

// Border every cell of a rectangular range (merged ranges included).
export function border(ws, range, b = thin) {
  const [a, z] = range.split(':');
  const A = ws.getCell(a); const Z = ws.getCell(z || a);
  for (let r = A.row; r <= Z.row; r++) {
    for (let c = A.col; c <= Z.col; c++) ws.getCell(r, c).border = box(b);
  }
}

// Unique, valid sheet name (max 31 characters, no \ / ? * [ ] :).
export function sheetName(wb, name) {
  const base = String(name || 'Sheet').replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet';
  let n = base; let i = 2;
  const taken = new Set(wb.worksheets.map((w) => w.name.toLowerCase()));
  while (taken.has(n.toLowerCase())) { const suf = ` (${i++})`; n = base.slice(0, 31 - suf.length) + suf; }
  return n;
}
