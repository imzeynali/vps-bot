/**
 * تصویر پیش‌فاکتور و فاکتور پرداخت‌شده‌ی شارژ کیف پول (کارت‌به‌کارت و کریپتو) + متن کامل همراه آن.
 * تصویر روی سرور ربات با @napi-rs/canvas و فونت وزیرمتن ساخته می‌شود؛ اگر ساخت یا ارسال عکس نشد، همان متن ارسال می‌شود.
 */
import path from "node:path";
import { createCanvas, GlobalFonts, type SKRSContext2D } from "@napi-rs/canvas";
import { InputFile, type Api, type InlineKeyboard } from "grammy";

export const BRAND = "کلونیز";

export interface Receipt {
  kind: "card" | "crypto";
  /** شناسه‌ی ردیف در card_invoices یا zypher_invoices */
  id: number;
  /** مبلغی که به کیف پول اضافه می‌شود (تومان) */
  amount: number;
  createdAt: Date;
  /** فقط پیش‌فاکتور */
  expiresAt?: Date;
  /** فقط فاکتور پرداخت‌شده */
  paid?: { at: Date; code: string };
  /** فقط کریپتو */
  usd?: string;
}

const METHOD = { card: "کارت به کارت", crypto: "ارز دیجیتال (Zypher)" };
const fmt = (n: number) => Number(n).toLocaleString("en-US");
const fa = (s: string | number) => String(s).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]!).replace(/,/g, "٬");

/** شماره‌ی فاکتور ثابت و یکتا، مثل CL-7K3M-Q9TD (از روی نوع و شناسه؛ نیاز به ستون جدید ندارد) */
export function invoiceNo(kind: Receipt["kind"], id: number): string {
  const ABC = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  // ضرب در عدد فرد به پیمانه‌ی 32^8 یک‌به‌یک است: دو فاکتور هیچ‌وقت شماره‌ی یکسان نمی‌گیرند
  let n = ((BigInt(id) * 2n + (kind === "crypto" ? 1n : 0n)) * 0x9e3779b97fn + 0x5c10n) % 32n ** 8n;
  let s = "";
  for (let i = 0; i < 8; i++, n /= 32n) s += ABC[Number(n % 32n)];
  return `CL-${s.slice(0, 4)}-${s.slice(4)}`;
}

/** تاریخ شمسی و ساعت به وقت تهران */
export function tehran(d: Date): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { timeZone: "Asia/Tehran", day: "numeric", month: "long", year: "numeric" }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const time = new Intl.DateTimeFormat("fa-IR", { timeZone: "Asia/Tehran", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(d);
  return { date: `${get("day")} ${get("month")} ${get("year")}`, time };
}

function rowsOf(r: Receipt): [label: string, value: string][] {
  const made = tehran(r.createdAt);
  const rows: [string, string][] = [
    ["بابت", "شارژ کیف پول"],
    ["شماره فاکتور", invoiceNo(r.kind, r.id)],
    ["تاریخ صدور", made.date],
    ["ساعت صدور", made.time],
  ];
  if (r.paid) {
    const at = tehran(r.paid.at);
    rows.push(["تاریخ پرداخت", at.date], ["ساعت پرداخت", at.time]);
  }
  rows.push(["روش پرداخت", METHOD[r.kind]]);
  if (r.usd) rows.push(["معادل دلاری", `${r.usd} USD`]);
  if (r.paid) rows.push(["کد پیگیری", r.paid.code]);
  rows.push(["مالیات بر ارزش افزوده", "ندارد"]);
  return rows;
}

const validity = (r: Receipt) => {
  const minutes = Math.round((r.expiresAt!.getTime() - r.createdAt.getTime()) / 60_000);
  return `این فاکتور ${fa(minutes)} دقیقه اعتبار دارد (تا ساعت ${tehran(r.expiresAt!).time})`;
};

let fontsLoaded = false;
function loadFonts() {
  if (fontsLoaded) return;
  for (const w of ["Regular", "Bold"]) {
    const file = path.join(process.cwd(), "node_modules/vazirmatn/fonts/ttf", `Vazirmatn-${w}.ttf`);
    if (!GlobalFonts.registerFromPath(file, `Receipt${w}`)) throw new Error(`receipt font not found: ${file}`);
  }
  fontsLoaded = true;
}

function text(c: SKRSContext2D, s: string, x: number, y: number, size: number, color: string, o: { bold?: boolean; align?: "left" | "right" | "center" } = {}) {
  c.font = `${size}px Receipt${o.bold ? "Bold" : "Regular"}`;
  c.fillStyle = color;
  c.textAlign = o.align ?? "center";
  const rtl = /[\u0600-\u06FF]/.test(s);
  c.direction = rtl ? "rtl" : "ltr";
  // نشانه‌ی RLE ترتیب کلمات و عددها را در هر نوع تراز راست‌به‌چپ نگه می‌دارد (مثل «۷ دی ۱۴۰۵»)
  c.fillText(rtl ? `\u202B${s}\u202C` : s, x, y);
}

function box(c: SKRSContext2D, x: number, y: number, w: number, h: number, radius: number, color: string) {
  c.beginPath();
  c.roundRect(x, y, w, h, radius);
  c.fillStyle = color;
  c.fill();
}

export function renderReceipt(r: Receipt): Buffer {
  loadFonts();
  const rows = rowsOf(r);
  const W = 1080, H = 724 + rows.length * 66;
  const canvas = createCanvas(W, H);
  const c = canvas.getContext("2d");
  c.textBaseline = "middle";
  const ink = "#141a2e", muted = "#667085", brand = "#4338ca";
  const [tone, soft] = r.paid ? ["#067647", "#dcfae6"] : ["#a15c07", "#fef0c7"];

  box(c, 0, 0, W, H, 0, "#eef0fb");
  box(c, 56, 56, W - 112, H - 112, 44, "#ffffff");
  box(c, W / 2 - 90, 56, 180, 10, 5, brand);

  // سربرگ: نشان و نام برند در راست، نوع سند در چپ
  box(c, 892, 100, 72, 72, 20, brand);
  text(c, "ک", 928, 140, 42, "#ffffff", { bold: true });
  text(c, BRAND, 872, 136, 40, ink, { bold: true, align: "right" });
  box(c, 116, 108, 220, 56, 28, r.paid ? soft : "#eef0fb");
  text(c, r.paid ? "فاکتور" : "پیش‌فاکتور", 226, 136, 27, r.paid ? tone : brand, { bold: true });

  text(c, r.paid ? "پرداخت شما تأیید شد" : "فاکتور شما ساخته شد", W / 2, 248, 46, ink, { bold: true });
  const amount = fa(fmt(r.amount));
  c.font = "96px ReceiptBold";
  const aw = c.measureText(amount).width;
  c.font = "34px ReceiptRegular";
  const uw = c.measureText("تومان").width;
  const left = (W - (aw + 24 + uw)) / 2;
  text(c, "تومان", left, 368, 34, muted, { align: "left" });
  text(c, amount, left + uw + 24, 356, 96, ink, { bold: true, align: "left" });
  box(c, W / 2 - 170, 436, 340, 64, 20, soft);
  text(c, r.paid ? "پرداخت شده" : "در انتظار پرداخت", W / 2, 469, 30, tone, { bold: true });

  let y = 560;
  for (const [label, value] of rows) {
    box(c, 116, y - 34, W - 232, 2, 1, "#e9ebf3");
    text(c, label, 964, y, 28, muted, { align: "right" });
    text(c, value, 116, y, 30, ink, { bold: true, align: "left" });
    y += 66;
  }

  box(c, 116, y - 8, W - 232, 76, 22, soft);
  text(c, r.paid ? `مبلغ به کیف پول شما اضافه شد. از همراهی شما با ${BRAND} سپاسگزاریم.` : validity(r), W / 2, y + 31, 28, tone);
  return canvas.toBuffer("image/png");
}

/** متن کامل همراه تصویر (HTML تلگرام، زیر سقف ۱۰۲۴ کاراکتر کپشن)؛ extra = راهنمای پرداخت */
export function receiptText(r: Receipt, extra = ""): string {
  const title = r.paid ? `✅ <b>پرداخت تأیید شد — فاکتور ${BRAND}</b>` : `🧾 <b>پیش‌فاکتور ${BRAND}</b>`;
  const lines = rowsOf(r).map(([label, value]) =>
    label === "شماره فاکتور" || label === "کد پیگیری" ? `${label}: <code>${value}</code>` : `${label}: <b>${value}</b>`,
  );
  const tail = r.paid
    ? `مبلغ به کیف پول شما اضافه شد. از همراهی شما با ${BRAND} سپاسگزاریم.`
    : `⏳ ${validity(r)}`;
  return [title, `وضعیت: ${r.paid ? "🟢 پرداخت شده" : "🟡 در انتظار پرداخت"}\nمبلغ: <b>${fmt(r.amount)}</b> تومان\n${lines.join("\n")}`, extra, tail]
    .filter(Boolean)
    .join("\n\n");
}

export async function sendReceipt(api: Api, chatId: number, r: Receipt, o: { extra?: string; keyboard?: InlineKeyboard } = {}) {
  const caption = receiptText(r, o.extra);
  const opts = { parse_mode: "HTML" as const, reply_markup: o.keyboard };
  try {
    await api.sendPhoto(chatId, new InputFile(renderReceipt(r), `${invoiceNo(r.kind, r.id)}.png`), { caption, ...opts });
  } catch (e) {
    console.error("receipt photo failed", e);
    await api.sendMessage(chatId, caption, opts);
  }
}
