import Papa from 'papaparse';

/**
 * Flatten every sheet into one row array for "Import All Sheets".
 */
export function combineSheetRows(sheets = []) {
  return (sheets || []).flatMap((sheet) => sheet.rows || []);
}

/**
 * Parse .csv, .xlsx/.xls, .json, or .docx/.txt into tabular row objects (or DOCX raw text).
 * Heavy spreadsheet/document parsers are loaded on demand to keep the initial bundle small.
 */
export async function parseLeadFile(file) {
  const name = file.name.toLowerCase();

  if (name.endsWith('.csv')) {
    const text = await file.text();
    const parsed = Papa.parse(text, {
      header: true,
      skipEmptyLines: true,
    });
    return {
      format: 'csv',
      sheets: [{ name: 'CSV', rows: parsed.data || [] }],
    };
  }

  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    const buffer = await file.arrayBuffer();
    const xlsxModule = await import('xlsx');
    const XLSX = xlsxModule.default || xlsxModule;
    const workbook = XLSX.read(buffer, { type: 'array' });
    const sheets = workbook.SheetNames.map((sheetName) => ({
      name: sheetName,
      rows: XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '' }),
    }));
    return {
      format: 'xlsx',
      sheets,
    };
  }

  if (name.endsWith('.json')) {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed.rows) ? parsed.rows : [parsed];
    return {
      format: 'json',
      sheets: [{ name: 'JSON', rows }],
    };
  }

  if (name.endsWith('.docx')) {
    const buffer = await file.arrayBuffer();
    const mammothModule = await import('mammoth');
    const mammoth = mammothModule.default || mammothModule;
    const result = await mammoth.extractRawText({ arrayBuffer: buffer });
    return {
      format: 'docx',
      rawText: result.value || '',
      sheets: [],
    };
  }

  if (name.endsWith('.txt')) {
    const text = await file.text();
    return {
      format: 'docx',
      rawText: text,
      sheets: [],
    };
  }

  throw new Error('Unsupported file format. Please upload .csv, .xlsx, .xls, .json, or .docx');
}
