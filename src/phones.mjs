const AREA = String.raw`(?:\+\d{1,3}[ .-]?\(?\d{1,4}\)?|\(?0\d{0,3}\)?|(?<![\p{L}\p{N}])\(?[1-9]\d{1,3}\)?)[ .-]`;
export const phonePattern = new RegExp(String.raw`(?<!\d)(?:${AREA}\d{3,4}[ .-]\d{4}|(?:15|16|18)\d{2}-\d{4}|010\d{8}|\+82(?:10\d{8}|2\d{7,8}))(?![.-]?\d)`, 'gu');
const YEAR_RUN = /^(?:(?:19|20)\d{2}[ .-]?){3}$/;

export function phoneNumbers(text) {
  return (String(text ?? '').match(phonePattern) ?? []).filter(value => !YEAR_RUN.test(value.trim()));
}

export function normalizePhone(value) {
  const text = String(value ?? '').normalize('NFKC').trim().toLowerCase();
  const digits = text.replace(/\D/g, '');
  if (text.startsWith('+82')) {
    const rest = digits.slice(2).replace(/^0/, '');
    return /^1[5-9]\d{6}$/.test(rest) ? rest : '0' + rest;
  }
  return text.startsWith('+1') && digits.length === 11 ? digits.slice(1) : digits;
}
