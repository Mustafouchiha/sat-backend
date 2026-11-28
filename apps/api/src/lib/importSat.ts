import type { Difficulty, ModuleVariant, Prisma, Section, TestType } from '@prisma/client';
import { initialQuestionRating, SAT_STRUCTURE, TAXONOMY } from '@sat/shared';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { checkGenerated, questionHash, type CheckResult, type GenQuestionT } from './aiQuestions';
import { invalidateCatalog } from './catalog';
import { HttpError } from './http';
import { modulesCreateInput, type ModuleSpec } from './testBuilder';

/**
 * Tayyor savollar va to'liq testlar uchun yagona JSON format (egasi: «testni app'da yasamaylik — tayyor testni bitta
 * formatda chatda tayyorlab, import qilamiz»). Ikki ko'rinish:
 *  1) to'liq test:   { "title": "...", "modules": [ { "section": "RW", "minutes": 32, "questions": [ ... ] }, ... ] }
 *  2) faqat savollar: { "questions": [ { "section": "MATH", ... }, ... ] }  — bankka qo'shiladi
 * Savol: skill (id yoki nomi), difficulty, passage?, question, choices? (4 ta — bo'lmasa Math kiritiladigan javob),
 * answer (A–D yoki son "7/2"), explanation, figure? (SVG).
 */

/** Ilovada savol yoki testni qo'lda yaratish yo'q (egasi: «mini app'da umuman qo'lda test yasab qo'shilmasin, shablon ham
 *  faqat formatni kiritish bo'lsin»). Eski yo'llar — POST /templates, nusxa olish, eski CSV import, POST/PUT /tests — shu
 *  xabarni qaytaradi; qo'shishning yagona yo'li POST /api/tests/import. */
const JSON_ONLY_MESSAGE = "Savol va testlar faqat tayyor JSON format orqali qo'shiladi: Panel → «📥 JSON import»";
export const jsonOnly: RequestHandler = (_req, _res, next) => next(new HttpError(403, JSON_ONLY_MESSAGE, 'JSON_ONLY'));

const questionSchema = z.object({
  section: z.enum(['MATH', 'RW']).optional(),
  skill: z.string().min(1, "skill kerak (masalan MATH_ALG_LIN1 yoki 'Linear equations in one variable')"),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).default('MEDIUM'),
  title: z.string().max(200).optional(),
  passage: z.string().nullish(),
  question: z.string().min(3, 'question (savol matni) kerak'),
  choices: z.array(z.string()).nullish(),
  answer: z.union([z.string(), z.number()]),
  explanation: z.string().default(''),
  figure: z.string().nullish(),
});
export type ImportQuestion = z.infer<typeof questionSchema>;

const moduleSchema = z.object({
  section: z.enum(['MATH', 'RW']),
  minutes: z.number().int().min(1).max(240).optional(),
  /** Adaptiv test: 2-modulning oson/qiyin varianti (ikkalasi ketma-ket keladi) */
  variant: z.enum(['EASY', 'HARD']).optional(),
  questions: z.array(questionSchema).min(1).max(60),
});

const testSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(2000).nullish(),
  type: z.enum(['MOCK', 'SECTION', 'MODULE', 'TOPIC', 'HOMEWORK', 'QUICK']).optional(),
  isPublic: z.boolean().default(true),
  adaptiveThreshold: z.number().min(0.1).max(0.95).default(0.6),
  breakMinutes: z.number().int().min(0).max(60).default(10),
  modules: z.array(moduleSchema).min(1).max(8),
});

const questionsSchema = z.object({ questions: z.array(questionSchema).min(1).max(500) });

export interface ImportIssue {
  path: string;
  reason: string;
}

export interface ImportReport {
  kind: 'test' | 'questions';
  dryRun: boolean;
  total: number;
  created: number;
  /** Bankda aynan shu savol bor edi — qayta ishlatildi */
  reused: number;
  errors: ImportIssue[];
  test: { id: string; title: string; questions: number } | null;
}

const LETTERS = ['A', 'B', 'C', 'D'];

/** Ko'nikma: id (MATH_ALG_LIN1) yoki nomi ("Linear equations in one variable"), katta-kichik harf farqsiz. */
export function resolveSkill(raw: string): { id: string; name: string; section: Section } | null {
  const key = raw.trim().toLowerCase();
  for (const d of TAXONOMY) {
    for (const s of d.skills) {
      if (s.id.toLowerCase() === key || s.name.toLowerCase() === key) return { id: s.id, name: s.name, section: d.section as Section };
    }
  }
  return null;
}

/** JSON savolni tizim savoliga aylantirish va tekshirish (generatsiya qilingan savollar bilan bir xil tekshiruv). */
export function convertQuestion(q: ImportQuestion, sectionHint?: Section): { ok: true; gen: GenQuestionT; checked: Extract<CheckResult, { ok: true }> } | { ok: false; reason: string } {
  const sk = resolveSkill(q.skill);
  if (!sk) return { ok: false, reason: `Noma'lum ko'nikma: ${q.skill}` };
  const section = q.section ?? sectionHint ?? sk.section;
  if (sk.section !== section) return { ok: false, reason: `Ko'nikma ${sk.id} ${section} bo'limiga tegishli emas` };
  const choices = (q.choices ?? []).map((c) => c.trim());
  const mcq = choices.length > 0;
  let correctIndex: number | null = null;
  let sprAnswer: string | null = null;
  if (mcq) {
    const a = String(q.answer).trim();
    const byLetter = /^[A-Da-d]$/.test(a) ? LETTERS.indexOf(a.toUpperCase()) : -1;
    const byText = choices.findIndex((c) => c === a);
    correctIndex = byLetter >= 0 ? byLetter : byText;
    if (correctIndex < 0) return { ok: false, reason: `answer variantlardan biri bo'lishi kerak (A–D): ${a}` };
  } else {
    if (section === 'RW') return { ok: false, reason: "English savolida 4 ta variant (choices) bo'lishi kerak" };
    sprAnswer = String(q.answer).trim();
  }
  const gen: GenQuestionT = {
    basedOn: null,
    skillId: sk.id,
    difficulty: q.difficulty,
    title: q.title?.trim() || `${sk.name}: ${q.question.replace(/\s+/g, ' ').slice(0, 60)}`,
    passage: q.passage?.trim() || null,
    stem: q.question.trim(),
    answerType: mcq ? 'MCQ' : 'SPR',
    choices,
    correctIndex,
    sprAnswer,
    explanation: q.explanation.trim(),
    svg: q.figure?.trim() || null,
  };
  // Tayyor testdagi variantlar tartibi saqlanadi (o'qituvchi «5-savol, B» deb tahlil qila olsin)
  const checked = checkGenerated(section, gen, undefined, { shuffle: false });
  if (!checked.ok) return { ok: false, reason: checked.reason };
  return { ok: true, gen, checked };
}

async function saveImported(gen: GenQuestionT, checked: Extract<CheckResult, { ok: true }>, section: Section, userId: string): Promise<{ id: string; reused: boolean }> {
  const hash = questionHash(gen);
  const dup = await prisma.questionTemplate.findFirst({ where: { tags: { has: `aih:${hash}` }, status: { not: 'ARCHIVED' } }, select: { id: true } });
  if (dup) return { id: dup.id, reused: true };
  const spec = checked.spec as unknown as Prisma.InputJsonValue;
  const t = await prisma.questionTemplate.create({
    data: {
      title: gen.title.slice(0, 200),
      section,
      domainId: checked.domainId,
      skillId: checked.skillId,
      difficulty: gen.difficulty,
      status: 'PUBLISHED',
      spec,
      rating: initialQuestionRating(gen.difficulty),
      tags: ['import', `aih:${hash}`],
      createdById: userId,
      updatedById: userId,
      revisions: { create: { version: 1, spec, createdById: userId } },
    },
    select: { id: true },
  });
  return { id: t.id, reused: false };
}

function deriveType(modules: Array<{ section: Section; questions: unknown[] }>): TestType {
  const sections = new Set(modules.map((m) => m.section));
  const count = modules.reduce((n, m) => n + m.questions.length, 0);
  if (sections.size === 2 && modules.length >= 4) return 'MOCK';
  if (modules.length >= 2) return 'SECTION';
  return count <= 12 ? 'QUICK' : 'MODULE';
}

const zodIssues = (e: z.ZodError, prefix = ''): ImportIssue[] =>
  e.issues.map((i) => ({ path: prefix + i.path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${p}`)).join('').replace(/^\./, ''), reason: i.message }));

/**
 * Import: to'liq test (barcha savollar to'g'ri bo'lsagina yaratiladi) yoki savollar ro'yxati (to'g'rilari qo'shiladi).
 * dryRun — faqat tekshiradi, hech narsa yozmaydi.
 */
export async function importSat(raw: unknown, userId: string, dryRun = false): Promise<ImportReport> {
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch (e) {
      return { kind: 'questions', dryRun, total: 0, created: 0, reused: 0, test: null, errors: [{ path: '', reason: `JSON xato: ${(e as Error).message}` }] };
    }
  }
  const isTest = !!data && typeof data === 'object' && 'modules' in (data as object);

  if (!isTest) {
    const parsed = questionsSchema.safeParse(data);
    if (!parsed.success) return { kind: 'questions', dryRun, total: 0, created: 0, reused: 0, test: null, errors: zodIssues(parsed.error) };
    const errors: ImportIssue[] = [];
    let created = 0;
    let reused = 0;
    for (const [i, q] of parsed.data.questions.entries()) {
      const c = convertQuestion(q);
      if (!c.ok) {
        errors.push({ path: `questions[${i}]`, reason: c.reason });
        continue;
      }
      if (dryRun) continue;
      const r = await saveImported(c.gen, c.checked, resolveSkill(q.skill)!.section, userId);
      if (r.reused) reused++;
      else created++;
    }
    if (created) invalidateCatalog();
    return { kind: 'questions', dryRun, total: parsed.data.questions.length, created, reused, errors, test: null };
  }

  const parsed = testSchema.safeParse(data);
  if (!parsed.success) return { kind: 'test', dryRun, total: 0, created: 0, reused: 0, test: null, errors: zodIssues(parsed.error) };
  const t = parsed.data;
  // 1) hamma savolni tekshirish — bittasi xato bo'lsa test yaratilmaydi
  const errors: ImportIssue[] = [];
  const converted = t.modules.map((m, mi) =>
    m.questions.map((q, qi) => {
      const c = convertQuestion(q, m.section);
      if (!c.ok) errors.push({ path: `modules[${mi}].questions[${qi}]`, reason: c.reason });
      return c;
    }),
  );
  const total = t.modules.reduce((n, m) => n + m.questions.length, 0);
  if (errors.length || dryRun) return { kind: 'test', dryRun, total, created: 0, reused: 0, errors, test: null };

  // 2) savollarni bankka (bor bo'lsa qayta ishlatiladi), 3) test modullari aniq savollar bilan — hammaga bir xil
  let created = 0;
  let reused = 0;
  const modules: ModuleSpec[] = [];
  const stageOf = new Map<Section, number>();
  let order = -1;
  let prevVariant: string | undefined;
  for (const [mi, m] of t.modules.entries()) {
    const ids: string[] = [];
    for (const c of converted[mi]) {
      if (!c.ok) continue;
      const r = await saveImported(c.gen, c.checked, m.section, userId);
      ids.push(r.id);
      if (r.reused) reused++;
      else created++;
    }
    // adaptiv juftlik (EASY + HARD) bitta slotda; qolganlari ketma-ket
    const pairWithPrev = !!m.variant && !!prevVariant && prevVariant !== m.variant && modules[modules.length - 1]?.section === m.section;
    if (!pairWithPrev) order++;
    const stage = pairWithPrev ? modules[modules.length - 1].stage : (stageOf.get(m.section) ?? 0) + 1;
    if (!pairWithPrev) stageOf.set(m.section, stage);
    prevVariant = m.variant;
    const std = SAT_STRUCTURE[m.section];
    const minutes = m.minutes ?? Math.max(1, Math.round((std.minutesPerModule * ids.length) / std.questionsPerModule));
    modules.push({
      order,
      section: m.section,
      stage: Math.min(stage, 2),
      variant: (m.variant ?? 'STANDARD') as ModuleVariant,
      durationSec: minutes * 60,
      items: ids.map((templateId) => ({ templateId })),
    });
  }
  const test = await prisma.test.create({
    data: {
      title: t.title,
      description: t.description ?? null,
      type: t.type ?? deriveType(t.modules),
      adaptive: modules.some((m) => m.variant !== 'STANDARD'),
      adaptiveThreshold: t.adaptiveThreshold,
      breakSeconds: t.breakMinutes * 60,
      isPublic: t.isPublic,
      createdById: userId,
      modules: { create: modulesCreateInput(modules) },
    },
  });
  invalidateCatalog();
  return { kind: 'test', dryRun, total, created, reused, errors, test: { id: test.id, title: test.title, questions: total } };
}

/** Admin oynasidagi «Namuna» — formatni ko'rsatadi (2 modul, 3 savol). */
export const IMPORT_EXAMPLE = {
  title: 'Namuna test',
  type: 'QUICK',
  isPublic: false,
  modules: [
    {
      section: 'RW',
      minutes: 4,
      questions: [
        {
          skill: 'RW_EOI_TRANS',
          difficulty: 'MEDIUM',
          passage:
            'The city planted 4,000 trees along its busiest streets in 2015. ______ summer temperatures on those streets fell by an average of two degrees within five years.',
          question: 'Which choice completes the text with the most logical transition?',
          choices: ['Subsequently,', 'Nevertheless,', 'For instance,', 'In contrast,'],
          answer: 'A',
          explanation: 'The temperature drop came after the planting, so "Subsequently" (a time sequence) is the logical transition.',
        },
      ],
    },
    {
      section: 'MATH',
      minutes: 4,
      questions: [
        {
          skill: 'MATH_ALG_LIN1',
          difficulty: 'EASY',
          question: 'If $3x + 7 = 22$, what is the value of $x$?',
          choices: ['$3$', '$5$', '$7$', '$15$'],
          answer: 'B',
          explanation: 'Subtract 7: $3x = 15$. Divide by 3: $x = 5$.',
        },
        {
          skill: 'MATH_ADV_EQ',
          difficulty: 'HARD',
          question: 'What is the positive solution to $x^{2} - 5x - 14 = 0$?',
          answer: '7',
          explanation: 'Factor: $(x - 7)(x + 2) = 0$, so $x = 7$ or $x = -2$. The positive solution is $7$.',
        },
      ],
    },
  ],
};
