-- «Ikki chiziqli tenglamalar sistemasi: x + y» shabloni: a1 = b1 yoki a2 = b2 bo'lsa tenglama x + y ning o'zini
-- beradi (masalan 4x + y = −14, x + y = 1 … «x + y ni toping») — javob shartda ochiq qoladi (2026-12-06 shikoyati).
-- Cheklov qo'shiladi va shablon yangi versiyaga o'tadi; eski urinishlar o'z versiyasida qoladi (template_revisions).
WITH upd AS (
  UPDATE "question_templates" q
  SET "spec" = jsonb_set(q."spec", '{constraints}', COALESCE(q."spec" -> 'constraints', '[]'::jsonb) || '["a1 != b1", "a2 != b2"]'::jsonb),
      "version" = q."version" + 1,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE q."spec" ->> 'stem' LIKE '%{a2|coef}x {b2|signedcoef}y%'
    AND q."spec" -> 'answer' ->> 'correct' = 'x0 + y0'
    AND NOT (COALESCE(q."spec" -> 'constraints', '[]'::jsonb) @> '["a1 != b1"]'::jsonb)
  RETURNING q."id", q."version", q."spec"
)
INSERT INTO "template_revisions" ("templateId", "version", "spec")
SELECT "id", "version", "spec" FROM upd;
