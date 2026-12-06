import { runChecks, validateSpec } from '@sat/generator';
import { describe, expect, it } from 'vitest';
import { MATH_TEMPLATES } from '../prisma/seed-data/math';

/**
 * Savollar banki (seed) — har bir Math shablon avto-tekshiruvdan o'tishi kerak, jumladan javobi shartda ochiq turgan
 * variant chiqmasligi kerak (2026-12-06: «4x + y = −14, x + y = 1 … x + y ni toping» shikoyati).
 */
describe('Math shablonlari (seed)', () => {
  for (const t of MATH_TEMPLATES) {
    it(t.title, () => {
      const v = validateSpec(t.spec);
      expect(v.ok, v.ok ? '' : v.errors.join('; ')).toBe(true);
      if (!v.ok) return;
      const report = runChecks(v.spec, 300);
      expect(report.errors).toEqual([]);
    });
  }
});
