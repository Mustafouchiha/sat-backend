import type { Difficulty, Prisma, Section } from '@prisma/client';
import { ACTIVE_SECTIONS, effectiveDifficulty, isActiveSection, type AppSettings } from '@sat/shared';
import { prisma } from '../db';
import { HttpError } from './http';

/** Nashr qilingan shablonlarning yengil ro'yxati (spec'siz) — tanlov algoritmlari uchun. */
export interface CatalogItem {
  id: string;
  version: number;
  section: Section;
  domainId: string;
  skillId: string;
  difficulty: Difficulty;
  rating: number;
  ratingGames: number;
}

let cache: { at: number; items: CatalogItem[] } | null = null;
const TTL = 60_000;

export async function getCatalog(): Promise<CatalogItem[]> {
  if (cache && Date.now() - cache.at < TTL) return cache.items;
  const items = await prisma.questionTemplate.findMany({
    // Faqat ilovada yoqilgan bo'limlar (hozir Math): mashq, kunlik test, Rush, duel, avto-test shu ro'yxatdan tanlaydi
    where: { status: 'PUBLISHED', section: { in: [...ACTIVE_SECTIONS] } },
    select: {
      id: true,
      version: true,
      section: true,
      domainId: true,
      skillId: true,
      difficulty: true,
      rating: true,
      ratingGames: true,
    },
  });
  cache = { at: Date.now(), items };
  return items;
}

export function invalidateCatalog(): void {
  cache = null;
}

export const SECTION_OFF = "Ingliz tili (R&W) bo'limi o'chirilgan — ilovada faqat Math qoldi";

/** Eski ilova ingliz tili (R&W) bo'limini so'rasa — tushunarli xato: ilovada faqat Math qoldi (ACTIVE_SECTIONS). */
export function assertActiveSection(section: string | null | undefined): void {
  if (section && !isActiveSection(section)) throw new HttpError(400, SECTION_OFF, 'SECTION_DISABLED');
}

/** Testda o'chirilgan bo'lim (R&W) moduli bo'lsa — boshlab bo'lmaydi va topshiriq qilib berilmaydi. */
export function assertActiveTest(modules: Array<{ section: string }>): void {
  if (modules.some((m) => !isActiveSection(m.section))) {
    throw new HttpError(409, `Bu testda ingliz tili (R&W) bo'limi bor. ${SECTION_OFF}`, 'SECTION_DISABLED');
  }
}

/** Prisma sharti: testda o'chirilgan bo'lim moduli yo'q (o'quvchiga ko'rinadigan testlar va topshiriqlar). */
export const onlyActiveSections = { modules: { none: { section: { notIn: [...ACTIVE_SECTIONS] } } } } satisfies Prisma.TestWhereInput;

export interface CatalogFilter {
  section?: Section | null;
  domainId?: string | null;
  skillId?: string | null;
  difficulty?: Difficulty | null;
}

export function filterCatalog(items: CatalogItem[], f: CatalogFilter, settings?: AppSettings): CatalogItem[] {
  return items.filter((t) => {
    if (f.section && t.section !== f.section) return false;
    if (f.domainId && t.domainId !== f.domainId) return false;
    if (f.skillId && t.skillId !== f.skillId) return false;
    if (f.difficulty) {
      const d = settings ? effectiveDifficulty(t, settings.difficulty) : t.difficulty;
      if (d !== f.difficulty) return false;
    }
    return true;
  });
}

/**
 * Pool'dan tanlash: filtr bo'yicha topilmasa, shartlarni bosqichma-bosqich yumshatadi.
 * seen berilsa — avval o'quvchi hali ko'rmagan savol (istalgan bosqichda), topilmasa eng uzoq vaqt oldin ko'rilgani.
 */
export function pickFromPool(
  items: CatalogItem[],
  f: CatalogFilter,
  used: Set<string>,
  rnd: () => number = Math.random,
  seen?: ReadonlyMap<string, number>,
): CatalogItem | undefined {
  const tiers: CatalogFilter[] = [
    f,
    { ...f, difficulty: null },
    { section: f.section, domainId: f.domainId },
    { section: f.section },
  ];
  const tierCands = tiers.map((tier) => filterCatalog(items, tier));
  if (seen?.size) {
    for (const cands of tierCands) {
      const fresh = cands.filter((c) => !used.has(c.id) && !seen.has(c.id));
      if (fresh.length) return fresh[Math.floor(rnd() * fresh.length)];
    }
  }
  for (const cands of tierCands) {
    if (!cands.length) continue;
    const unused = cands.filter((c) => !used.has(c.id));
    if (unused.length && seen?.size) {
      // hammasi ko'rilgan: eng eskilaridan biri (yangi sonlar bilan)
      const oldest = [...unused].sort((a, b) => (seen.get(a.id) ?? 0) - (seen.get(b.id) ?? 0)).slice(0, 3);
      return oldest[Math.floor(rnd() * oldest.length)];
    }
    const pool = unused.length ? unused : cands;
    return pool[Math.floor(rnd() * pool.length)];
  }
  return undefined;
}
