import { StringDecoder } from 'node:string_decoder';

/**
 * Streaming RFC 4180 CSV reader. Handles a UTF-8 BOM, quoted fields with embedded commas, quotes
 * ("" escape) and newlines (CR, LF, CRLF). Yields one record (array of raw strings) at a time,
 * never splitting lines manually. A malformed record (unterminated quote at end of input, or a
 * stray quote inside an unquoted field) is reported with its 1-based record number instead of
 * being silently repaired.
 */
export interface CsvRecord {
  /** 1-based record number (the header is record 1). */
  n: number;
  fields: string[];
}
export class CsvError extends Error {
  readonly record: number;
  constructor(record: number, message: string) {
    super(`record ${record}: ${message}`);
    this.record = record;
  }
}

export async function* readCsv(chunks: AsyncIterable<string | Buffer>): AsyncGenerator<CsvRecord> {
  let field = '';
  let fields: string[] = [];
  let inQuotes = false;
  let quoteClosed = false; // just saw the closing quote of a quoted field
  let started = false; // current field has content or was quoted
  let n = 1;
  let first = true;
  let pendingCR = false;
  // Multi-byte UTF-8 characters can straddle chunk boundaries: decode with state.
  const decoder = new StringDecoder('utf8');

  const endField = () => {
    fields.push(field);
    field = '';
    quoteClosed = false;
    started = false;
  };

  for await (const raw of chunks) {
    let s = typeof raw === 'string' ? raw : decoder.write(raw);
    if (first && s.length > 0) {
      if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
      first = false;
    }
    for (let i = 0; i < s.length; i++) {
      const c = s[i]!;
      if (pendingCR) {
        pendingCR = false;
        if (c === '\n') continue; // CRLF already ended the record
      }
      if (inQuotes) {
        if (c === '"') {
          if (s[i + 1] === '"') {
            field += '"';
            i++;
          } else if (i + 1 >= s.length) {
            // Chunk boundary: decide on the next chunk. Treat as close; an immediately following
            // quote in the next chunk is handled by the quoteClosed branch below.
            inQuotes = false;
            quoteClosed = true;
          } else {
            inQuotes = false;
            quoteClosed = true;
          }
        } else field += c;
        continue;
      }
      if (c === '"') {
        if (quoteClosed) {
          // "" split across chunks: an escaped quote inside the field.
          field += '"';
          inQuotes = true;
          quoteClosed = false;
          continue;
        }
        if (started || field.length > 0) throw new CsvError(n, 'quote inside an unquoted field');
        inQuotes = true;
        started = true;
        continue;
      }
      if (c === ',') {
        endField();
        continue;
      }
      if (c === '\n' || c === '\r') {
        endField();
        yield { n, fields };
        n++;
        fields = [];
        if (c === '\r') pendingCR = true;
        continue;
      }
      if (quoteClosed) throw new CsvError(n, 'text after a closing quote');
      field += c;
      started = true;
    }
  }
  if (inQuotes) throw new CsvError(n, 'unterminated quoted field at end of input');
  if (field.length > 0 || fields.length > 0 || started) {
    endField();
    yield { n, fields };
  }
}

/** The literal \N means unknown (null); never zero, never an empty string. */
export const nullable = (v: string | undefined): string | null =>
  v === undefined || v === '\\N' ? null : v;
