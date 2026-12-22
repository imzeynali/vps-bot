import type { MiddlewareFn, Transformer } from "grammy";
import type { BotContext } from "./context";

/** ابزارهای پایداری زیر بار (فرض: یک پروسه‌ی next start، مثل نصب install.sh) */

const MAX_RETRIES = 3;
const MAX_WAIT_SEC = 30;

/** تلگرام با 429 مقدار retry_after می‌دهد؛ صبر و تلاش دوباره. درخواست رد شده بود، پس پیام تکراری نمی‌شود. */
export const retryOnFlood: Transformer = async (prev, method, payload, signal) => {
  for (let attempt = 0; ; attempt++) {
    const res = await prev(method, payload, signal);
    const wait = res.ok ? undefined : res.parameters?.retry_after;
    if (res.ok || res.error_code !== 429 || wait === undefined || wait > MAX_WAIT_SEC || attempt >= MAX_RETRIES) return res;
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
};

/** دکمه‌هایی که پول جابه‌جا می‌کنند یا روی سرور واقعی اثر دارند */
const GUARDED = /^(buyc:|[a-z]{2}:b:|ctr:p:|delc:|rbc:|pw:)/;
const busy = new Set<string>();

export const singleFlight: MiddlewareFn<BotContext> = async (ctx, next) => {
  const data = ctx.callbackQuery?.data;
  if (!data || !ctx.from || !GUARDED.test(data)) return next();
  const key = `${ctx.from.id}:${data}`;
  if (busy.has(key)) {
    await ctx.answerCallbackQuery({ text: "⏳ درخواست قبلی در حال انجام است…" });
    return;
  }
  busy.add(key);
  try {
    await next();
  } finally {
    busy.delete(key);
  }
};
