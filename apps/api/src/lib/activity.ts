/**
 * Oxirgi tashqi so'rov (Mini App yoki Telegram webhook) vaqti — cron bazani bekorga uyg'otmasligi uchun.
 *
 * Neon bepul tarifida baza 5 daqiqa jimlikdan keyin uxlaydi va loyihaga oyiga 100 CU-soat beriladi; limit tugasa,
 * baza keyingi hisob davrigacha to'xtatiladi. Har 5 daqiqadagi cron bazani hech uxlatmagan (0,25 CU × 24 soat =
 * kuniga 6 CU-soat) va 2026-11-28 da limit tugab, API ishga tusha olmay qolgan (P1001).
 */
let lastRequestAt = 0;

export function markActivity(): void {
  lastRequestAt = Date.now();
}

/** So'nggi daqiqalarda foydalanuvchi so'rovi bo'lgan — baza baribir uyg'oq, cron'ning qo'shimcha so'rovi tekin. */
export function recentlyActive(windowMs = 4 * 60_000): boolean {
  return Date.now() - lastRequestAt < windowMs;
}
