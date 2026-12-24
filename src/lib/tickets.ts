import { query, queryOne } from "@/lib/db";

export type TicketStatus = "open" | "answered" | "closed";
export const DEPTS = ["فنی", "فروش", "مالی"];
export const PRIORITIES = ["کم", "متوسط", "زیاد"];
export interface Ticket { id: number; user_id: number; subject: string; status: TicketStatus; dept: string; priority: string; created_at: Date; updated_at: Date }
export interface TicketMsg { id: number; admin_id: number | null; body: string; photos: string[]; created_at: Date }

export const getTicket = (id: number) => queryOne<Ticket>("SELECT * FROM tickets WHERE id=$1", [id]);
export const ticketMessages = (id: number) => query<TicketMsg>("SELECT * FROM ticket_messages WHERE ticket_id=$1 ORDER BY id", [id]);

/** تیکت و اولین پیام در یک دستور (اتمیک) */
export async function createTicket(userId: number, subject: string, body: string, photos: string[]) {
  const r = await queryOne<{ ticket_id: number }>(
    `WITH t AS (INSERT INTO tickets (user_id, subject) VALUES ($1,$2) RETURNING id)
     INSERT INTO ticket_messages (ticket_id, body, photos) SELECT id, $3, $4::jsonb FROM t RETURNING ticket_id`,
    [userId, subject, body, JSON.stringify(photos)],
  );
  return r!.ticket_id;
}

/** ثبت پاسخ؛ روی تیکت بسته false برمی‌گرداند (ادمین باید اول بازش کند) */
export async function addReply(ticketId: number, adminId: number | null, body: string, photos: string[] = []) {
  const r = await queryOne(
    `WITH t AS (UPDATE tickets SET status=$2, updated_at=now() WHERE id=$1 AND status<>'closed' RETURNING id)
     INSERT INTO ticket_messages (ticket_id, admin_id, body, photos) SELECT id, $3, $4, $5::jsonb FROM t RETURNING id`,
    [ticketId, adminId ? "answered" : "open", adminId, body, JSON.stringify(photos)],
  );
  return Boolean(r);
}

export const setTicketStatus = (id: number, status: TicketStatus) =>
  query("UPDATE tickets SET status=$2, updated_at=now() WHERE id=$1", [id, status]);
