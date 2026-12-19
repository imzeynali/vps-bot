"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, CircleAlert, Loader2, LockKeyhole, ShieldCheck, Smartphone, TimerReset } from "lucide-react";

/* ───────── پل تلگرام ───────── */
interface TgWebApp {
  initData: string;
  ready(): void; expand(): void; close(): void;
  disableVerticalSwipes?(): void;
  setHeaderColor?(c: string): void; setBackgroundColor?(c: string): void;
  BackButton: { show(): void; hide(): void; onClick(f: () => void): void; offClick(f: () => void): void };
  HapticFeedback?: { notificationOccurred(t: "success" | "error" | "warning"): void; impactOccurred(s: "light" | "medium"): void };
}
declare global { interface Window { Telegram?: { WebApp?: TgWebApp } } }

let tgP: Promise<TgWebApp | null> | null = null;
/** اسکریپت رسمی تلگرام را یک‌بار بارگذاری می‌کند؛ خارج از تلگرام هم ایمن است (null / initData خالی) */
export function loadTg(): Promise<TgWebApp | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (window.Telegram?.WebApp) return Promise.resolve(window.Telegram.WebApp);
  return (tgP ??= new Promise((res) => {
    const s = document.createElement("script");
    s.src = "https://telegram.org/js/telegram-web-app.js";
    s.onload = () => res(window.Telegram?.WebApp ?? null);
    s.onerror = () => res(null);
    document.head.appendChild(s);
    setTimeout(() => res(window.Telegram?.WebApp ?? null), 5000);
  }));
}
/** اگر اسکریپت دیر آمد، initData را از hash آدرس (tgWebAppData) می‌خوانیم */
function initDataFromHash(): string {
  try { return new URLSearchParams(location.hash.slice(1)).get("tgWebAppData") ?? ""; } catch { return ""; }
}
const buzz = (t: "success" | "error") => { try { window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred(t); } catch {} };

/* ───────── درخواست و اعلان ───────── */
export interface Res { ok: boolean; error?: string; message?: string; [k: string]: unknown }
export async function call(url: string, method: string, body?: unknown): Promise<Res> {
  try {
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin" });
    if (r.status === 401) { location.replace("/admin/login"); }
    return (await r.json()) as Res;
  } catch {
    return { ok: false, error: "ارتباط با سرور برقرار نشد" };
  }
}
export function toast(text: string, bad = false) {
  window.dispatchEvent(new CustomEvent("adm-toast", { detail: { text, bad } }));
  buzz(bad ? "error" : "success");
}
export function Toaster() {
  const [t, setT] = useState<{ text: string; bad: boolean } | null>(null);
  useEffect(() => {
    let id: ReturnType<typeof setTimeout>;
    const on = (e: Event) => { setT((e as CustomEvent).detail); clearTimeout(id); id = setTimeout(() => setT(null), 3800); };
    window.addEventListener("adm-toast", on);
    return () => { window.removeEventListener("adm-toast", on); clearTimeout(id); };
  }, []);
  if (!t) return null;
  return <div className={`toast ${t.bad ? "bad" : ""}`} role="status">{t.bad ? <CircleAlert size={18} /> : <CheckCircle2 size={18} />}<span>{t.text}</span></div>;
}

function Confirm({ text, onYes, onNo }: { text: string; onYes(): void; onNo(): void }) {
  return (
    <div className="sheet" onClick={onNo} role="dialog" aria-modal="true">
      <div onClick={(e) => e.stopPropagation()}>
        <p>{text}</p>
        <div className="row"><button className="pri" autoFocus onClick={onYes}>تأیید</button><button onClick={onNo}>انصراف</button></div>
      </div>
    </div>
  );
}

/** دکمه‌ی عملیات: (اختیاری) تأیید داخل برنامه ← درخواست JSON ← اعلان نتیجه و رفرش صفحه */
export function Act({ url, body, method = "POST", label, cls = "", confirm, refresh = true }: { url: string; body?: unknown; method?: string; label: ReactNode; cls?: string; confirm?: string; refresh?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const run = async () => {
    setAsk(false); setBusy(true);
    const r = await call(url, method, body);
    setBusy(false);
    toast(r.ok ? (r.message ?? "انجام شد") : (r.error ?? "خطا"), !r.ok);
    if (r.ok && refresh) router.refresh();
  };
  return (
    <>
      <button className={`sm ${cls}`} disabled={busy} onClick={() => (confirm ? setAsk(true) : run())}>{busy ? <Loader2 size={15} className="spin" /> : label}</button>
      {ask && confirm && <Confirm text={confirm} onYes={run} onNo={() => setAsk(false)} />}
    </>
  );
}

/** فرم کوچک: فیلدهای کنترل‌شده ← یک درخواست JSON */
export function MiniForm({ url, method = "POST", fields, extra, submit, onlyChanged = false }: {
  url: string; method?: string; submit: string; onlyChanged?: boolean;
  fields: { name: string; label?: string; value?: string | number | null; type?: "text" | "number" | "checkbox"; width?: string; placeholder?: string }[];
  extra?: Record<string, unknown>;
}) {
  const router = useRouter();
  const init = Object.fromEntries(fields.map((f) => [f.name, f.type === "checkbox" ? Boolean(f.value) : (f.value ?? "")]));
  const [v, setV] = useState<Record<string, string | number | boolean>>(init);
  const [busy, setBusy] = useState(false);
  return (
    <div className="row">
      {fields.map((f) =>
        f.type === "checkbox" ? (
          <label key={f.name}><input type="checkbox" checked={Boolean(v[f.name])} onChange={(e) => setV({ ...v, [f.name]: e.target.checked })} />{f.label}</label>
        ) : (
          <input key={f.name} className={f.type === "number" ? "n" : ""} style={f.width ? { width: f.width, maxWidth: "100%" } : undefined} type="text" inputMode={f.type === "number" ? "numeric" : undefined} title={f.label} aria-label={f.label} placeholder={f.placeholder ?? f.label}
            value={String(v[f.name] ?? "")} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />
        ),
      )}
      <button className="pri sm" disabled={busy} onClick={async () => {
        setBusy(true);
        const body: Record<string, unknown> = { ...extra };
        for (const f of fields) {
          if (onlyChanged && v[f.name] === init[f.name]) continue;
          body[f.name] = f.type === "number" ? (v[f.name] === "" ? null : Number(String(v[f.name]).replace(/[, ]/g, ""))) : v[f.name];
        }
        const r = await call(url, method, body);
        setBusy(false);
        toast(r.ok ? (r.message ?? "ذخیره شد") : (r.error ?? "خطا"), !r.ok);
        if (r.ok) router.refresh();
      }}>{busy ? <Loader2 size={15} className="spin" /> : submit}</button>
    </div>
  );
}

/* ───────── دروازه‌ی ورود: فقط مینی‌اپ تلگرام ───────── */
type GateState = "check" | "outside" | "denied" | "expired" | "error";
export function Gate() {
  const router = useRouter();
  const [st, setSt] = useState<GateState>("check");
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    (async () => {
      const tg = await loadTg();
      const initData = tg?.initData || initDataFromHash();
      if (!initData) return setSt("outside");
      tg?.ready(); tg?.expand();
      const r = await call("/api/admin/auth/miniapp", "POST", { initData });
      if (r.ok) { router.replace("/admin"); router.refresh(); return; }
      setSt(r.error === "expired" ? "expired" : r.error === "denied" ? "denied" : "error");
    })();
  }, [router]);
  const M: Record<GateState, [ReactNode, string, string]> = {
    check: [<Loader2 key="i" size={30} className="spin" />, "در حال بررسی هویت…", "اعتبار نشست شما از طرف تلگرام تأیید می‌شود."],
    outside: [<Smartphone key="i" size={30} />, "فقط از داخل تلگرام", "این پنل خارج از تلگرام باز نمی‌شود. ربات را در تلگرام باز کنید و دکمه‌ی «پنل مدیریت» را بزنید."],
    denied: [<LockKeyhole key="i" size={30} />, "دسترسی ندارید", "این پنل فقط برای ادمین‌های ربات (شناسه‌ی عددی ثبت‌شده) باز می‌شود."],
    expired: [<TimerReset key="i" size={30} />, "اعتبار ورود تمام شده", "پنل را ببندید و دوباره از دکمه‌ی «پنل مدیریت» در ربات باز کنید."],
    error: [<CircleAlert key="i" size={30} />, "خطا در ورود", "ارتباط با سرور برقرار نشد. چند لحظه بعد دوباره باز کنید."],
  };
  const [icon, title, text] = M[st];
  return (
    <main className="gate">
      <div>
        <div className="logo"><ShieldCheck size={32} /></div>
        <div style={{ color: st === "check" ? "var(--g)" : "var(--mut)" }}>{icon}</div>
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
    </main>
  );
}

/* ───────── پیام همگانی ───────── */
export function BroadcastForm() {
  const [text, setText] = useState("");
  const [ok, setOk] = useState(false);
  const [job, setJob] = useState<{ total: number; sent: number; failed: number; running: boolean } | null>(null);
  useEffect(() => {
    const t = setInterval(async () => { const r = await call("/api/admin/broadcast", "GET"); if (r.ok) setJob((r.job as typeof job) ?? null); }, 2500);
    return () => clearInterval(t);
  }, []);
  const pct = job && job.total ? Math.min(100, Math.round(((job.sent + job.failed) / job.total) * 100)) : 0;
  return (
    <div className="card">
      <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="متن پیام (متن ساده، حداکثر ۳۵۰۰ نویسه)" maxLength={3500} />
      <div className="row sb" style={{ marginTop: 12 }}>
        <label><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />تأیید می‌کنم برای همه‌ی کاربران ارسال شود</label>
        <button className="pri" disabled={!ok || text.trim().length < 2 || job?.running} onClick={async () => {
          const r = await call("/api/admin/broadcast", "POST", { text, confirm: true });
          if (!r.ok) toast(r.error ?? "خطا", true); else { setJob(r.job as typeof job); setOk(false); toast("ارسال شروع شد"); }
        }}>ارسال پیام</button>
      </div>
      {job && (
        <div style={{ marginTop: 16 }}>
          <div style={{ height: 8, borderRadius: 8, background: "var(--s3)", overflow: "hidden" }}><div style={{ width: `${pct}%`, height: "100%", background: "var(--g)", transition: "width .4s" }} /></div>
          <p className="k" style={{ marginBottom: 0 }}>{job.running ? "در حال ارسال… " : "پایان — "}ارسال‌شده {job.sent.toLocaleString("fa-IR")} از {job.total.toLocaleString("fa-IR")} · ناموفق {job.failed.toLocaleString("fa-IR")}</p>
        </div>
      )}
    </div>
  );
}
