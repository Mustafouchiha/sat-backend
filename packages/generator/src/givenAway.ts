/**
 * Savol javobini shartning o'zi aytib qo'ymasin: «4x + y = −14, x + y = 1 … What is the value of x + y?» kabi
 * variant xato (o'quvchi hech narsa yechmay javobni ko'chiradi).
 *
 * So'ralgan ifoda — oxiridagi «value of $…$?». Shartdagi $…$ va $$…$$ ichidagi tenglamalar (aligned qatorlari `\\`
 * bilan bo'linadi) ko'rib chiqiladi: biror tenglamaning bir tomoni aynan so'ralgan ifoda bo'lsa, shu ifoda qaytadi.
 */
const norm = (s: string) =>
  s
    .replace(/\\(?:begin|end)\{[a-z*]+\}/g, '')
    .replace(/\\(?:left|right|,|;|!|quad|qquad)/g, '')
    .replace(/\\(?:cdot|times)/g, '*')
    .replace(/[&\s{}]/g, '');

export function givenAwayAnswer(stem: string): string | null {
  const text = stem.replace(/\\\$/g, '');
  const m = /value of\s*\$([^$]+)\$\s*\?/i.exec(text);
  if (!m) return null;
  const asked = norm(m[1]);
  if (!asked) return null;
  for (const block of text.matchAll(/\$\$([\s\S]+?)\$\$|\$([^$]+)\$/g)) {
    for (const line of (block[1] ?? block[2]).split(/\\\\/)) {
      const sides = line.split('=');
      if (sides.length >= 2 && sides.some((side) => norm(side) === asked)) return m[1].trim();
    }
  }
  return null;
}
