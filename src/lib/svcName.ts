import { query, queryOne } from "@/core";

/**
 * نام نمایشی سرویس برای کاربر: نام یکتای سرور (dc_meta.label؛ مثل cgi-<آیدی>-<یوزر>-<۴ حرف>) و در نبودش #شماره.
 * نام فقط از [A-Za-z0-9 _.-] ساخته می‌شود پس در HTML و متن ساده امن است.
 */
export async function svcLabel(id: number): Promise<string> {
  const r = await queryOne<{ label: string | null }>("SELECT dc_meta->>'label' AS label FROM services WHERE id=$1", [id]);
  return r?.label ?? `#${id}`;
}

/** سرویس‌های قدیمیِ بدون نام (قبل از این نسخه) یک نام یکتا می‌گیرند و ذخیره می‌شود؛ شماره‌ی سرویس هیچ‌وقت نام نمی‌شود */
export async function ensureLabel(s: { id: number; user_id: number; dc_meta?: { label?: string } | null }, prefix = "cgi"): Promise<string> {
  if (s.dc_meta?.label) return s.dc_meta.label;
  for (let i = 0; i < 6; i++) {
    const label = `${prefix}-${s.user_id}-${Math.random().toString(16).slice(2, 6)}${i > 2 ? Math.random().toString(16).slice(2, 4) : ""}`;
    const rows = await query(
      `UPDATE services SET dc_meta = COALESCE(dc_meta,'{}'::jsonb) || jsonb_build_object('label', $2::text)
        WHERE id=$1 AND COALESCE(dc_meta->>'label','')='' AND NOT EXISTS (SELECT 1 FROM services WHERE dc_meta->>'label' = $2) RETURNING id`,
      [s.id, label],
    );
    if (rows.length) return label;
    const cur = await queryOne<{ label: string | null }>("SELECT dc_meta->>'label' AS label FROM services WHERE id=$1", [s.id]);
    if (cur?.label) return cur.label;
  }
  return `${prefix}-${s.user_id}-${s.id.toString(36)}`;
}
