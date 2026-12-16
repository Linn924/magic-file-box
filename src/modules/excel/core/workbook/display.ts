import * as XLSX from 'xlsx';

export function visibleSheetNames(book?: XLSX.WorkBook) {
  return book?.SheetNames.filter((_, index) => !book.Workbook?.Sheets?.[index]?.Hidden) ?? [];
}

export function cellText(cell?: XLSX.CellObject, expression = false): string {
  if (!cell) return '';
  if (cell.f && (expression || cell.v == null || cell.t === 'z')) return '=' + cell.f;
  if (expression) return String(cell.v ?? '');
  return cell.w ?? XLSX.utils.format_cell({ ...cell });
}
