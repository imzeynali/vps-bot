"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { call, toast } from "../../../_c/client";

const DEPTS = ["فنی", "فروش", "مالی"];
const PRIORITIES = ["کم", "متوسط", "زیاد"];

function useSend(url: string) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const send = async (body: unknown) => {
    setBusy(true);
    const r = await call(url, "POST", body);
    setBusy(false);
    toast(r.ok ? (r.message ?? "ذخیره شد") : (r.error ?? "خطا"), !r.ok);
    if (r.ok) router.refresh();
    return r.ok;
  };
  return { busy, send };
}

export function Reply({ url }: { url: string }) {
  const [text, setText] = useState("");
  const { busy, send } = useSend(url);
  return (
    <>
      <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={3000} placeholder="پاسخ خود را بنویسید" aria-label="متن پاسخ" />
      <button className="pri" style={{ marginTop: 10 }} disabled={busy || !text.trim()} onClick={async () => { if (await send({ action: "reply", text })) setText(""); }}>ارسال پاسخ</button>
    </>
  );
}

export function Meta({ url, dept, priority }: { url: string; dept: string; priority: string }) {
  const { busy, send } = useSend(url);
  return (
    <>
      <label>بخش:<select value={dept} disabled={busy} onChange={(e) => send({ action: "meta", dept: e.target.value, priority })}>{DEPTS.map((d) => <option key={d}>{d}</option>)}</select></label>
      <label>اولویت:<select value={priority} disabled={busy} onChange={(e) => send({ action: "meta", dept, priority: e.target.value })}>{PRIORITIES.map((d) => <option key={d}>{d}</option>)}</select></label>
    </>
  );
}
