-- Ilovada faqat Math (2026-12-03): ingliz tili qoldiqlarini tozalash.
-- 1) Test natijasi endi SAT Math bali (200–800). Eski aralash (R&W + Math) natijalarda umumiy ball (400–1600)
--    Math qismiga tenglashtiriladi; rwScaled va mathScaled o'zgarmaydi (asl yig'indini qayta hisoblash mumkin).
--    Faqat ingliz tili bo'lgan eski natijalarda umumiy ball olib tashlanadi (rwScaled saqlanadi).
UPDATE "attempts" SET "totalScaled" = "mathScaled" WHERE "rwScaled" IS NOT NULL AND "mathScaled" IS NOT NULL;
UPDATE "attempts" SET "totalScaled" = NULL WHERE "rwScaled" IS NOT NULL AND "mathScaled" IS NULL;
-- 2) Ingliz tili yutug'i «Grammatika ustasi» olib tashlanadi (o'quvchilardagi yozuvlari ham — ON DELETE CASCADE).
DELETE FROM "achievements" WHERE "code" = 'GRAMMAR_MASTER';
