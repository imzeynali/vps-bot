"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

export interface Res { ok: boolean; error?: string; message?: string; [k: string]: unknown }

export async function call(url: string, method: string, body?: unknown): Promise<Res> {
  try {
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin" });
    return (await r.json()) as Res;
  } catch {
    return { ok: false, error: "ارتباط با سرور برقرار نشد" };
  }
}

/** دکمه‌ی عملیات: درخواست JSON، (اختیاری) تأیید، نمایش نتیجه و رفرش صفحه */
export function Act({ url, body, method = "POST", label, cls = "", confirm, refresh = true }: { url: string; body?: unknown; method?: string; label: ReactNode; cls?: string; confirm?: string; refresh?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: string; bad: boolean } | null>(null);
  return (
    <span>
      <button
        className={cls}
        disabled={busy}
        onClick={async () => {
          if (confirm && !window.confirm(confirm)) return;
          setBusy(true);
          setMsg(null);
          const r = await call(url, method, body);
          setBusy(false);
          setMsg({ t: r.ok ? (r.message ?? "انجام شد") : (r.error ?? "خطا"), bad: !r.ok });
          if (r.ok && refresh) router.refresh();
        }}
      >
        {busy ? "…" : label}
      </button>
      {msg && <div className={`msg ${msg.bad ? "err" : ""}`}>{msg.t}</div>}
    </span>
  );
}

/** فرم کوچک: فیلدهای کنترل‌شده → یک درخواست JSON */
export function MiniForm({ url, method = "POST", fields, extra, submit, onlyChanged = false }: {
  url: string; method?: string; submit: string; onlyChanged?: boolean;
  fields: { name: string; label?: string; value?: string | number | null; type?: "text" | "number" | "checkbox"; width?: string; placeholder?: string }[];
  extra?: Record<string, unknown>;
}) {
  const router = useRouter();
  const init = Object.fromEntries(fields.map((f) => [f.name, f.type === "checkbox" ? Boolean(f.value) : (f.value ?? "")]));
  const [v, setV] = useState<Record<string, string | number | boolean>>(init);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: string; bad: boolean } | null>(null);
  return (
    <div>
      <div className="row">
        {fields.map((f) =>
          f.type === "checkbox" ? (
            <label key={f.name}><input type="checkbox" checked={Boolean(v[f.name])} onChange={(e) => setV({ ...v, [f.name]: e.target.checked })} /> {f.label}</label>
          ) : (
            <input key={f.name} className={f.type === "number" ? "n" : ""} style={f.width ? { width: f.width } : undefined} type="text" inputMode={f.type === "number" ? "numeric" : undefined} title={f.label} placeholder={f.placeholder ?? f.label}
              value={String(v[f.name] ?? "")} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />
          ),
        )}
        <button className="pri" disabled={busy} onClick={async () => {
          setBusy(true); setMsg(null);
          const body: Record<string, unknown> = { ...extra };
          for (const f of fields) {
            if (onlyChanged && v[f.name] === init[f.name]) continue;
            body[f.name] = f.type === "number" ? (v[f.name] === "" ? null : Number(String(v[f.name]).replace(/[, ]/g, ""))) : v[f.name];
          }
          const r = await call(url, method, body);
          setBusy(false);
          setMsg({ t: r.ok ? (r.message ?? "ذخیره شد") : (r.error ?? "خطا"), bad: !r.ok });
          if (r.ok) router.refresh();
        }}>{busy ? "…" : submit}</button>
      </div>
      {msg && <div className={`msg ${msg.bad ? "err" : ""}`}>{msg.t}</div>}
    </div>
  );
}

export function LogoutButtons() {
  const router = useRouter();
  const out = async (all: boolean) => { await call("/api/admin/auth/logout", "POST", { all }); router.replace("/admin/login"); };
  return (<><button onClick={() => out(false)}>خروج</button> <button onClick={() => out(true)} title="خروج از همه‌ی دستگاه‌ها">خروج از همه</button></>);
}

export function Login() {
  const router = useRouter();
  const [link, setLink] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "wait" | "denied" | "expired" | "error">("idle");
  const [err, setErr] = useState("");
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);
  const start = async () => {
    setErr(""); setState("idle");
    const r = await call("/api/admin/auth/start", "POST");
    if (!r.ok) { setState("error"); setErr(r.error ?? "خطا"); return; }
    setLink(String(r.link)); setState("wait");
    window.open(String(r.link), "_blank", "noopener");
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(async () => {
      const p = await call("/api/admin/auth/poll", "POST");
      const s = p.state as string | undefined;
      if (s === "approved") { if (timer.current) clearInterval(timer.current); router.replace("/admin"); router.refresh(); }
      else if (s === "denied" || s === "expired" || s === "invalid") { if (timer.current) clearInterval(timer.current); setState(s === "denied" ? "denied" : "expired"); }
    }, 2000);
  };
  return (
    <div className="card login">
      <h2>🔐 پنل مدیریت</h2>
      <p className="mut">ورود فقط با تلگرام و فقط برای شناسه‌ی عددی ادمین‌ها ممکن است.</p>
      <button className="pri" style={{ padding: "9px 22px" }} onClick={start} disabled={state === "wait"}>ورود با تلگرام</button>
      {state === "wait" && link && (
        <p>در تلگرام باز می‌شود؛ دکمه‌ی «تأیید ورود» را بزنید.<br />اگر باز نشد: <a href={link} target="_blank" rel="noopener noreferrer">باز کردن در تلگرام</a><br /><span className="mut">در انتظار تأیید… (۵ دقیقه اعتبار)</span></p>
      )}
      {state === "denied" && <p className="err">ورود در تلگرام رد شد.</p>}
      {state === "expired" && <p className="err">درخواست منقضی شد؛ دوباره تلاش کنید.</p>}
      {state === "error" && <p className="err">{err}</p>}
    </div>
  );
}

export function BroadcastForm() {
  const [text, setText] = useState("");
  const [ok, setOk] = useState(false);
  const [job, setJob] = useState<{ total: number; sent: number; failed: number; running: boolean } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    const t = setInterval(async () => { const r = await call("/api/admin/broadcast", "GET"); if (r.ok) setJob((r.job as typeof job) ?? null); }, 2500);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="card">
      <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="متن پیام (متن ساده، حداکثر ۳۵۰۰ نویسه)" />
      <div className="row" style={{ marginTop: 8 }}>
        <label><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> تأیید می‌کنم این پیام برای همه‌ی کاربران ربات ارسال شود</label>
        <button className="pri" disabled={!ok || text.trim().length < 2 || job?.running} onClick={async () => {
          setErr("");
          const r = await call("/api/admin/broadcast", "POST", { text, confirm: true });
          if (!r.ok) setErr(r.error ?? "خطا"); else { setJob(r.job as typeof job); setOk(false); }
        }}>ارسال</button>
      </div>
      {err && <div className="msg err">{err}</div>}
      {job && <p className="msg">{job.running ? "در حال ارسال… " : "پایان — "}ارسال‌شده {job.sent} از {job.total} | ناموفق {job.failed}</p>}
    </div>
  );
}
