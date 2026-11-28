import { InlineKeyboard } from "grammy";
import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { config, getState, setState } from "@/core";
import { getDatacenter, isEnabled } from "@/datacenters";
import { FIELDS, applyAndVerify, clearCredentials, coreFields, fieldsOf, mask, refreshCatalog, validate, type ApplyResult } from "@/lib/apiAdmin";
import { alert, esc, show, uid } from "../helpers";

/**
 * 🔌 مدیریت API دیتاسنترها (فقط ادمین): دیدن کلیدها (ماسک‌شده)، تست، ویرایش تک‌فیلد، جایگزینی کامل API،
 * بروزرسانی کاتالوگ و حذف کلیدها. هر مقدار جدید قبل از ذخیره با health() همان دیتاسنتر تست می‌شود.
 * پیام حاوی کلید بعد از خواندن از چت پاک می‌شود. مقدارهای در حال جمع‌آوری فقط در حافظه‌اند (نه در دیتابیس).
 */
const isAdmin = (ctx: BotContext) => !!ctx.from && config.admins.includes(ctx.from.id);

interface Flow {
  kind: "edit" | "replace";
  dc: string;
  idx: number; // edit: اندیس فیلد؛ replace: گام فعلی
  values: Record<string, string>;
  force?: Record<string, string>; // مقدار تست‌ناموفق منتظر «ذخیره بدون تست»
  at: number;
}
const g = globalThis as unknown as { __apiFlows?: Map<number, Flow> };
const flows = () => (g.__apiFlows ??= new Map());
const TTL = 10 * 60_000;
const flowOf = (id: number): Flow | undefined => {
  const f = flows().get(id);
  if (f && Date.now() - f.at > TTL) { flows().delete(id); return undefined; }
  return f;
};

async function detail(ctx: BotContext, id: string, toast?: string, extra?: string) {
  const p = getDatacenter(id);
  const defs = fieldsOf(id);
  if (!p || !defs.length) return alert(ctx, "دیتاسنتر نامعتبر");
  const en = await isEnabled(id);
  const lines = defs.map((d, i) => `${d.core ? "🔑" : "▫️"} <b>${esc(d.label)}</b> <code>${d.env}</code>\n   <code>${esc(mask(d))}</code>`);
  const kb = new InlineKeyboard()
    .text("🩺 تست اتصال", `adm:dc:h:${id}`).text("🔁 جایگزینی API", `adm:apir:${id}`).row();
  defs.forEach((d, i) => {
    kb.text(`✏️ ${d.label}`, `adm:apie:${id}:${i}`);
    if (i % 2 === 1) kb.row();
  });
  if (defs.length % 2 === 1) kb.row();
  kb.text("📥 بروزرسانی کاتالوگ", `adm:apis:${id}`).text("🧹 حذف کلیدها", `adm:apix:${id}`).row()
    .text("🔙 دیتاسنترها", "adm:dc");
  await show(
    ctx,
    `🔌 <b>API ${esc(p.title)}</b> <code>${id}</code>\nوضعیت: ${p.isConfigured() ? "✅ تنظیم‌شده" : "⚠️ تنظیم نشده"} | منوی خرید: ${en ? "🟢 روشن" : "🔴 خاموش"}\n\n${lines.join("\n")}\n\n` +
      `🔑 = فیلد اصلی (در «جایگزینی API» پرسیده می‌شود)\nℹ️ هر مقدار جدید قبل از ذخیره با اتصال واقعی تست می‌شود؛ در صورت خطا همان مقدار قبلی می‌ماند.` +
      (extra ? `\n\n${extra}` : ""),
    kb,
    toast,
  );
}

const cancelKb = (id: string) => new InlineKeyboard().text("❌ انصراف", `adm:apic:${id}`);

async function askStep(ctx: BotContext, f: Flow) {
  const defs = f.kind === "replace" ? coreFields(f.dc) : [fieldsOf(f.dc)[f.idx]!];
  const d = defs[f.kind === "replace" ? f.idx : 0]!;
  const progress = f.kind === "replace" ? ` (${f.idx + 1}/${defs.length})` : "";
  const keep = f.kind === "replace" && d.get() ? `\nبرای نگه داشتن مقدار فعلی (<code>${esc(mask(d))}</code>) فقط <code>.</code> بفرستید.` : "";
  const clear = !d.core ? `\nبرای خالی کردن: <code>-</code>` : "";
  await ctx.reply(
    `${f.kind === "replace" ? "🔁" : "✏️"} <b>${esc(d.label)}</b>${progress}\n${esc(d.hint)}${keep}${clear}\n\n🔒 پیام شما بعد از دریافت از چت پاک می‌شود.`,
    { parse_mode: "HTML", reply_markup: cancelKb(f.dc) },
  );
}

function resultText(r: ApplyResult): string {
  if (r.saved) {
    return `${r.tested ? (r.ok ? "✅ تست موفق بود و ذخیره شد" : "⚠️ ذخیره شد (بدون تست موفق)") : "✅ ذخیره شد"}\n<code>${esc(r.detail)}</code>${r.persisted ? "" : ""}`;
  }
  return `❌ تست اتصال با مقدار جدید ناموفق بود؛ <b>مقدار قبلی نگه داشته شد</b>\n<code>${esc(r.detail)}</code>`;
}

async function finish(ctx: BotContext, f: Flow, values: Record<string, string>) {
  const r = await applyAndVerify(f.dc, values);
  if (!r.saved) {
    // تست ناموفق: به ادمین اجازه می‌دهیم صریحاً بدون تست ذخیره کند (مثلاً سرور موقتاً از دسترس خارج است)
    flows().set(uid(ctx), { ...f, force: values, at: Date.now() });
    await ctx.reply(resultText(r), { parse_mode: "HTML", reply_markup: new InlineKeyboard().text("💾 ذخیره بدون تست", `adm:apif:${f.dc}`).row().text("❌ انصراف", `adm:apic:${f.dc}`) });
    return;
  }
  flows().delete(uid(ctx));
  await setState(uid(ctx), null);
  await ctx.reply(resultText(r), { parse_mode: "HTML" });
  await detail(ctx, f.dc);
}

export function registerAdminApi(bot: Bot<BotContext>) {
  // ورودی متنی (کلید/مقدار) — باید قبل از هندلرهای عمومی message:text ثبت شود
  bot.on("message:text", async (ctx, next) => {
    if (!isAdmin(ctx)) return next();
    const st = await getState(uid(ctx));
    if (!st.state || !/^dc(edit|rep):/.test(st.state)) return next();
    if (ctx.message.text.startsWith("/")) return next();
    const f = flowOf(uid(ctx));
    if (!f) {
      await setState(uid(ctx), null);
      return void ctx.reply("⌛️ زمان این عملیات تمام شد؛ از «🌐 دیتاسنترها» دوباره شروع کنید.");
    }
    const raw = ctx.message.text.trim();
    ctx.api.deleteMessage(ctx.chat.id, ctx.message.message_id).catch(() => {}); // کلید از چت پاک شود

    const defs = f.kind === "replace" ? coreFields(f.dc) : [fieldsOf(f.dc)[f.idx]!];
    const d = defs[f.kind === "replace" ? f.idx : 0]!;
    let value = raw;
    if (raw === "." && f.kind === "replace" && d.get()) value = d.get();
    else if (raw === "-" && !d.core) value = "";
    const err = validate(d, value);
    if (err) return void ctx.reply(`❌ ${esc(err)}\nدوباره بفرستید یا انصراف بزنید.`, { parse_mode: "HTML", reply_markup: cancelKb(f.dc) });

    f.values[d.env] = value;
    f.at = Date.now();
    if (f.kind === "replace" && f.idx + 1 < defs.length) {
      f.idx++;
      flows().set(uid(ctx), f);
      return askStep(ctx, f);
    }
    await ctx.reply("⏳ در حال تست اتصال با مقدارهای جدید…");
    await finish(ctx, f, f.values);
  });

  bot.callbackQuery(/^adm:api:(\w+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return alert(ctx, "دسترسی ندارید");
    await detail(ctx, ctx.match[1]!);
  });

  bot.callbackQuery(/^adm:apie:(\w+):(\d+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return alert(ctx, "دسترسی ندارید");
    const id = ctx.match[1]!, idx = Number(ctx.match[2]);
    if (!fieldsOf(id)[idx]) return alert(ctx, "فیلد نامعتبر");
    const f: Flow = { kind: "edit", dc: id, idx, values: {}, at: Date.now() };
    flows().set(uid(ctx), f);
    await setState(uid(ctx), `dcedit:${id}`);
    await ctx.answerCallbackQuery().catch(() => {});
    await askStep(ctx, f);
  });

  bot.callbackQuery(/^adm:apir:(\w+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return alert(ctx, "دسترسی ندارید");
    const id = ctx.match[1]!;
    if (!coreFields(id).length) return alert(ctx, "فیلد اصلی تعریف نشده");
    const f: Flow = { kind: "replace", dc: id, idx: 0, values: {}, at: Date.now() };
    flows().set(uid(ctx), f);
    await setState(uid(ctx), `dcrep:${id}`);
    await ctx.answerCallbackQuery().catch(() => {});
    await ctx.reply(`🔁 <b>جایگزینی API ${esc(getDatacenter(id)?.title ?? id)}</b>\nمقدارهای اصلی یکی‌یکی پرسیده می‌شود؛ بعد از آخرین مورد اتصال تست می‌شود و فقط در صورت موفقیت جایگزین می‌شود.`, { parse_mode: "HTML" });
    await askStep(ctx, f);
  });

  bot.callbackQuery(/^adm:apif:(\w+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return alert(ctx, "دسترسی ندارید");
    const f = flowOf(uid(ctx));
    if (!f || f.dc !== ctx.match[1] || !f.force) return alert(ctx, "زمان این عملیات تمام شده؛ دوباره شروع کنید");
    const r = await applyAndVerify(f.dc, f.force, true);
    flows().delete(uid(ctx));
    await setState(uid(ctx), null);
    await ctx.answerCallbackQuery().catch(() => {});
    await ctx.reply(resultText({ ...r, tested: true }), { parse_mode: "HTML" });
    await detail(ctx, f.dc);
  });

  bot.callbackQuery(/^adm:apic:(\w+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return alert(ctx, "دسترسی ندارید");
    flows().delete(uid(ctx));
    await setState(uid(ctx), null);
    await ctx.answerCallbackQuery({ text: "لغو شد" }).catch(() => {});
    await detail(ctx, ctx.match[1]!);
  });

  bot.callbackQuery(/^adm:apis:(\w+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return alert(ctx, "دسترسی ندارید");
    const id = ctx.match[1]!;
    const p = getDatacenter(id);
    if (!p) return alert(ctx, "دیتاسنتر نامعتبر");
    if (!p.isConfigured()) return alert(ctx, "اول کلیدها را تنظیم کنید");
    await ctx.answerCallbackQuery({ text: "⏳ در حال بروزرسانی کاتالوگ…" }).catch(() => {});
    try {
      const out = await refreshCatalog(id);
      await ctx.reply(`✅ <b>کاتالوگ ${esc(p.title)} بروزرسانی شد</b>\n<code>${esc(out).slice(0, 3000)}</code>\n\nℹ️ پلن‌های تازه غیرفعال و بدون قیمت ساخته می‌شوند؛ قیمت را از «پلن‌ها» بگذارید.`, { parse_mode: "HTML" });
    } catch (e) {
      await ctx.reply(`❌ بروزرسانی کاتالوگ ناموفق:\n<code>${esc(e instanceof Error ? e.message : String(e)).slice(0, 800)}</code>`, { parse_mode: "HTML" });
    }
  });

  // حذف کلیدها با تأیید دومرحله‌ای
  bot.callbackQuery(/^adm:apix:(\w+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return alert(ctx, "دسترسی ندارید");
    const id = ctx.match[1]!;
    await show(
      ctx,
      `🧹 <b>حذف کلیدهای ${esc(getDatacenter(id)?.title ?? id)}</b>\n\nدیتاسنتر «تنظیم‌نشده» می‌شود و از منوی خرید می‌افتد.\nسرویس‌های موجود حذف نمی‌شوند، ولی تا کلید جدید ندهید قابل مدیریت (روشن/خاموش/حذف) و صورتحساب‌شان کار نمی‌کند!\n\nمطمئنید؟`,
      new InlineKeyboard().text("🧹 بله، حذف شود", `adm:apix2:${id}`).row().text("❌ انصراف", `adm:api:${id}`),
    );
  });
  bot.callbackQuery(/^adm:apix2:(\w+)$/, async (ctx) => {
    if (!isAdmin(ctx)) return alert(ctx, "دسترسی ندارید");
    const id = ctx.match[1]!;
    if (!FIELDS[id]) return alert(ctx, "دیتاسنتر نامعتبر");
    const r = await clearCredentials(id);
    await detail(ctx, id, r.persisted ? "کلیدها حذف شد" : "فقط در حافظه حذف شد", r.persisted ? undefined : `⚠️ ${esc(r.detail)}`);
  });
}
