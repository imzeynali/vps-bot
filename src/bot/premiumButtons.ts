import { GrammyError } from "grammy";
import type { Bot } from "grammy";
import type { BotContext } from "./context";
import { config, query } from "@/core";
import { PACK } from "./emojiPack";
import { irEmojiId } from "./premiumEmoji";
import { esc, uid } from "./helpers";

/**
 * ایموجی پرمیوم روی «همه‌ی» دکمه‌های inline ربات، بدون ویرایش تک‌تک دکمه‌ها:
 * یک مبدل (transformer) روی API خروجی هر دکمه‌ای را که متنش با ایموجیِ موجود در پک شروع شود به
 * «icon_custom_emoji_id + متن بدون ایموجی» تبدیل می‌کند (Bot API 9.4؛ مالک ربات باید Telegram Premium داشته باشد).
 * فقط inline keyboard؛ reply keyboard دست نمی‌خورد چون متن دکمه هنگام کلیک به ربات می‌رسد.
 * اگر تلگرام رد کند، درخواست بدون آیکون تکرار و قابلیت خودکار خاموش می‌شود (به ادمین‌ها خبر می‌رسد) تا منو خراب نشود.
 */
const FE0F = /\uFE0F/g;
const norm = (s: string) => s.replace(FE0F, "");
const FLAG_IR = "\u{1F1EE}\u{1F1F7}";

/** ایموجی ← شناسه‌ها (به ترتیب پک) */
export const VARIANTS: ReadonlyMap<string, string[]> = (() => {
  const m = new Map<string, string[]>();
  for (const [e, id] of PACK) m.set(norm(e), [...(m.get(norm(e)) ?? []), id]);
  return m;
})();
/** کلیدها از بلندتر به کوتاه‌تر (تا 👁‍🗨 قبل از 👁 تطبیق بخورد) */
const KEYS = [...VARIANTS.keys()].sort((a, b) => b.length - a.length);

/** اگر text با key (بدون FE0F) شروع شود، باقی‌مانده‌ی متن (بدون فاصله‌ی ابتدا) را برمی‌گرداند؛ وگرنه null */
export function stripPrefix(text: string, key: string): string | null {
  let i = 0;
  while (i < text.length && /\s/.test(text[i]!)) i++;
  for (let j = 0; j < key.length; ) {
    if (text[i] === "\uFE0F") { i++; continue; }
    if (text[i] !== key[j]) return null;
    i++; j++;
  }
  while (text[i] === "\uFE0F") i++;
  return text.slice(i).trimStart();
}

type Btn = Record<string, unknown> & { text?: string };
export interface Deps {
  enabled: () => Promise<boolean>;
  /** مدل انتخابی هر ایموجی (۰-مبنا) */
  variantOf: (emoji: string) => Promise<number>;
  irId: () => Promise<string | null>;
  onRejected: (detail: string) => Promise<void>;
}

/** دکمه‌های یک inline keyboard را بازنویسی می‌کند؛ changed=false یعنی هیچ دکمه‌ای تغییر نکرد */
export async function rewriteMarkup(rm: { inline_keyboard: Btn[][] }, deps: Pick<Deps, "variantOf" | "irId">): Promise<{ markup: { inline_keyboard: Btn[][] }; changed: boolean }> {
  let changed = false;
  const irId = await deps.irId();
  const rows: Btn[][] = [];
  for (const row of rm.inline_keyboard) {
    const out: Btn[] = [];
    for (const b of row) {
      const text = typeof b.text === "string" ? b.text : "";
      if (!text || b.icon_custom_emoji_id) { out.push(b); continue; }
      let id: string | null = null;
      let rest: string | null = null;
      if (irId) {
        const r = stripPrefix(text, FLAG_IR);
        if (r) { id = irId; rest = r; }
      }
      if (!id) {
        for (const key of KEYS) {
          const r = stripPrefix(text, key);
          if (r === null) continue;
          const list = VARIANTS.get(key)!;
          id = list[Math.min(Math.max(await deps.variantOf(key), 0), list.length - 1)]!;
          rest = r;
          break;
        }
      }
      // اگر بعد از حذف ایموجی متنی نماند (دکمه‌ی فقط‌ایموجی)، دست نمی‌زنیم: متن دکمه نباید خالی شود
      if (id && rest) { out.push({ ...b, text: rest, icon_custom_emoji_id: id }); changed = true; } else out.push(b);
    }
    rows.push(out);
  }
  return { markup: { inline_keyboard: rows }, changed };
}

const REJECT_RE = /icon|custom.?emoji|button_/i;

/** transformer برای bot.api.config.use */
export function makeTransformer(deps: Deps) {
  // امضای transformer در grammY: (prev, method, payload, signal)
  return async (prev: (m: string, p: any, s?: AbortSignal) => Promise<any>, method: string, payload: any, signal?: AbortSignal) => {
    const rm = payload?.reply_markup;
    if (!rm || !Array.isArray(rm.inline_keyboard) || !(await deps.enabled())) return prev(method, payload, signal);
    const { markup, changed } = await rewriteMarkup(rm, deps);
    if (!changed) return prev(method, payload, signal);
    try {
      return await prev(method, { ...payload, reply_markup: markup }, signal);
    } catch (e) {
      if (e instanceof GrammyError && e.error_code === 400 && REJECT_RE.test(e.description)) {
        await deps.onRejected(e.description);
        return prev(method, payload, signal); // همان درخواست بدون آیکون
      }
      throw e;
    }
  };
}

// ───────── تنظیمات (جدول settings) با کش ۳۰ ثانیه‌ای ─────────
const K_ON = "emoji_btn";
const K_VAR = "emoji_variants";
const g = globalThis as unknown as { __pbCache?: { at: number; on: boolean; vars: Record<string, number> } };
async function settings() {
  const c = g.__pbCache;
  if (c && Date.now() - c.at < 30_000) return c;
  const rows = await query<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key = ANY($1)", [[K_ON, K_VAR]]);
  const on = rows.find((r) => r.key === K_ON)?.value !== "off";
  let vars: Record<string, number> = {};
  try { vars = JSON.parse(rows.find((r) => r.key === K_VAR)?.value ?? "{}"); } catch { /* */ }
  return (g.__pbCache = { at: Date.now(), on, vars });
}
const put = (key: string, value: string) => query("INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [key, value]);

export function installPremiumButtons(bot: Bot<BotContext>) {
  const deps: Deps = {
    enabled: async () => (await settings()).on,
    variantOf: async (emoji) => (await settings()).vars[emoji] ?? 0,
    irId: irEmojiId,
    onRejected: async (detail) => {
      console.error("premium buttons rejected, disabling:", detail);
      await put(K_ON, "off");
      g.__pbCache = undefined;
      for (const a of config.admins) void bot.api.sendMessage(a, `⚠️ تلگرام آیکون پرمیوم دکمه‌ها را نپذیرفت و غیرفعال شد (مالک ربات باید Telegram Premium داشته باشد).\n<code>${esc(detail).slice(0, 200)}</code>\nدکمه‌ها با ایموجی معمولی نمایش داده می‌شوند. بعد از رفع: /emojibtn on`, { parse_mode: "HTML" }).catch(() => {});
    },
  };
  bot.api.config.use(makeTransformer(deps) as never);
}

const isAdmin = (ctx: BotContext) => config.admins.includes(uid(ctx));

export function registerPremiumButtonsAdmin(bot: Bot<BotContext>) {
  bot.command("emojibtn", async (ctx) => {
    if (!isAdmin(ctx)) return;
    const arg = String(ctx.match ?? "").trim().toLowerCase();
    if (arg === "on" || arg === "off") {
      await put(K_ON, arg);
      g.__pbCache = undefined;
      return void ctx.reply(arg === "on" ? "✅ ایموجی پرمیوم روی دکمه‌ها روشن شد." : "✅ ایموجی پرمیوم روی دکمه‌ها خاموش شد (ایموجی معمولی).");
    }
    const s = await settings();
    await ctx.reply(`ایموجی پرمیوم دکمه‌ها: ${s.on ? "🟢 روشن" : "🔴 خاموش"}\nپک: ${PACK.length} ایموجی (${VARIANTS.size} نوع)\n\n/emojibtn on | off\n/emojimap — ایموجی‌های چندمدلی\n/emojivar ⚙️ 2 — انتخاب مدل`);
  });

  bot.command("emojimap", async (ctx) => {
    if (!isAdmin(ctx)) return;
    const s = await settings();
    const multi = [...VARIANTS].filter(([, v]) => v.length > 1);
    await ctx.reply(
      `🎨 <b>ایموجی‌های چندمدلی</b> (مدل فعلی داخل پرانتز)\n` + multi.map(([k, v]) => `${k} — ${v.length} مدل (${Math.min((s.vars[k] ?? 0) + 1, v.length)})`).join("\n") +
        `\n\nانتخاب مدل: <code>/emojivar ⚙️ 2</code>\nبقیه‌ی ایموجی‌ها یک مدل دارند.`,
      { parse_mode: "HTML" },
    );
  });

  bot.command("emojivar", async (ctx) => {
    if (!isAdmin(ctx)) return;
    const [emoji, n] = String(ctx.match ?? "").trim().split(/\s+/);
    const key = norm(emoji ?? "");
    const list = VARIANTS.get(key);
    const idx = Number(n) - 1;
    if (!list || !Number.isInteger(idx) || idx < 0 || idx >= list.length) {
      return void ctx.reply("فرمت: /emojivar <ایموجی> <شماره‌ی مدل>\nمثال: <code>/emojivar ⚙️ 2</code>\nفهرست: /emojimap", { parse_mode: "HTML" });
    }
    const s = await settings();
    await put(K_VAR, JSON.stringify({ ...s.vars, [key]: idx }));
    g.__pbCache = undefined;
    await ctx.reply(`✅ ${key} ← مدل ${idx + 1} از ${list.length}. منوی مربوطه را دوباره باز کنید.`);
  });
}
