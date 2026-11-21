import type { Difficulty, ModuleVariant, Prisma, Section, TestType } from '@prisma/client';
import { distributeByWeight, SAT_STRUCTURE, TAXONOMY } from '@sat/shared';

export interface ModuleSpec {
  order: number;
  section: Section;
  stage: number;
  variant: ModuleVariant;
  durationSec: number;
  items: Array<{ templateId?: string | null; poolDomainId?: string | null; poolSkillId?: string | null; poolDifficulty?: Difficulty | null }>;
}

type Mix = Record<Difficulty, number>;

/**
 * Qiyinlik nisbati — real imtihondagidek, ayamasdan: oddiy test va 1-modulda ham qiyin savollar ko'p,
 * adaptiv 2-modulning qiyin yo'nalishida oson savol deyarli yo'q.
 */
export const MIX: Record<'MIXED' | ModuleVariant, Mix> = {
  MIXED: { EASY: 0.2, MEDIUM: 0.4, HARD: 0.4 },
  STANDARD: { EASY: 0.2, MEDIUM: 0.4, HARD: 0.4 },
  EASY: { EASY: 0.4, MEDIUM: 0.45, HARD: 0.15 },
  HARD: { EASY: 0.05, MEDIUM: 0.35, HARD: 0.6 },
};

const DIFF_ORDER: Record<Difficulty, number> = { EASY: 0, MEDIUM: 1, HARD: 2 };
const DIFFS: Difficulty[] = ['EASY', 'MEDIUM', 'HARD'];

/**
 * Qiyinliklar ketma-ketligi: nisbat butun modul bo'yicha aniq saqlanadi (domen ichida alohida yaxlitlansa,
 * kichik domenlarda oson savollar ko'payib ketadi) va tekis aralashtiriladi.
 */
export function difficultySequence(count: number, mix: Mix): Difficulty[] {
  const totals = distributeByWeight(count, DIFFS.map((d) => ({ id: d, weight: mix[d] })));
  const used: Record<Difficulty, number> = { EASY: 0, MEDIUM: 0, HARD: 0 };
  const seq: Difficulty[] = [];
  for (let i = 0; i < count; i++) {
    let best: Difficulty = 'MEDIUM';
    let bestScore = -Infinity;
    for (const d of DIFFS) {
      if (used[d] >= (totals[d] ?? 0)) continue;
      const score = ((totals[d] ?? 0) * (i + 1)) / count - used[d];
      if (score > bestScore) {
        bestScore = score;
        best = d;
      }
    }
    seq.push(best);
    used[best]++;
  }
  return seq;
}

/** Navbatma-navbat: A B C A B A … — har biri o'z ulushicha, bir xil mavzu ketma-ket to'planib qolmaydi. */
function roundRobin(counts: Array<[string, number]>): string[] {
  const left = counts.map(([id, n]) => ({ id, n }));
  const out: string[] = [];
  while (left.some((x) => x.n > 0)) {
    for (const x of left) {
      if (x.n > 0) {
        out.push(x.id);
        x.n--;
      }
    }
  }
  return out;
}

/** Domen ulushlari va qiyinlik nisbati bo'yicha pool elementlari (oson -> qiyin tartibda). */
export function poolItems(
  section: Section,
  count: number,
  mix: Mix,
  filter?: { domainIds?: string[]; skillIds?: string[] },
): ModuleSpec['items'] {
  const diffs = difficultySequence(count, mix);
  if (filter?.skillIds?.length) {
    const skills = filter.skillIds;
    const per = distributeByWeight(count, skills.map((id) => ({ id, weight: 1 })));
    return roundRobin(skills.map((sk) => [sk, per[sk] ?? 0]))
      .map((sk, i) => ({
        poolDomainId: TAXONOMY.find((d) => d.skills.some((s) => s.id === sk))?.id ?? null,
        poolSkillId: sk,
        poolDifficulty: diffs[i],
      }))
      .sort((a, b) => DIFF_ORDER[a.poolDifficulty] - DIFF_ORDER[b.poolDifficulty]);
  }
  const domains = TAXONOMY.filter((d) => d.section === section && (!filter?.domainIds?.length || filter.domainIds.includes(d.id)));
  const perDomain = distributeByWeight(count, domains.map((d) => ({ id: d.id, weight: d.weight })));
  return roundRobin(domains.map((d) => [d.id, perDomain[d.id] ?? 0]))
    .map((domainId, i) => ({ poolDomainId: domainId, poolDifficulty: diffs[i] }))
    .sort((a, b) => DIFF_ORDER[a.poolDifficulty] - DIFF_ORDER[b.poolDifficulty]);
}

export interface AutoTestInput {
  type: TestType;
  sections: Section[];
  adaptive: boolean;
  questionsPerModule?: number;
  minutesPerModule?: number;
  domainIds?: string[];
  skillIds?: string[];
  difficulty?: Difficulty | null;
}

/** Real SAT tuzilishiga mos modullar: R&W 27 savol/32 daq, Math 22 savol/35 daq; adaptivda 2-modul EASY/HARD. */
export function buildAutoModules(inp: AutoTestInput): ModuleSpec[] {
  const modules: ModuleSpec[] = [];
  let order = 0;
  const singleModule = inp.type === 'MODULE' || inp.type === 'TOPIC' || inp.type === 'QUICK' || inp.type === 'HOMEWORK';
  for (const section of inp.sections) {
    const std = SAT_STRUCTURE[section];
    const qn = inp.questionsPerModule ?? (inp.type === 'QUICK' ? 10 : std.questionsPerModule);
    const minutes = inp.minutesPerModule ?? (inp.type === 'QUICK' ? 15 : Math.round((std.minutesPerModule * qn) / std.questionsPerModule));
    const durationSec = Math.max(60, minutes * 60);
    const filter = { domainIds: inp.domainIds, skillIds: inp.skillIds };
    const fixedMix: Mix | null = inp.difficulty ? { EASY: 0, MEDIUM: 0, HARD: 0, [inp.difficulty]: 1 } : null;

    modules.push({
      order: order++,
      section,
      stage: 1,
      variant: 'STANDARD',
      durationSec,
      items: poolItems(section, qn, fixedMix ?? MIX.MIXED, filter),
    });
    if (singleModule) continue;
    const stage2Order = order++;
    if (inp.adaptive) {
      for (const variant of ['EASY', 'HARD'] as const) {
        modules.push({ order: stage2Order, section, stage: 2, variant, durationSec, items: poolItems(section, qn, MIX[variant], filter) });
      }
    } else {
      modules.push({ order: stage2Order, section, stage: 2, variant: 'STANDARD', durationSec, items: poolItems(section, qn, fixedMix ?? MIX.MIXED, filter) });
    }
  }
  return modules;
}

export function modulesCreateInput(modules: ModuleSpec[]): Prisma.TestModuleCreateWithoutTestInput[] {
  return modules.map((m) => ({
    order: m.order,
    section: m.section,
    stage: m.stage,
    variant: m.variant,
    durationSec: m.durationSec,
    items: {
      create: m.items.map((it, i) => ({
        order: i,
        templateId: it.templateId ?? null,
        poolDomainId: it.poolDomainId ?? null,
        poolSkillId: it.poolSkillId ?? null,
        poolDifficulty: it.poolDifficulty ?? null,
      })),
    },
  }));
}
