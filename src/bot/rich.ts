import { GrammyError, InlineKeyboard } from "grammy";
import type { BotContext } from "./context";
import { show } from "./helpers";

/**
 * پیام‌های «Rich» تلگرام (Bot API 10.1+): sendRichMessage / editMessageText با پارامتر rich_message (فقط یکی از html یا markdown).
 * صفحه‌ها یک بار به شکل Block[] توصیف می‌شوند و از روی همان:
 *   toHtml()     ← متن rich با جدول و دکمه‌های داخل متن (<tg-button-row>, <tg-button type="callback_data" data="…">)
 *   toFallback() ← متن معمولی + کیبورد inline (اگر تلگرام/سرور rich را نپذیرد)
 * ساخته می‌شود. دکمه‌های داخل پیام در callback_query معمولی می‌رسند (ctx.callbackQuery.data).
 */
export type Style = "primary" | "success" | "danger";
export interface Btn { text: string; data: string; style?: Style }
export type Block =
  | { t: "h"; text: string; size?: number }
  | { t: "p"; html: string } // html مطمئن (پارامترهای پویا با esc() امن شوند)
  | { t: "table"; rows: string[][]; head?: string[]; kv?: boolean } // خانه‌ها متن ساده‌اند (خودکار escape می‌شوند)؛ kv = ستون اول سرستون
  | { t: "btns"; btns: Btn[] };

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => esc(s).replace(/"/g, "&quot;");
const MAX_ROW = 8; // محدودیت تلگرام: ۱ تا ۸ دکمه در هر ردیف
const chunk = <T,>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

export const btn = (text: string, data: string, style?: Style): Btn => ({ text, data, ...(style ? { style } : {}) });

export function toHtml(blocks: Block[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    if (b.t === "h") out.push(`<h${b.size ?? 3}>${esc(b.text)}</h${b.size ?? 3}>`);
    else if (b.t === "p") out.push(`<p>${b.html}</p>`);
    else if (b.t === "table") {
      const rows: string[] = [];
      if (b.head) rows.push(`<tr>${b.head.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>`);
      for (const r of b.rows) rows.push(`<tr>${r.map((c, i) => (b.kv && i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join("")}</tr>`);
      out.push(`<table bordered compact>${rows.join("")}</table>`);
    } else {
      for (const row of chunk(b.btns, MAX_ROW)) {
        out.push(`<tg-button-row>${row.map((x) => `<tg-button type="callback_data" data="${escAttr(x.data)}"${x.style ? ` style="${x.style}"` : ""}>${esc(x.text)}</tg-button>`).join("")}</tg-button-row>`);
      }
    }
  }
  return out.join("");
}

/** نسخه‌ی معمولی (متن HTML + کیبورد inline) برای وقتی که rich در دسترس نیست */
export function toFallback(blocks: Block[], extra?: InlineKeyboard): { text: string; kb: InlineKeyboard } {
  const lines: string[] = [];
  const rows: Array<Array<Record<string, unknown>>> = [];
  for (const b of blocks) {
    if (b.t === "h") lines.push(`<b>${esc(b.text)}</b>`);
    else if (b.t === "p") lines.push(b.html.replace(/<br\s*\/?>/gi, "\n"));
    else if (b.t === "table") {
      lines.push([...(b.head ? [`<b>${b.head.map(esc).join(" | ")}</b>`] : []), ...b.rows.map((r) => r.map(esc).join(" | "))].join("\n"));
    } else {
      for (const row of chunk(b.btns, 3)) rows.push(row.map((x) => ({ text: x.text, callback_data: x.data, ...(x.style ? { style: x.style } : {}) })));
    }
  }
  for (const row of extra?.inline_keyboard ?? []) if (row.length) rows.push([...row] as unknown as Array<Record<string, unknown>>);
  return { text: lines.join("\n\n").slice(0, 4000), kb: new InlineKeyboard(rows as never) }; // بدون ردیف خالی انتهایی
}

/**
 * دکمه‌های داخل متن (tg-button) را از Block[] جدا می‌کند و به کیبورد inline اصلی پیام می‌دهد؛
 * این دکمه‌ها زیر پیام و با رنگ کامل (primary=آبی، success=سبز، danger=قرمز) نمایش داده می‌شوند.
 */
export function splitButtons(blocks: Block[], extra?: InlineKeyboard): { body: Block[]; kb: InlineKeyboard } {
  const rows: Array<Array<Record<string, unknown>>> = [];
  const body: Block[] = [];
  for (const b of blocks) {
    if (b.t === "btns") for (const row of chunk(b.btns, 3)) rows.push(row.map((x) => ({ text: x.text, callback_data: x.data, ...(x.style ? { style: x.style } : {}) })));
    else body.push(b);
  }
  for (const row of extra?.inline_keyboard ?? []) if (row.length) rows.push([...row] as unknown as Array<Record<string, unknown>>);
  return { body, kb: new InlineKeyboard(rows as never) };
}

// ───────── ارسال/ویرایش ─────────
type Raw = Record<string, (p: Record<string, unknown>) => Promise<unknown>>;
const g = globalThis as unknown as { __richDownUntil?: number };
const richUp = () => (g.__richDownUntil ?? 0) < Date.now();
const markDown = () => { g.__richDownUntil = Date.now() + 5 * 60_000; };
export const resetRichState = () => { g.__richDownUntil = 0; };

const errText = (e: unknown) => String((e as { description?: string }).description ?? e);
const isNotModified = (e: unknown) => /message is not modified/i.test(errText(e));
/** سرور/نسخه‌ی Bot API متد را نمی‌شناسد (۴۰۴) ← چند دقیقه از fallback استفاده کن */
const isMethodMissing = (e: unknown) => e instanceof GrammyError && (e.error_code === 404 || /method|unknown/i.test(e.description) && e.error_code !== 400);

/**
 * یک صفحه‌ی rich را نشان می‌دهد: در callback همان پیام را ویرایش می‌کند (اگر ممکن نبود پیام تازه می‌فرستد و قبلی را پاک می‌کند)،
 * وگرنه sendRichMessage. اگر rich رد شد، همان صفحه به شکل متن + کیبورد معمولی نمایش داده می‌شود.
 */
export async function showRich(ctx: BotContext, blocks: Block[], opts: { kb?: InlineKeyboard; toast?: string; native?: boolean } = {}): Promise<number | undefined> {
  if (opts.native) {
    // دکمه‌ها به‌صورت کیبورد inline رنگی (نه داخل متن rich)
    const sp = splitButtons(blocks, opts.kb);
    blocks = sp.body;
    opts = { ...opts, kb: sp.kb, native: false };
  }
  const cq = ctx.callbackQuery;
  const answer = () => (cq ? ctx.answerCallbackQuery(opts.toast ? { text: opts.toast } : undefined).catch(() => {}) : Promise.resolve());
  const chatId = ctx.chat?.id ?? cq?.message?.chat.id;
  if (chatId !== undefined && richUp()) {
    const raw = ctx.api.raw as unknown as Raw;
    const rich_message = { html: toHtml(blocks), is_rtl: true };
    const reply_markup = opts.kb;
    try {
      if (cq?.message) {
        try {
          await raw.editMessageText!({ chat_id: chatId, message_id: cq.message.message_id, rich_message, ...(reply_markup ? { reply_markup } : {}) });
          await answer();
          return cq.message.message_id;
        } catch (e) {
          if (isNotModified(e)) return void (await answer());
          // پیام قبلی rich نبود یا قابل تبدیل نیست ← پیام تازه
        }
      }
      const sent = (await raw.sendRichMessage!({ chat_id: chatId, rich_message, ...(reply_markup ? { reply_markup } : {}) })) as { message_id?: number };
      if (cq?.message) ctx.api.deleteMessage(chatId, cq.message.message_id).catch(() => {});
      await answer();
      return sent.message_id;
    } catch (e) {
      if (isMethodMissing(e)) markDown();
      console.error("rich message failed, using fallback:", errText(e));
    }
  }
  const f = toFallback(blocks, opts.kb);
  if (cq) {
    await show(ctx, f.text, f.kb, opts.toast);
    return cq.message?.message_id;
  }
  return (await ctx.reply(f.text, { parse_mode: "HTML", reply_markup: f.kb })).message_id;
}

/** صفحه‌ی rich را روی پیام مشخصی (غیر از callback فعلی) می‌نویسد؛ اگر نشد، پیام تازه می‌فرستد */
export async function editRichAt(ctx: BotContext, chatId: number, messageId: number, blocks: Block[], kb?: InlineKeyboard): Promise<void> {
  const raw = ctx.api.raw as unknown as Raw;
  const rich_message = { html: toHtml(blocks), is_rtl: true };
  if (richUp()) {
    try {
      await raw.editMessageText!({ chat_id: chatId, message_id: messageId, rich_message, ...(kb ? { reply_markup: kb } : {}) });
      return;
    } catch (e) {
      if (isNotModified(e)) return;
    }
    try {
      await raw.sendRichMessage!({ chat_id: chatId, rich_message, ...(kb ? { reply_markup: kb } : {}) });
      return;
    } catch (e) {
      if (isMethodMissing(e)) markDown();
      console.error("rich message failed, using fallback:", errText(e));
    }
  }
  const f = toFallback(blocks, kb);
  try {
    await ctx.api.editMessageText(chatId, messageId, f.text, { parse_mode: "HTML", reply_markup: f.kb });
    return;
  } catch (e) {
    if (isNotModified(e)) return;
  }
  await ctx.api.sendMessage(chatId, f.text, { parse_mode: "HTML", reply_markup: f.kb });
}
