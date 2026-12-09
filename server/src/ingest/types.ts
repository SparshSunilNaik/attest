/** Location of a piece of extracted text inside its original file. All fields optional; formats fill what they can. */
export interface SourceLoc {
  page?: number;
  sheet?: string;
  /** Spreadsheet row (1-based) and cell range, e.g. "A5:E5" or "C7". */
  row?: number;
  cells?: string;
  cell?: string;
  /** Spreadsheet comments/explanation cell in the same row (questionnaire answer locations). */
  commentCell?: string;
  /** DOCX/PDF table index (0-based) and row/col within it. */
  table?: number;
  tableRow?: number;
  col?: number;
  /** DOCX paragraph index (0-based, body order) or text line (1-based). */
  paragraph?: number;
  line?: number;
  column?: 'left' | 'right';
  headingPath?: string[];
}

export type SegmentKind = 'heading' | 'paragraph' | 'list_item' | 'table_row' | 'sheet_row' | 'line';

export interface SegmentDraft {
  kind: SegmentKind;
  text: string;
  heading: string | null;
  loc: SourceLoc;
  /** Heading level for headings (1 = top). */
  level?: number;
}

export type DocFormat = 'pdf' | 'docx' | 'xlsx' | 'csv' | 'txt' | 'md';

export interface SheetInfo {
  name: string;
  state: 'visible' | 'hidden' | 'veryHidden';
  rowCount: number;
  colCount: number;
  merges: string[];
  /** Cell address -> list of allowed values from list data validation. */
  validations: Record<string, string[]>;
  hiddenRows: number[];
}

export interface CellInfo {
  ref: string;
  col: number;
  text: string;
  isFormula: boolean;
  merged?: string;
}

export interface TableStructure {
  index: number;
  rows: { cells: string[] }[];
  /** Body paragraph index immediately preceding the table (for context). */
  afterParagraph: number;
}

export interface PdfLine {
  page: number;
  y: number;
  x: number;
  text: string;
  size: number;
  column: 'left' | 'right' | 'full';
  /** Multiple separated runs on one line (table-like). */
  cells: string[];
}

/** Structural detail used by questionnaire extraction; not persisted. */
export interface ParsedStructure {
  sheets?: { info: SheetInfo; rows: { row: number; hidden: boolean; cells: CellInfo[] }[] }[];
  tables?: TableStructure[];
  pdfLines?: PdfLine[];
  csvRows?: string[][];
}

export interface ParsedDoc {
  format: DocFormat;
  parser: string;
  segments: SegmentDraft[];
  warnings: string[];
  stats: Record<string, number | string | boolean>;
  structure: ParsedStructure;
}

export class ParseError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
