import type { ReactNode } from "react";
import Link from "next/link";
import { Inbox, Search, type LucideIcon } from "lucide-react";

/** اجزای نمایشی سمت سرور (بدون وضعیت) */

export function PageHead({ title, icon: Icon, sub, children }: { title?: string; icon?: LucideIcon; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="hd">
      <div>
        {title && <h2>{Icon && <Icon size={22} />}{title}</h2>}
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

export function Stat({ icon: Icon, label, value, sub, tone = "" }: { icon: LucideIcon; label: string; value: ReactNode; sub?: ReactNode; tone?: "" | "warn" | "bad" }) {
  return (
    <div className="stat">
      <div className={`chip ${tone}`}><Icon size={19} /></div>
      <div className="k">{label}</div>
      <div className="v">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

export function Badge({ tone = "", children }: { tone?: "ok" | "bad" | "warn" | ""; children: ReactNode }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}

export function Avatar({ name }: { name?: string | null }) {
  const ch = (name ?? "").replace(/^@/, "").trim().charAt(0).toUpperCase();
  return <span className="av ltr">{ch || "#"}</span>;
}

export function Empty({ text = "موردی پیدا نشد." }: { text?: string }) {
  return <div className="empty"><Inbox size={30} /><span>{text}</span></div>;
}

export interface DTRow { key: string | number; cells: ReactNode[] }
/**
 * جدول واکنش‌گرا: روی دسکتاپ جدول، روی موبایل کارت (هر سلول با برچسب ستون).
 * actions=true یعنی ستون آخر دکمه‌های عملیات است (بدون برچسب).
 */
export function DT({ head, rows, actions = false, empty }: { head: string[]; rows: DTRow[]; actions?: boolean; empty?: string }) {
  if (rows.length === 0) return <div className="tw"><Empty text={empty} /></div>;
  return (
    <div className="tw">
      <table>
        <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              {r.cells.map((c, i) => {
                const isAct = actions && i === head.length - 1;
                return <td key={i} data-l={isAct ? "" : head[i]} className={isAct ? "act" : undefined}>{c}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Tabs({ items, active }: { items: { key: string; label: string; href: string }[]; active: string }) {
  return (
    <div className="seg" role="tablist">
      {items.map((t) => <Link key={t.key} href={t.href} role="tab" aria-selected={t.key === active} className={t.key === active ? "on" : ""}>{t.label}</Link>)}
    </div>
  );
}

export function SearchBar({ placeholder, name = "q", value, hidden = {} }: { placeholder: string; name?: string; value: string; hidden?: Record<string, string> }) {
  return (
    <form className="row">
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className="search"><Search size={17} /><input name={name} defaultValue={value} placeholder={placeholder} aria-label={placeholder} /></div>
      <button className="pri">جستجو</button>
    </form>
  );
}

export function Pager({ prev, next }: { prev?: string; next?: string }) {
  if (!prev && !next) return null;
  return <div className="pager">{prev && <Link className="btn" href={prev}>قبلی</Link>}{next && <Link className="btn" href={next}>بعدی</Link>}</div>;
}
