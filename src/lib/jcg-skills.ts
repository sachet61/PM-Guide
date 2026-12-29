/**
 * Pure browser- and server-safe domain Skills router for JCG PM Command.
 * Injects compact engineering SOPs, curing rules, ERP/billing reminders,
 * safety escalation rules, and Nepal site spelling aliases only when relevant
 * so Flash Lite / Helium prompts stay fast and token-efficient.
 */

export interface JcgSkillDef {
  id: string;
  title: string;
  keywords: RegExp;
  alwaysInclude?: boolean;
  instructions: string;
}

export const JCG_SKILLS: JcgSkillDef[] = [
  {
    id: 'site_aliases',
    title: 'Site Spelling & Alias Map',
    keywords:
      /\b(kausaltar|kaushaltar|kapan|makalbari|nilopul|gatthaghar|gattagar|sallaghari|sallagari|thimi|godawari|halchowk|naikap|loha|lohachowk|nakhipot|bhaisepati|bhainsepati|khumaltar|thamel|prabin|rojal|basu|milan|simon)\b/i,
    instructions:
      'Site aliases: Kausaltar=Kaushaltar, Bhainsepati=Bhaisepati, Lohachowk/Loha=Loha Chowk, Sallagari=Sallaghari, Gattagar=Gatthaghar. Engineers: Prabin R. (Kaushaltar, Kapan, Makalbari, Nilopul), Rojal (Gatthaghar, Sallaghari, Thimi, Godawari), Basu (Halchowk, Naikap, Loha Chowk, Nakhipot, Bhaisepati), Milan (Khumaltar, Thamel).',
  },
  {
    id: 'concrete_curing',
    title: 'Concrete Pour (Dhalan) & Curing SOP',
    keywords:
      /\b(dhalan|slab|pour|cast|casting|concrete|curing|shutter|deshutter|formwork|cube|slump|vibrator|beam|column|footing|pcc|tie beam|staircase|1:2:3|mix)\b/i,
    instructions:
      'Concrete & Curing SOP: Slab deshutter=21d/curing=21d; Staircase deshutter=14d/curing=14d; Column/Beam vertical side=1d/curing=14d; Beam-Wall Joint=10d mandatory wait before brickwork/plaster; Wall/Plaster curing=10d. When a pour/casting completes, suggest focusTag="Dhalan" and create_curing_timer. Flag missed vibrators, rain, or premature deshuttering as High watchOut.',
  },
  {
    id: 'hold_points_sop',
    title: 'Hold Points (HP-01 to HP-12) Inspection Rules',
    keywords:
      /\b(hp-?\d+|inspection|naksha|row|setback|excavat|rebar|bar bending|cover block|brick|plaster|waterproof|tile|granite|plumb|conduit|handover|testing|drawing)\b/i,
    instructions:
      'JCG Hold Points: HP-01 Layout/ROW/Setback, HP-02 Excavation before PCC, HP-03 Footing Rebar/Mix 1:2:3, HP-04 Lower Tie Beam, HP-05 Upper Tie Beam/DPC, HP-06 Slab Formwork/Conduits, HP-07 Column Starter/Plumb, HP-08 Brickwork/Lintel/Joint wait, HP-09 Plaster/Grooves, HP-10 Waterproofing 7-day ponding, HP-11 Tiles/MEP, HP-12 Final Handover. Remind to mark tech_drawing_ok when drawings/HP checks are verified.',
  },
  {
    id: 'erp_billing_stock',
    title: 'Materials, Stock, Dispatch & ERP/DSR',
    keywords:
      /\b(dsr|erp|bill|billing|stock|cement|opc|ppc|shivam|rod|steel|sand|gitti|aggregate|brick|tile|jcb|mixer|order|dispatch|supplier|rate|boq|box|bags|trip|tipper)\b/i,
    instructions:
      'Materials & ERP SOP: Verify cement grade (OPC vs PPC), steel dia/quantity, unloading window, and next-day cut-off orders. Map stock/bill confirmations to bill_stock_ok, daily site reports to erp_dsr_ok, and confirmed next-day material dispatches to tomorrow_ordered. Track unconfirmed deliveries in watchOut.',
  },
  {
    id: 'safety_escalation',
    title: 'Safety, Neighbors & CEO Escalation',
    keywords:
      /\b(safety|ppe|helmet|harness|scaffold|accident|injury|stop|halt|neighbor|dispute|municipality|police|urgent|crack|leak|collapse|simon|client complaint)\b/i,
    instructions:
      'Escalation SOP: Stop-work, structural defects, safety/PPE hazards, neighbor/municipality disputes, and CEO/Simon/client escalations must be marked priority="High", consider focusTag="Blocked" or create_blocker, and log CEO-relevant items under summaryField="ceo_simon_sync_notes".',
  },
];

export function selectRelevantSkills(
  inputText: string,
  maxSkills = 3
): { skillIds: string[]; promptBlock: string } {
  const clean = (inputText || '').trim();
  if (!clean) return { skillIds: [], promptBlock: '' };

  const matched: JcgSkillDef[] = [];
  for (const skill of JCG_SKILLS) {
    if (skill.alwaysInclude || skill.keywords.test(clean)) {
      matched.push(skill);
      if (matched.length >= maxSkills) break;
    }
  }

  if (matched.length === 0) {
    return { skillIds: [], promptBlock: '' };
  }

  const promptBlock = matched
    .map((s) => `[SKILL:${s.id}] ${s.instructions}`)
    .join('\n');

  return {
    skillIds: matched.map((s) => s.id),
    promptBlock,
  };
}
