// Integer decomposition keeps the printed words in sync with the stored paisa.
const small =
  'Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split(
    ' ',
  );
const tens = 'Zero Ten Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety'.split(' ');
function words(n: number): string {
  if (n < 20) return small[n]!;
  if (n < 100) return tens[Math.floor(n / 10)]! + (n % 10 ? '-' + small[n % 10] : '');
  for (const [value, label] of [
    [1e12, 'Trillion'],
    [1e9, 'Billion'],
    [1e6, 'Million'],
    [1000, 'Thousand'],
    [100, 'Hundred'],
  ] as const) {
    if (n >= value)
      return words(Math.floor(n / value)) + ' ' + label + (n % value ? ' ' + words(n % value) : '');
  }
  throw new RangeError('Invalid amount');
}
export function amountInWords(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid receipt total');
  const fraction = value % 100;
  const rupees = (value - fraction) / 100;
  return (
    words(rupees) +
    (fraction
      ? (rupees === 1 ? ' Rupee' : ' Rupees') +
        ' and ' +
        words(fraction) +
        (fraction === 1 ? ' Paisa' : ' Paise')
      : '') +
    ' Only'
  );
}

// Code 128 module widths, alternating bar and space. Use set C for trailing digit pairs.
const widths = `212222 222122 222221 121223 121322 131222 122213 122312 132212 221213
221312 231212 112232 122132 122231 113222 123122 123221 223211 221132
221231 213212 223112 312131 311222 321122 321221 312212 322112 322211
212123 212321 232121 111323 131123 131321 112313 132113 132311 211313
231113 231311 112133 112331 132131 113123 113321 133121 313121 211331
231131 213113 213311 213131 311123 311321 331121 312113 312311 332111
314111 221411 431111 111224 111422 121124 121421 141122 141221 112214
112412 122114 122411 142112 142211 241211 221114 413111 241112 134111
111242 121142 121241 114212 124112 124211 411212 421112 421211 212141
214121 412121 111143 111341 131141 114113 114311 411113 411311 113141
114131 311141 411131 211412 211214 211232 2331112`.split(/\s+/);
export function receiptBarcode(id: string, widthMm: number): string {
  if (!/^[ -~]{1,64}$/.test(id)) return '';
  const digits = id.match(/(?:[0-9]{2}){2,}$/)?.[0] ?? '';
  const prefix = id.slice(0, id.length - digits.length);
  const codes = prefix ? [104, ...Array.from(prefix, (c) => c.charCodeAt(0) - 32)] : [105];
  if (prefix && digits) codes.push(99);
  for (let i = 0; i < digits.length; i += 2) codes.push(Number(digits.slice(i, i + 2)));
  const checksum = codes.reduce((sum, code, i) => sum + code * Math.max(1, i), 0) % 103;
  codes.push(checksum, 106);
  let x = 10;
  const bars: string[] = [];
  for (const code of codes) {
    Array.from(widths[code]!).forEach((n, i) => {
      if (i % 2 === 0) bars.push(`<rect x="${x}" width="${n}" height="40"/>`);
      x += Number(n);
    });
  }
  const modules = x + 10;
  const dots = Math.min(3, Math.floor((widthMm * 8) / modules));
  if (!dots) return '';
  return `<svg aria-label="Receipt barcode" xmlns="http://www.w3.org/2000/svg" width="${(modules * dots) / 8}mm" height="9mm" viewBox="0 0 ${modules} 40" preserveAspectRatio="none" shape-rendering="crispEdges" style="display:block;max-width:100%;margin:4px auto 0">${bars.join('')}</svg>`;
}
