import { InlineKeyboard } from "grammy";
import type { Bot } from "grammy";
import type { BotContext } from "../context";
import { query, queryOne } from "@/lib/db";
import { deleteServer, powerAction, rebuildServer, refreshIp } from "@/lib/provider";
import { reportProblem } from "@/lib/trial";
import type { PowerAction } from "@/lib/provider";
import type { ServiceRow } from "@/lib/types";
import { alert, esc, fmt, show, specText, uid } from "../helpers";
import { backKb } from "../keyboards";
import { btn, showRich, type Block, type Style } from "../rich";
import { IRAN_FREE_GB, isIranDc, pollIranService, type IranTraffic } from "@/lib/iranTraffic";
import { getDatacenter } from "@/datacenters";
import { ensureLabel, svcLabel } from "@/lib/svcName";

const jdate = (d: Date) => new Date(d).toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" });
const jtime = (d: Date) =>
  new Date(d).toLocaleString("fa-IR", { timeZone: "Asia/Tehran", dateStyle: "short", timeStyle: "short" });

const errText = (e: unknown) =>
  e instanceof Error ? e.message.slice(0, 160) : "نامشخص";

const SELECT = `
  SELECT s.*, p.name AS plan_name, p.cpu, p.ram_gb, p.ram_mb, p.disk_gb
  FROM services s JOIN plans p ON p.id = s.plan_id`;

/** فقط سرورِ «فعال» متعلق به همین کاربر */
const getOwnActive = (userId: number, id: number) =>
  queryOne<ServiceRow>(`${SELECT} WHERE s.id=$1 AND s.user_id=$2 AND s.status='active'`, [id, userId]);

function serviceKb(id: number, s?: ServiceRow) {
  const kb = new InlineKeyboard();
  if (s && s.billing_mode === "monthly" && s.trial && !s.trial_issue) kb.text("⚠️ گزارش مشکل (دوره تست)", `svcprob:${id}`).row();
  kb.text("▶️ روشن", `pw:${id}:on`).text("⏹ خاموش", `pw:${id}:off`).row().text("🔄 ریبوت", `pw:${id}:reboot`);
  if (!["h3c", "virtua", "upcloud"].includes(s?.datacenter ?? "")) kb.text("🛠 ریبیلد", `rb:${id}`); // 3HCloud و Virtua نصب مجدد OS ندارند
  return kb
    .row()
    .text("🗑 حذف سرور", `del:${id}`)
    .row()
    .text("⬅️ سرویس‌های من", "services")
    .text("🔙 منوی اصلی", "home");
}

function monthlyText(s: ServiceRow) {
  const price = s.monthly_price ?? 0;
  let t = `🗓 سرویس ماهانه: ${fmt(price)} تومان`;
  if (s.trial && s.trial_issue) {
    t += `\n⚠️ گزارش مشکل شما ثبت شده و در حال بررسی است؛ تا آن زمان مبلغ دیگری کسر نمی‌شود.`;
  } else if (s.trial && s.period_end) {
    t += `\n🧪 دوره تست تا ${jtime(s.period_end)}\nپس از آن مابقی مبلغ (${fmt(Math.max(price - s.initial_charge, 0))} تومان) کسر می‌شود.`;
  } else if (s.period_end) {
    t += `\n🔁 تمدید بعدی: ${jdate(s.period_end)}`;
  }
  return t;
}

/** ردیف‌های ترافیک جدول مدیریت سرور ایران */
function trafficRows(t: IranTraffic | null): string[][] {
  if (!t) return [["📊 مصرف ترافیک", "نامشخص"]];
  const extra = Math.max(t.usedGb - IRAN_FREE_GB, 0);
  const pct = Math.min(100, Math.round((t.usedGb / IRAN_FREE_GB) * 100));
  const bar = "▰".repeat(Math.round(pct / 10)) + "▱".repeat(10 - Math.round(pct / 10));
  return [
    ["📊 مصرف ترافیک", `${t.usedGb.toFixed(2)} GB${t.stale ? " (قدیمی)" : ""}`],
    ["🎁 ترافیک هدیه", `${Math.min(t.usedGb, IRAN_FREE_GB).toFixed(2)} از ${IRAN_FREE_GB} GB ${bar}`],
    ["➕ ترافیک اضافه", `${extra.toFixed(2)} GB`],
    ["🏷 بهای هر گیگ اضافه", `${fmt(t.price)} تومان`],
    ["💳 هزینه‌ی ترافیک تاکنون", `${fmt(t.paid)} تومان`],
  ];
}

function serviceText(s: ServiceRow) {
  return (
    `🖥 <b>سرور ${s.dc_meta?.label ? esc(s.dc_meta.label) : "#" + s.id}</b> — ${esc(s.plan_name)}\n` +
    `وضعیت: ${s.power === "on" ? "🟢 روشن" : "🔴 خاموش"}\n\n` +
    `🌍 لوکیشن: ${esc(s.location)}\n` +
    `💿 سیستم‌عامل: ${esc(s.os)}\n` +
    `⚙️ مشخصات: ${specText(s)}\n\n` +
    `🌐 IP: <code>${esc(s.ip)}</code>\n` +
    `👤 یوزر: <code>${esc(s.login_user)}</code>\n` +
    `🔑 پسورد: <code>${esc(s.login_pass)}</code>\n\n` +
    (s.billing_mode === "monthly" ? monthlyText(s) : `💵 هزینه: ${fmt(s.hourly_price)} تومان در ساعت`)
  );
}


// ───────── CGI / UpCloud / X-Zone / ایران: صفحه‌های rich (sendRichMessage) ─────────
// همه یک قالب مدیریت دارند. CGI، UpCloud و X-Zone نامحدودند و ترافیکشان نشان داده نمی‌شود؛ سرورهای ایران مصرف و هزینه‌ی ترافیک دارند.
const RICH_PREFIX: Record<string, string> = { cgi: "cgi", upcloud: "up", xzone: "xz", virtualizor: "ir", pishgaman: "pg", respina: "rs", fanava: "fn" }; // پیشوند نام یکتای سرور
const isRich = (dc: string | null | undefined) => !!dc && dc in RICH_PREFIX;
const cgiState = (r: { status: string; power: string }) => (r.status === "provisioning" ? "در انتظار" : r.power === "on" ? "روشن" : "خاموش");
const cgiStyle = (r: { status: string; power: string }): Style => (r.status === "provisioning" ? "primary" : r.power === "on" ? "success" : "danger");
const cut = (t: string, n: number) => (t.length > n ? t.slice(0, n) : t);

interface ListRow { id: number; user_id: number; plan_name: string; power: string; ip: string | null; status: string; datacenter: string; dc_meta: { label?: string } | null }

async function showCgiList(ctx: BotContext, rows: ListRow[]) {
  const named = await Promise.all(rows.map(async (r) => ({ r, name: isRich(r.datacenter) ? await ensureLabel(r, RICH_PREFIX[r.datacenter]) : r.dc_meta?.label ?? `${r.plan_name}-${r.id.toString(36)}` })));
  const blocks: Block[] = [
    { t: "h", text: "🖥 سرورهای من" },
    { t: "table", head: ["📡 وضعیت", "🌐 آیپی", "🖥 نام سرور"], rows: named.map(({ r, name }) => [cgiState(r), r.ip ?? "-", cut(name, 24)]) },
    { t: "p", html: "برای مدیریت، تنظیمات یا تمدید، سرور مورد نظر خود را از دکمه‌های زیر انتخاب کنید:" },
    ...named.map(({ r, name }): Block => ({ t: "btns", btns: [btn(`🖥 ${name} | ${cgiState(r)}`, r.status === "provisioning" ? "svcwait" : `svc:${r.id}`, cgiStyle(r))] })),
    { t: "btns", btns: [btn("➡️ بازگشت", "home")] },
  ];
  await showRich(ctx, blocks, { native: true });
}

async function showCgiService(ctx: BotContext, s: ServiceRow & { external_id?: string | null }, toast?: string) {
  const dc = s.datacenter ?? "cgi";
  const name = await ensureLabel(s, RICH_PREFIX[dc] ?? "cgi");
  const meta = (s.dc_meta ?? {}) as { region?: string };
  const iran = isIranDc(dc);
  const tr = iran ? await pollIranService(ctx.api, s.id).catch(() => null) : null; // مصرف ترافیک از پنل (حداکثر هر ۶۰ ثانیه)
  if (tr?.suspended) return alert(ctx, "این سرور به دلیل کمبود موجودی برای هزینه‌ی ترافیک متوقف شد.");
  const billing = s.billing_mode === "monthly" ? `ماهانه (${fmt(s.monthly_price ?? 0)} تومان/ماه)` : `ساعتی (${fmt(s.hourly_price)} تومان/ساعت)`;
  const blocks: Block[] = [
    { t: "h", text: `🖥 مدیریت سرور — ${name}` },
    {
      t: "table", kv: true,
      rows: [
        ["🆔 شناسه", s.external_id ?? (s as { vps_id?: number }).vps_id?.toString() ?? "—"],
        ["📡 وضعیت", s.power === "on" ? "روشن" : "خاموش"],
        ["🏢 دیتاسنتر", getDatacenter(dc)?.title ?? "CGI"],
        ["🌍 لوکیشن", `${s.location ?? "—"}${meta.region && !iran ? ` (${meta.region})` : ""}`],
        ["🧩 پلن", `${s.plan_name} (${s.cpu}-${s.ram_gb})`],
        ["🐧 سیستم‌عامل", s.os ?? "—"],
        ["🌐 آی‌پی (IP)", s.ip ?? "—"],
        ["👤 نام کاربری", s.login_user ?? "—"],
        ["🔐 رمز عبور", s.login_pass ?? "—"],
        ...(iran ? trafficRows(tr) : []),
        ["⏱ نوع محاسبه", billing],
      ],
    },
    ...(s.billing_mode === "monthly" ? ([{ t: "p", html: monthlyText(s).replace(/\n/g, "<br>") }] as Block[]) : []),
    // ردیف ۱: خاموش/روشن + ریبوت — ردیف ۲: ریبیلد — (اختیاری) گزارش مشکل — آخر: حذف + بازگشت
    { t: "btns", btns: [s.power === "on" ? btn("⏹ خاموش", `pw:${s.id}:off`, "danger") : btn("▶️ روشن", `pw:${s.id}:on`, "success"), btn("🔄 ریبوت", `pw:${s.id}:reboot`, "primary")] },
    ...(dc === "upcloud" ? [] : ([{ t: "btns", btns: [btn("♻️ ریبیلد", `rb:${s.id}`, "danger")] }] as Block[])), // UpCloud نصب مجدد OS ندارد
    ...(s.billing_mode === "monthly" && s.trial && !s.trial_issue ? ([{ t: "btns", btns: [btn("⚠️ گزارش مشکل (دوره تست)", `svcprob:${s.id}`)] }] as Block[]) : []),
    { t: "btns", btns: [btn("🗑 حذف سرور", `del:${s.id}`, "danger"), btn("➡️ سرورهای من", "services")] },
  ];
  await showRich(ctx, blocks, { toast, native: true });
}

async function showService(ctx: BotContext, id: number, toast?: string) {
  let s = await getOwnActive(uid(ctx), id);
  if (s && !s.ip) {
    // IP هنوز ثبت نشده؛ از پنل بگیر (بدون خطا)
    await refreshIp(id).catch(() => null);
    s = await getOwnActive(uid(ctx), id);
  }
  if (!s) return alert(ctx, "این سرور فعال نیست یا یافت نشد.");
  if (isRich(s.datacenter)) return showCgiService(ctx, s, toast);
  await show(ctx, serviceText(s), serviceKb(id, s), toast);
}

const POWER_TOAST: Record<PowerAction, string> = {
  on: "✅ سرور روشن شد",
  off: "✅ سرور خاموش شد",
  reboot: "✅ سرور ریبوت شد",
};

export function registerServices(bot: Bot<BotContext>) {
  // ── سرویس‌های من ──────────────────────────────────────────
  bot.callbackQuery("services", async (ctx) => {
    const rows = await query<ListRow>(
      `SELECT s.id, s.user_id, p.name AS plan_name, s.power, s.ip, s.status, s.datacenter, s.dc_meta
       FROM services s JOIN plans p ON p.id = s.plan_id
       WHERE s.user_id=$1 AND s.status IN ('active','provisioning') ORDER BY s.id DESC`,
      [uid(ctx)],
    );

    // سرور فعالی ندارد
    if (rows.length === 0) {
      return show(
        ctx,
        "❌ <b>شما سرور فعالی ندارید.</b>\n\nبرای شروع، یک سرور بخرید.",
        backKb([["🛒 خرید سرویس", "buy"]]),
      );
    }

    // اگر کاربر سرور CGI/UpCloud/X-Zone/ایران دارد: همیشه لیست rich (جدول + دکمه‌های رنگی)
    if (rows.some((r) => isRich(r.datacenter))) return showCgiList(ctx, rows);

    // فقط یک سرور فعال: مستقیم مشخصات و دکمه‌های مدیریت
    if (rows.length === 1 && rows[0].status === "active") return showService(ctx, rows[0].id);

    // چند سرور فعال: لیست
    const kb = new InlineKeyboard();
    for (const r of rows) {
      if (r.status === "provisioning") kb.text(`⏳ ${r.dc_meta?.label ?? "#" + r.id} - ${r.plan_name} - در حال ساخت`, `svcwait`).row();
      else kb.text(`${r.power === "on" ? "🟢" : "🔴"} ${r.dc_meta?.label ?? "#" + r.id} - ${r.plan_name} - ${r.ip ?? ""}`, `svc:${r.id}`).row();
    }
    kb.text("🔙 منوی اصلی", "home");
    await show(ctx, "📦 <b>سرورهای فعال شما:</b>", kb);
  });

  // گزارش مشکل در دوره‌ی تست سرویس ماهانه
  bot.callbackQuery(/^svcprob:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    const r = await reportProblem(ctx.api, uid(ctx), id);
    if (r === "invalid") return alert(ctx, "دوره‌ی تست این سرویس تمام شده یا گزارش ممکن نیست.");
    if (r === "already") return alert(ctx, "گزارش شما قبلاً ثبت شده و در حال بررسی است.");
    await showService(ctx, id, "✅ گزارش ثبت شد؛ پشتیبانی بررسی می‌کند");
  });

  // هماهنگ‌سازی با دیتاسنتر: IP را دوباره از دیتاسنتر می‌گیرد
  bot.callbackQuery(/^sync:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    if (!(await getOwnActive(uid(ctx), id))) return alert(ctx, "این سرور فعال نیست یا یافت نشد.");
    try {
      await refreshIp(id);
    } catch (e) {
      return alert(ctx, `❌ هماهنگ‌سازی انجام نشد؛ چند لحظه بعد دوباره تلاش کنید.\n${errText(e)}`);
    }
    await showService(ctx, id, "✅ با دیتاسنتر هماهنگ شد");
  });

  // دکمه‌های «خرید ترافیک» در پیام‌های قدیمی
  bot.callbackQuery(/^ctr:/, (ctx) => alert(ctx, "ترافیک سرورهای CGI نامحدود شده و نیازی به خرید ترافیک نیست."));

  bot.callbackQuery("svcwait", (ctx) => alert(ctx, "⏳ این سرور در حال ساخت است؛ به‌محض آماده شدن پیام می‌گیرید."));

  bot.callbackQuery(/^svc:(\d+)$/, (ctx) => showService(ctx, Number(ctx.match[1])));

  // ── روشن / خاموش / ریبوت ──────────────────────────────────
  bot.callbackQuery(/^pw:(\d+):(on|off|reboot)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    const action = ctx.match[2] as PowerAction;
    const s = await getOwnActive(uid(ctx), id);
    if (!s) return alert(ctx, "این سرور فعال نیست یا یافت نشد.");

    if (action === "on" && s.power === "on") return alert(ctx, "سرور از قبل روشن است.");
    if (action === "off" && s.power === "off") return alert(ctx, "سرور از قبل خاموش است.");
    if (action === "reboot" && s.power === "off") return alert(ctx, "سرور خاموش است؛ ابتدا آن را روشن کنید.");

    try {
      await powerAction(id, action);
    } catch (e) {
      console.error("power action failed", e);
      return alert(ctx, `❌ خطا در ارتباط با سرور. چند لحظه بعد دوباره تلاش کنید.\n${errText(e)}`);
    }
    if (action !== "reboot") {
      await query("UPDATE services SET power=$1 WHERE id=$2", [action, id]);
    }
    await showService(ctx, id, POWER_TOAST[action]);
  });

  // ── ریبیلد: انتخاب سیستم‌عامل ← تأیید ← اجرا ───────────────
  bot.callbackQuery(/^rb:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    if (!(await getOwnActive(uid(ctx), id))) return alert(ctx, "این سرور فعال نیست یا یافت نشد.");
    const oses = await query<{ key: string; name: string }>(
      "SELECT key, name FROM os_templates WHERE active AND datacenter=(SELECT datacenter FROM services WHERE id=$1) ORDER BY name",
      [id],
    );
    if (oses.length === 0) return alert(ctx, "سیستم‌عاملی تعریف نشده است.");
    const kb = new InlineKeyboard();
    for (const o of oses) kb.text(`🐧 ${o.name}`, `rbo:${id}:${o.key}`).row();
    kb.text("❌ انصراف", `svc:${id}`);
    await show(ctx, `🛠 <b>ریبیلد سرور ${await svcLabel(id)}</b>\n\nسیستم‌عامل جدید را انتخاب کنید:`, kb);
  });

  bot.callbackQuery(/^rbo:(\d+):(\w+)$/, async (ctx) => {
    const [, id, osKey] = ctx.match;
    const os = await queryOne<{ name: string }>(
      "SELECT name FROM os_templates WHERE key=$1 AND active AND datacenter=(SELECT datacenter FROM services WHERE id=$2)",
      [osKey, Number(id)],
    );
    if (!os) return alert(ctx, "سیستم‌عامل نامعتبر");
    if (!(await getOwnActive(uid(ctx), Number(id)))) return alert(ctx, "این سرور فعال نیست یا یافت نشد.");
    const kb = new InlineKeyboard()
      .text("✅ بله، ریبیلد شود", `rbc:${id}:${osKey}`)
      .row()
      .text("❌ انصراف", `svc:${id}`);
    await show(
      ctx,
      `⚠️ با ریبیلد، <b>تمام اطلاعات سرور ${await svcLabel(Number(id))} پاک</b> و ${esc(os.name)} نصب می‌شود. پسورد جدید ساخته خواهد شد.\n\nادامه می‌دهید؟`,
      kb,
    );
  });

  bot.callbackQuery(/^rbc:(\d+):(\w+)$/, async (ctx) => {
    const [, idStr, osKey] = ctx.match;
    const id = Number(idStr);
    const os = await queryOne<{ name: string }>(
      "SELECT name FROM os_templates WHERE key=$1 AND active AND datacenter=(SELECT datacenter FROM services WHERE id=$2)",
      [osKey, Number(id)],
    );
    if (!os) return alert(ctx, "سیستم‌عامل نامعتبر");
    if (!(await getOwnActive(uid(ctx), id))) return alert(ctx, "این سرور فعال نیست یا یافت نشد.");

    try {
      const { password } = await rebuildServer(id, osKey);
      await query("UPDATE services SET os=$1, os_key=$2, login_pass=$3, power='on' WHERE id=$4", [
        os.name,
        osKey,
        password,
        id,
      ]);
    } catch (e) {
      console.error("rebuild failed", e);
      return alert(ctx, `❌ خطا در ریبیلد. چند لحظه بعد دوباره تلاش کنید.\n${errText(e)}`);
    }
    await showService(ctx, id, "✅ ریبیلد شروع شد؛ نصب چند دقیقه طول می‌کشد. پسورد جدید را ببینید");
  });

  // ── حذف ───────────────────────────────────────────────────
  bot.callbackQuery(/^del:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    if (!(await getOwnActive(uid(ctx), id))) return alert(ctx, "این سرور فعال نیست یا یافت نشد.");
    const kb = new InlineKeyboard().text("✅ بله، حذف شود", `delc:${id}`).row().text("❌ انصراف", `svc:${id}`);
    await show(ctx, `⚠️ از حذف سرور ${await svcLabel(id)} مطمئن هستید؟ این کار غیرقابل بازگشت است.`, kb);
  });

  bot.callbackQuery(/^delc:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    if (!(await getOwnActive(uid(ctx), id))) return alert(ctx, "این سرور فعال نیست یا یافت نشد.");
    // اول از روی پنل حذف کن؛ اگر خطا داد سرویس فعال می‌ماند (تا سرور یتیم و بدون صورتحساب نماند)
    try {
      await deleteServer(id);
    } catch (e) {
      console.error("deleteServer failed", id, e);
      return alert(ctx, `❌ حذف سرور انجام نشد؛ چند لحظه بعد دوباره تلاش کنید.\n${errText(e)}`);
    }
    const rows = await query(
      `UPDATE services SET status='deleted', deleted_at=now()
       WHERE id=$1 AND user_id=$2 AND status='active' RETURNING id`,
      [id, uid(ctx)],
    );
    if (rows.length === 0) return alert(ctx, "این سرور فعال نیست یا یافت نشد.");
    await show(ctx, "🗑 سرور حذف شد.", backKb([["📦 سرویس‌های من", "services"]]));
  });
}
