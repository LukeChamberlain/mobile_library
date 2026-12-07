/** Compare editions using a validated ISBN-13, including equivalent ISBN-10s. */
export function canonicalIsbn(value?: string): string | null {
  const digits = value?.replace(/[-\s]/g, '').toUpperCase() ?? '';
  let prefix: string;
  if (/^\d{9}[\dX]$/.test(digits)) {
    const sum = [...digits].reduce((total, digit, index) =>
      total + (10 - index) * (digit === 'X' ? 10 : Number(digit)), 0);
    if (sum % 11 !== 0) return null;
    prefix = '978' + digits.slice(0, 9);
  } else if (/^(978|979)\d{10}$/.test(digits)) {
    prefix = digits.slice(0, 12);
  } else {
    return null;
  }
  const sum = [...prefix].reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0);
  const isbn = prefix + (10 - sum % 10) % 10;
  return digits.length === 10 || digits === isbn ? isbn : null;
}
