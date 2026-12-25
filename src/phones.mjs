// One reading of phone numbers for every check that finds or compares them.
//
// A number is read whole: a digit run glued to a letter (a floor or room code, 「B2 010-5094-6722」) does not start
// it, and a number that goes on after its last group (「2 010-5094」 inside 「2 010-5094-6722」) is not a number of its
// own (wonjokongju, 23rd batch: the JSON-LD phone was on the page, but read as 「2 010-5094」 it looked different).
// An area code without a country code starts with 0 (Korea) or, in other formats, has at least two digits.
const AREA = String.raw`(?:\+\d{1,3}[ .-]?\(?\d{1,4}\)?|\(?0\d{0,3}\)?|(?<![\p{L}\p{N}])\(?[1-9]\d{1,3}\)?)[ .-]`;
export const phonePattern = new RegExp(String.raw`(?<!\d)(?:${AREA}\d{3,4}[ .-]\d{4}|(?:15|16|18)\d{2}-\d{4}|010\d{8}|\+82(?:10\d{8}|2\d{7,8}))(?![.-]?\d)`, 'gu');
// Year runs such as "2019 2020 2021" fit the digit shape of a phone number.
const YEAR_RUN = /^(?:(?:19|20)\d{2}[ .-]?){3}$/;

// The phone numbers written in a text, as written.
export function phoneNumbers(text) {
  return (String(text ?? '').match(phonePattern) ?? []).filter(value => !YEAR_RUN.test(value.trim()));
}

// The digits that identify a number however it is written (+82 10-…, 010-…, 010.…).
export function normalizePhone(value) {
  const text = String(value ?? '').normalize('NFKC').trim().toLowerCase();
  const digits = text.replace(/\D/g, '');
  if (text.startsWith('+82')) {
    const rest = digits.slice(2).replace(/^0/, '');
    // Nationwide numbers (1588-xxxx, 1670-xxxx) have no leading 0 at home; others (02, 031, 010) do.
    return /^1[5-9]\d{6}$/.test(rest) ? rest : '0' + rest;
  }
  return text.startsWith('+1') && digits.length === 11 ? digits.slice(1) : digits;
}
