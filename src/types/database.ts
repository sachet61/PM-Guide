export type EngineerName = 'Prabin R.' | 'Rojal' | 'Basu' | 'Milan';

export type FocusTag = 'Normal' | 'Dhalan' | 'Mobilization' | 'Testing' | 'Blocked';

export type BlockerCategory =
  | 'Drawing'
  | 'Material'
  | 'Machine'
  | 'Safety'
  | 'Client'
  | 'Neighbor'
  | 'General';

export type BlockerStatus = 'Open' | 'In Progress' | 'Resolved';

export type HoldPointStatus = 'Pending' | 'Inspected' | 'Approved';

export type CuringElementType =
  | 'Slab'
  | 'Staircase'
  | 'Column/Beam'
  | 'Wall/Plaster'
  | 'Beam-Wall Joint';

export type MilestoneStatus = 'Pending' | 'In Progress' | 'Done';

export type AppTab = 'routine' | 'sop' | 'blockers' | 'erp' | 'history';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export interface Site {
  id: string;
  name: string;
  engineer_name: EngineerName;
  is_active: boolean;
  created_at: string;
}

export interface DailyRoutineCheck {
  id: string;
  log_date: string;
  block_name: string;
  item_key: string;
  completed: boolean;
  updated_at: string;
}

export interface PmDailySummary {
  id: string;
  log_date: string;
  general_log: string;
  ceo_simon_sync_notes: string;
  tomorrow_priorities: string;
  updated_at: string;
}

export interface PmSiteLog {
  id: string;
  log_date: string;
  site_id: string;
  focus_tag: FocusTag;
  morning_ok: boolean;
  tech_drawing_ok: boolean;
  client_updated: boolean;
  erp_dsr_ok: boolean;
  bill_stock_ok: boolean;
  tomorrow_ordered: boolean;
  pm_log_note: string;
  audit_or_transfer_note: string;
  updated_at: string;
}

export interface Blocker {
  id: string;
  site_id: string;
  category: BlockerCategory;
  title: string;
  assigned_to: string;
  due_date: string | null;
  status: BlockerStatus;
  created_at: string;
  resolved_at: string | null;
  archived_at?: string | null;
}

export interface SiteHoldPoint {
  id: string;
  site_id: string;
  hp_code: string;
  floor_or_stage: string;
  status: HoldPointStatus;
  checklist_json: Record<string, boolean>;
  photos_verified: boolean;
  pm_notes: string;
  approved_at: string | null;
  updated_at: string;
}

export interface SiteCuringTimer {
  id: string;
  site_id: string;
  element_type: CuringElementType;
  element_label: string;
  cast_or_start_date: string;
  deshutter_days: number;
  curing_days: number;
  completed: boolean;
  created_at: string;
}

export interface SiteMilestone {
  id: string;
  site_id: string;
  milestone_order: number;
  milestone_name: string;
  target_date: string | null;
  completed_date: string | null;
  status: MilestoneStatus;
}

export type WhatsappInboxStatus =
  | 'Pending'
  | 'Processed'
  | 'Applied'
  | 'Dismissed'
  | 'Failed';

export interface WhatsappInboxItem {
  id: string;
  dedupe_key: string;
  sender: string;
  group_name: string;
  message_text: string;
  received_at: string;
  status: WhatsappInboxStatus;
  ai_site_id: string | null;
  ai_site_name: string;
  ai_priority: 'High' | 'Normal' | 'Low';
  ai_summary: string;
  ai_watchout: string;
  ai_draft_reply: string;
  ai_actions_json: unknown[];
  attempts: number;
  last_error: string;
  processed_at: string | null;
  created_at: string;
}

export interface WorkspaceData {
  sites: Site[];
  routineChecks: DailyRoutineCheck[];
  dailySummaries: PmDailySummary[];
  siteLogs: PmSiteLog[];
  blockers: Blocker[];
  holdPoints: SiteHoldPoint[];
  curingTimers: SiteCuringTimer[];
  milestones: SiteMilestone[];
}
