// Excel helpers. SheetJS (official CDN) is ~900 KB, so it is loaded only when a screen needs it.
let XLSX = null;
export async function xlsx() {
  if (!XLSX) XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
  return XLSX;
}

export async function readWorkbook(file) {
  const X = await xlsx();
  const buf = await file.arrayBuffer();
  return X.read(buf, { type: 'array' });
}

export async function sheetRows(wb, name) {
  const X = await xlsx();
  return X.utils.sheet_to_json(wb.Sheets[name || wb.SheetNames[0]], { header: 1, raw: false, defval: '', blankrows: false });
}

// sheets: [{ name, rows: [[...], ...], cols?: [widths], rtl? }]
export async function download(filename, sheets) {
  const X = await xlsx();
  const wb = X.utils.book_new();
  for (const s of sheets) {
    const ws = X.utils.aoa_to_sheet(s.rows);
    if (s.cols) ws['!cols'] = s.cols.map((w) => ({ wch: w }));
    if (s.merges) ws['!merges'] = s.merges;
    X.utils.book_append_sheet(wb, ws, s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  }
  X.writeFile(wb, filename);
}
