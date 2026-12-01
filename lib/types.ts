export type GuestState = 'pending' | 'attending' | 'declined' | 'awaiting_clarification' | 'unresolved';
export type FinalStatus = 'ATTENDING' | 'DECLINED' | 'WAITLISTED' | 'NO_REPLY';
export interface Diet { requirement: string; count: number }

export interface Run {
  id: string; event_id: string; event_name: string; venue_capacity: number; host_email: string;
  reminder_gap_min: number; window_min: number; status: 'active' | 'closed';
  t0: Date; closes_at: Date; reminders_sent: number; warnings: string[];
  final_report: string | null; created_at: Date; closed_at: Date | null;
}
export interface Guest {
  id: string; run_id: string; guest_id: string; name: string; email: string; vip: boolean; row_order: number;
  token: string; state: GuestState; plus_ones: number; dietary: Diet[]; do_not_email: boolean; bounced: boolean;
  reminders_sent: number; clarification_sent: boolean; yes_at: Date | null; last_reply_at: Date | null;
  final_status: FinalStatus | null; final_count: number | null;
}
export interface Message {
  id: string; ord: string; run_id: string | null; guest_row_id: string | null; direction: 'in' | 'out'; kind: string; seq: number;
  to_email: string | null; from_email: string | null; reply_to: string | null; subject: string | null; body: string | null;
  message_id: string | null; in_reply_to: string | null; status: string; attempts: number; error: string | null;
  send_after: Date | null; sent_at: Date | null; received_at: Date | null; ai_input: any; ai_output: any; created_at: Date;
}

export interface Classification {
  attendance: 'yes' | 'no' | 'maybe' | 'unclear';
  plus_ones: number;
  plus_ones_clear: boolean;
  dietary: Diet[];
  opt_out: boolean;
  confidence: number;
  reason: string;
}

export interface RosterError { sheet: string | null; row: number | null; field: string | null; message: string; guest_id?: string }
