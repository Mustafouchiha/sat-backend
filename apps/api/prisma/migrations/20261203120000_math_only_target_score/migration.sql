-- Ilovada faqat Math qoldi (2026-12-03): maqsad bali endi SAT Math shkalasida (200–800).
-- Eski umumiy maqsad (400–1600) yarmiga keltiriladi va 10 ga yaxlitlanadi: 1400 → 700, 1450 → 730.
UPDATE "users"
SET "targetScore" = LEAST(800, GREATEST(200, ROUND("targetScore" / 20.0) * 10))
WHERE "targetScore" > 800;
