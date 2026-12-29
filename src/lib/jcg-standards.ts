import type {
  BlockerCategory,
  CuringElementType,
  EngineerName,
  FocusTag,
} from '../types/database';

export const ENGINEERS: EngineerName[] = ['Prabin R.', 'Rojal', 'Basu', 'Milan'];

export const FOCUS_TAGS: FocusTag[] = [
  'Normal',
  'Dhalan',
  'Mobilization',
  'Testing',
  'Blocked',
];

export const BLOCKER_CATEGORIES: BlockerCategory[] = [
  'Drawing',
  'Material',
  'Machine',
  'Safety',
  'Client',
  'Neighbor',
  'General',
];

export interface SeedSiteDef {
  id: string;
  name: string;
  engineer_name: EngineerName;
}

export const INITIAL_SITES: SeedSiteDef[] = [
  // Prabin R.
  { id: 'site-kaushaltar', name: 'Kaushaltar', engineer_name: 'Prabin R.' },
  { id: 'site-kapan', name: 'Kapan', engineer_name: 'Prabin R.' },
  { id: 'site-makalbari', name: 'Makalbari', engineer_name: 'Prabin R.' },
  { id: 'site-nilopul', name: 'Nilopul', engineer_name: 'Prabin R.' },
  // Rojal
  { id: 'site-gatthaghar', name: 'Gatthaghar', engineer_name: 'Rojal' },
  { id: 'site-sallaghari', name: 'Sallaghari', engineer_name: 'Rojal' },
  { id: 'site-thimi', name: 'Thimi', engineer_name: 'Rojal' },
  { id: 'site-godawari', name: 'Godawari', engineer_name: 'Rojal' },
  // Basu
  { id: 'site-halchowk', name: 'Halchowk', engineer_name: 'Basu' },
  { id: 'site-naikap', name: 'Naikap', engineer_name: 'Basu' },
  { id: 'site-loha-chowk', name: 'Loha Chowk', engineer_name: 'Basu' },
  { id: 'site-nakhipot', name: 'Nakhipot', engineer_name: 'Basu' },
  { id: 'site-bhaisepati', name: 'Bhaisepati', engineer_name: 'Basu' },
  // Milan
  { id: 'site-khumaltar', name: 'Khumaltar', engineer_name: 'Milan' },
  { id: 'site-thamel', name: 'Thamel', engineer_name: 'Milan' },
];

export interface RoutineItemDef {
  key: string;
  title: string;
  helper: string;
}

export interface RoutineBlockDef {
  id: string;
  time: string;
  blockName: string;
  items: RoutineItemDef[];
}

export const ROUTINE_BLOCKS: RoutineBlockDef[] = [
  {
    id: 'morning',
    time: '8:30 AM',
    blockName: 'Morning Launch',
    items: [
      {
        key: 'm1',
        title: 'Check High-Risk Sites (Dhalan / Piling / JCB / Test)',
        helper:
          'Confirm start time, labor/lifting team, 75%+ water tank stock, cement/aggregate on site, mixer working, and tripal protection on adjacent property.',
      },
      {
        key: 'm2',
        title: 'Verify Morning Site Photos & Manpower',
        helper:
          'Scan all 4 engineer chats; spot stalled sites, absent workers, or equipment breakdowns before 10 AM.',
      },
      {
        key: 'm3',
        title: 'Confirm Specialist & Vendor Visits',
        helper:
          'Call/confirm scheduled electricians, plumbers, welders, piling/enar teams, JCBs, or water tankers.',
      },
      {
        key: 'm4',
        title: 'Enforce PPE Compliance',
        helper:
          'Verify white helmets (engineers), yellow helmets (workers), and safety jackets on site photos (mandatory during dhalan & shoots).',
      },
    ],
  },
  {
    id: 'midday',
    time: '12:00 PM',
    blockName: 'Midday Technical & Client Check',
    items: [
      {
        key: 'd1',
        title: 'Verify Latest Drawings & Dimensions',
        helper:
          'Confirm engineers use the latest revised structural/architectural/interior PDF or 3D; check rebar cut/lap lengths, wall offsets, and window/pipe clearances.',
      },
      {
        key: 'd2',
        title: 'Verify Boundaries & Levels Before Cutting/Casting',
        helper:
          'Confirm naksha vs. lalpurja vs. actual field area and road/plinth/sanitation levels before excavation or boundary pillars.',
      },
      {
        key: 'd3',
        title: 'Enforce Quality & Sequencing (SOP)',
        helper:
          'Check fiber mesh before plaster, pressure test before waterproofing, metal stands before terrace waterproofing, and delivered sand/brick quality.',
      },
      {
        key: 'd4',
        title: 'Client Group Updates & Sign-Off Meetings',
        helper:
          'Ensure engineers post milestones in client groups; schedule client meetings (kitchen, electrical, stair).',
      },
      {
        key: 'd5',
        title: 'Capture Media for Marketing/Records',
        helper:
          'Collect clean multi-angle photos/videos of tests, elevations, and dhalan; coordinate shooting teams.',
      },
    ],
  },
  {
    id: 'afternoon',
    time: '2:30 PM',
    blockName: 'Office Sync & ERP Audit',
    items: [
      {
        key: 'a1',
        title: 'Audit ERP DSR Compliance (All 15 Sites)',
        helper:
          'Check missing DSRs (>1 day) and ensure all sites are properly assigned to engineers in ERP.',
      },
      {
        key: 'a2',
        title: 'Audit Material Receipts & Stock Approvals',
        helper:
          'Confirm delivered goods are marked Received and stock adjustments are completed same-day in ERP.',
      },
      {
        key: 'a3',
        title: 'Cross-Check Supplier Bills vs. DSRs',
        helper:
          'Compare tipper counts, waterproofing bills, and vendor invoices against engineer DSRs; resolve mismatches immediately.',
      },
      {
        key: 'a4',
        title: 'Check Inter-Site Material Reuse',
        helper:
          'Check other sites for idle pipes, drums, C-channels, plain sheets, or leftover cement before approving new purchases.',
      },
      {
        key: 'a5',
        title: 'Housekeeping & Neighbor Relations',
        helper:
          'Follow up on clearing road gitti/sand, debris, old sheds, and cleaning neighboring khet/plots.',
      },
    ],
  },
  {
    id: 'evening',
    time: '6:30 PM',
    blockName: 'Evening Lock & Next-Day Prep',
    items: [
      {
        key: 'e1',
        title: "Lock Tomorrow's Material Orders",
        helper:
          'Place required cement (OPC/PPC brand/grade), sand, brick, and aggregate orders before cut-off with unloading locations.',
      },
      {
        key: 'e2',
        title: "Confirm Tomorrow's Schedule & Open Blockers",
        helper:
          "Lock tomorrow's dhalan/meetings/vendor visits and review unresolved blockers or consultant escalations.",
      },
    ],
  },
];

export const TOTAL_ROUTINE_ITEMS = ROUTINE_BLOCKS.reduce(
  (sum, block) => sum + block.items.length,
  0
);

export const SITE_TOGGLE_FIELDS = [
  { key: 'morning_ok', label: 'Morning OK' },
  { key: 'tech_drawing_ok', label: 'Tech/Dwg OK' },
  { key: 'client_updated', label: 'Client Updated' },
  { key: 'erp_dsr_ok', label: 'ERP DSR OK' },
  { key: 'bill_stock_ok', label: 'Bill/Stock OK' },
  { key: 'tomorrow_ordered', label: 'Next-Day Ordered' },
] as const;

export type SiteToggleKey = (typeof SITE_TOGGLE_FIELDS)[number]['key'];

/**
 * Maps each of the 6 site check buttons on the Sites tab directly to the
 * required routine items from ROUTINE_BLOCKS (exact same source of truth).
 */
export const SITE_CHECK_ROUTINE_MAP: Record<SiteToggleKey, string[]> = {
  morning_ok: ['m1', 'm2', 'm3', 'm4'],
  tech_drawing_ok: ['d1', 'd2', 'd3'],
  client_updated: ['d4', 'd5'],
  erp_dsr_ok: ['a1', 'a2'],
  bill_stock_ok: ['a3', 'a4', 'a5'],
  tomorrow_ordered: ['e1', 'e2'],
};

export interface HoldPointDef {
  code: string;
  title: string;
  timing: string;
  stageOptions?: string[];
  items: { key: string; label: string }[];
}

export const HOLD_POINTS: HoldPointDef[] = [
  {
    code: 'HP-01',
    title: 'Site Plan & Layout Verification',
    timing: 'Before excavation',
    items: [
      { key: 'row', label: 'ROW verified against approved naksha' },
      { key: 'setback', label: 'Building setback confirmed' },
      { key: 'grid', label: 'Column grid marked and checked' },
      { key: 'diagonal', label: 'Diagonal check verified' },
      { key: 'benchmark', label: 'Benchmark level fixed' },
      { key: 'property_line', label: 'Property line verification (naksha vs. lalpurja vs. field)' },
      {
        key: 'site_plan_dwg',
        label: 'Site plan drawing with existing GL / footing depth / road level / proposed DPC submitted',
      },
    ],
  },
  {
    code: 'HP-02',
    title: 'Excavation Check',
    timing: 'Before PCC',
    items: [
      { key: 'length', label: 'Length verified per drawing' },
      { key: 'width', label: 'Width verified per drawing' },
      { key: 'depth', label: 'Depth verified from benchmark/GL' },
      { key: 'soil', label: 'Soil condition acceptable' },
      { key: 'loose_soil', label: 'Loose soil completely removed' },
      { key: 'dewatering', label: 'Dewatering done' },
      { key: 'photo', label: 'Overall excavation photo captured' },
    ],
  },
  {
    code: 'HP-03',
    title: 'Footing Reinforcement & Concreting',
    timing: 'Before concrete',
    items: [
      { key: 'layout', label: 'Layout reconfirmed' },
      { key: 'sizes', label: 'Footing sizes verified' },
      { key: 'rebar', label: 'Bar diameter & spacing checked' },
      { key: 'cover', label: 'Cover blocks placed properly' },
      { key: 'centering', label: 'Column centering verified' },
      { key: 'strap', label: 'Strap beams checked (where applicable)' },
      { key: 'bucket', label: 'Calibrated bucket ready' },
      { key: 'mixer', label: 'Machine mixer operational' },
      { key: 'vibrator', label: 'Needle vibrator operational' },
      { key: 'weather', label: 'Weather acceptable for pouring' },
      { key: 'mix', label: 'Mix ratio 1:2:3 verified' },
      { key: 'photo', label: 'Overall footing photo captured' },
    ],
  },
  {
    code: 'HP-04',
    title: 'Lower Tie Beam Check',
    timing: 'Before concreting',
    items: [
      { key: 'soling_pcc', label: 'Soling / PCC base complete & clean' },
      { key: 'rebar', label: 'Beam size & reinforcement verified' },
      { key: 'cover', label: 'Cover blocks placed' },
      { key: 'shuttering', label: 'Shuttering plumb, tight & supported' },
      { key: 'mix', label: 'Mix ratio 1:2:3 verified' },
    ],
  },
  {
    code: 'HP-05',
    title: 'Upper Tie Beam / DPC Check',
    timing: 'Before concreting',
    items: [
      { key: 'projection', label: 'Beam projection per design' },
      { key: 'rebar', label: 'Size & reinforcement verified' },
      { key: 'cover', label: 'Cover blocks placed' },
      { key: 'shuttering', label: 'Shuttering plumb, tight & braced' },
      { key: 'row_setback', label: 'ROW & setbacks re-checked' },
      { key: 'mix', label: 'Mix ratio 1:2:3 verified' },
      { key: 'photos', label: 'Before & after photos captured' },
    ],
  },
  {
    code: 'HP-06',
    title: 'Slab Formwork & Reinforcement (1st–5th Slab)',
    timing: 'Before slab casting',
    stageOptions: ['1st Slab', '2nd Slab', '3rd Slab', '4th Slab', '5th Slab'],
    items: [
      { key: 'projection', label: 'Slab projection per exterior design' },
      { key: 'beam_rebar', label: 'Beam size & rebar verified' },
      { key: 'slab_rebar', label: 'Slab rebar spacing, crank & laps verified' },
      { key: 'cover', label: 'Cover blocks placed across slab & beams' },
      { key: 'conduits', label: 'Electrical conduits & fan boxes fixed' },
      { key: 'stair_rebar', label: 'Stair reinforcement verified' },
      { key: 'formworks', label: 'Formworks level, sealed & oiled' },
      { key: 'props', label: 'Props plumb, braced & base-supported' },
      { key: 'equipment', label: 'Calibrated bucket / mixer / vibrator checked' },
      { key: 'mix', label: 'Mix ratio 1:2:3 verified' },
    ],
  },
  {
    code: 'HP-07',
    title: 'Wall Layout & Masonry Completion',
    timing: 'During & post-masonry',
    stageOptions: ['Ground Floor', '1st Floor', '2nd Floor', '3rd Floor', '4th Floor'],
    items: [
      { key: 'chaukosh', label: 'Chaukosh fixed accurately' },
      { key: 'plumb', label: 'Plumb checked' },
      { key: 'line', label: 'Line checked' },
      { key: 'level', label: 'Level checked' },
      { key: 'joint', label: 'Joint thickness uniform' },
      { key: 'soaking', label: 'Brick soaking done prior to laying' },
      { key: 'mortar', label: 'Mortar ratio verified (9" = 1:5, 4" = 1:4)' },
      { key: 'layout_confirm', label: 'Layout confirmed with PM / Interior Designer' },
      { key: 'beam_joint', label: 'Beam-joint packing waited 10 days after wall curing' },
    ],
  },
  {
    code: 'HP-08',
    title: 'Plumbing Pressure Test',
    timing: 'Before waterproofing',
    items: [
      { key: 'hot_cold', label: 'Hot/cold water lines laid per drawing' },
      { key: 'joints', label: 'All joints checked & secure' },
      { key: 'slope', label: 'Drainage slope verified' },
      { key: 'leakage', label: 'Leakage check passed under pressure' },
      { key: 'wastages', label: 'Wastage outlets correctly positioned' },
      {
        key: 'metal_stands',
        label: 'Terrace metal stair / tank stand / cloth stand installed BEFORE waterproofing',
      },
      { key: 'water_tank', label: 'Water tank placement planned' },
      { key: 'test_date', label: 'Pressure test date noted in log' },
    ],
  },
  {
    code: 'HP-09',
    title: 'Waterproofing Finalization',
    timing: 'Before tiling',
    items: [
      {
        key: 'bath_membrane',
        label: 'Bathroom 400 GSM membrane (full floor + 3 ft wall upturn)',
      },
      {
        key: 'terrace_membrane',
        label: 'Terrace 400 GSM membrane (1 ft wall + 1 ft slab edge)',
      },
      { key: 'door_level', label: 'Terrace door level cross-verified' },
      { key: 'ponding', label: 'Completion & ponding test passed' },
    ],
  },
  {
    code: 'HP-10',
    title: 'Tiles, Granite & Flooring',
    timing: 'After completion',
    items: [
      { key: 'wp_approved', label: 'Waterproofing approved prior' },
      { key: 'slope', label: 'Floor level & slope checked' },
      { key: 'alignment', label: 'Tile alignment verified' },
      { key: 'spacers', label: 'Spacer joint width uniform' },
      { key: 'hollow', label: 'Hollow sound test passed' },
      { key: 'epoxy', label: 'Epoxy grouting done (bath/terrace)' },
      { key: 'granite', label: 'Granite molding/polishing complete' },
      { key: 'cleaning', label: 'Cleaning & surface safety protection done' },
    ],
  },
  {
    code: 'HP-11',
    title: 'Doors & Windows Installation',
    timing: 'Before final finishes',
    items: [
      { key: 'primer', label: 'One coat color applied BEFORE installation' },
      { key: 'sizes', label: 'Sizes & numbers match drawing' },
      { key: 'hardware', label: 'Hardware & accessories fitted properly' },
      { key: 'mesh', label: 'Net doors / UPVC mesh checked' },
    ],
  },
  {
    code: 'HP-12',
    title: 'Final Fittings & Handover Readiness',
    timing: 'Before handover',
    items: [
      { key: 'railings', label: 'Railings secure & finished' },
      { key: 'glass', label: 'Glass fittings complete & clean' },
      { key: 'sanitary', label: 'Sanitary fittings tested (no leaks)' },
      { key: 'electrical', label: 'Electrical fixtures tested' },
      { key: 'solar', label: 'Solar water heater (375L) commissioned' },
      { key: 'parquet', label: 'Parquet / SPC installed cleanly' },
      { key: 'stair_wood', label: 'Staircase wooden planks / railing polished' },
      {
        key: 'snag_list',
        label: 'Final snag list closed (Civil, Electrical, Plumbing, WP, Paint, Doors, Windows, External)',
      },
      { key: 'final_clean', label: 'Final cleaning & testing complete' },
    ],
  },
];

export interface CuringRule {
  elementType: CuringElementType;
  deshutterDays: number;
  curingDays: number;
  pondingDays: number;
  note: string;
}

export const CURING_RULES: Record<CuringElementType, CuringRule> = {
  Slab: {
    elementType: 'Slab',
    deshutterDays: 21,
    curingDays: 21,
    pondingDays: 3,
    note: 'Water ponding 3 days; cure alongside works 21 days; remove formwork at 21 days.',
  },
  Staircase: {
    elementType: 'Staircase',
    deshutterDays: 15,
    curingDays: 21,
    pondingDays: 0,
    note: 'De-shutter after 15 days; continue curing up to 21 days.',
  },
  'Column/Beam': {
    elementType: 'Column/Beam',
    deshutterDays: 1,
    curingDays: 10,
    pondingDays: 0,
    note: 'De-shutter after 24 hrs; cure 10 days with gunny bag.',
  },
  'Wall/Plaster': {
    elementType: 'Wall/Plaster',
    deshutterDays: 0,
    curingDays: 7,
    pondingDays: 0,
    note: 'Cure minimum 7 days after masonry or plaster.',
  },
  'Beam-Wall Joint': {
    elementType: 'Beam-Wall Joint',
    deshutterDays: 0,
    curingDays: 10,
    pondingDays: 0,
    note: 'Wait 10 days after wall work & curing before joint packing.',
  },
};

export const MAJOR_MILESTONES: { order: number; name: string }[] = [
  { order: 1, name: 'Camp setup' },
  { order: 2, name: 'DPC' },
  { order: 3, name: 'First Slab' },
  { order: 4, name: 'Second Slab' },
  { order: 5, name: 'Third Slab' },
  { order: 6, name: 'Fourth Slab' },
  { order: 7, name: 'Roof Slab' },
  { order: 8, name: 'Brick works Complete' },
  { order: 9, name: 'Plaster + Kora Masino + Compound Wall' },
  { order: 10, name: 'Waterproof Complete' },
  { order: 11, name: 'Tiles & Granites Complete' },
  { order: 12, name: 'Metal Complete' },
  { order: 13, name: 'Door installation complete' },
  { order: 14, name: 'Window installation complete' },
  { order: 15, name: 'Plumbing complete' },
  { order: 16, name: 'Electrical complete' },
  { order: 17, name: 'Furniture complete' },
  { order: 18, name: 'False ceiling complete' },
  { order: 19, name: 'Paint Complete' },
  {
    order: 20,
    name: 'Other Final Fittings (Solar, Parquet, SPC, Toughened glass, water vessel)',
  },
  { order: 21, name: 'Final cleaning Complete' },
  { order: 22, name: 'Handover' },
];

export const JCG_SPECS = {
  ratios: [
    { item: 'PCC', ratio: '1:4:4' },
    { item: 'RCC (Footing, Column, Beam, Slab)', ratio: '1:2:3' },
    { item: '9" Brick Masonry', ratio: '1:5' },
    { item: '4" Brick Masonry', ratio: '1:4' },
    { item: 'Plaster & Toe Wall', ratio: '1:5' },
    { item: 'Kora Masino', ratio: '1:3:3' },
  ],
  materials: [
    {
      category: 'OPC Cement (Structure)',
      spec: 'Shivam / United (43 Grade)',
    },
    {
      category: 'PPC Cement (Wall & Plaster)',
      spec: 'Rajdhani / Huaxin (33 Grade)',
    },
    {
      category: 'Rebar',
      spec: 'Ambe / Shree Steels (Fe500)',
    },
    {
      category: 'Sand, Aggregate & Brick',
      spec: 'Sand: Double wash · Aggregate: Crushed black 20/30 down · Brick: No.1 bricks',
    },
    {
      category: 'Waterproofing',
      spec: '400 GSM Membrane (Bathrooms full floor + 3 ft wall; Terrace 2 ft edge / 1 ft wall + 1 ft slab; Epoxy grouting in bathrooms/terrace; Polymer coating on water reservoir)',
    },
    {
      category: 'Plumbing',
      spec: 'Mangalam CPVC/PVC & HDPE, Panchakanya Steel Vertical 2×1000L, Nepatop 1000L sedimentation tank, 375L Osmo/Apollo Solar, Cera/Parryware sanitary, 1 HP Indian pumps (3 nos)',
    },
    {
      category: 'Electrical',
      spec: 'Rathi FRLS wires, Modular switches (1st & 3rd floor living/kitchen/dining), Semi-modular elsewhere',
    },
    {
      category: 'Doors / Windows / Paint',
      spec: 'Nepali Saal chaukosh (3"×4" indoor, 3"×5" main), WPC bathroom doors, UPVC White windows (5mm clear glass + mesh), Asian Paints (double putty, tractor/royal emulsion, Apex exterior, Chapra polish on Sisau staircase/railing)',
    },
  ],
  timers: [
    {
      element: 'Column & Tie Beam',
      detail: 'De-shutter after 24 hrs, cure 10 days (gunny bag)',
    },
    {
      element: 'Wall & Plaster',
      detail: 'Cure minimum 7 days',
    },
    {
      element: 'Beam-Wall Joint Packing',
      detail: 'Wait 10 days after wall work & curing',
    },
    {
      element: 'Staircase',
      detail: 'De-shutter after 15 days',
    },
    {
      element: 'Slab',
      detail: 'Water ponding 3 days, curing alongside works 21 days, formwork removal 21 days',
    },
  ],
};
