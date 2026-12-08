// Section 0 & Section 1-3: Single source of truth CONFIG object.
// No business constants are hardcoded outside DEFAULT_CONFIG.

export interface WeekdayWindowConfig {
  weekday: number; // 0 = Sun, 1 = Mon ... 6 = Sat
  label: string;
  open: boolean;
  openTime: string;  // "HH:MM"
  closeTime: string; // "HH:MM" or "24:00"
}

export interface DemoDatasetSpec {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  startDate: string; // DD/MM/YYYY
  days: number;
  includeClosedWeekendRows: boolean;
  includeOutsideWindowRows: boolean;
  closedWeekdayVol: number;
  outsideWindowVol: number;
  ahtSec: number;
  daySlotStartMin: number;
  daySlotEndMin: number;
  patternVolumes: number[];
  segments: string[];
  recommendedCalendar: {
    openWeekdays: number[];
    openTime: string;
    closeTime: string;
  };
  recommendedTargets: {
    slaEnabled: boolean;
    slaPct: number;
    slaThresholdSec: number;
    asaEnabled: boolean;
    asaMaxSec: number;
    ansEnabled: boolean;
    ansMinPct: number;
    patienceMode: 'hard' | 'exponential' | 'none';
    patienceSec: number;
  };
}

export interface UatBenchmarkConfig {
  g1ErlangCVectors: Array<{
    callsPer30: number;
    aht: number;
    seats: number;
    T: number;
    A: number;
    erlangC: number;
    sl: number;
    asaAll: number;
  }>;
  g1ErlangAVectors: Array<{
    callsPer30: number;
    aht: number;
    seats: number;
    patience: number;
    abandon: number;
    ansPct: number;
  }>;
  g1FracAgentsVectors: Array<{
    callsPer30: number;
    aht: number;
    targetSL: number;
    T: number;
    agents: number;
    fracAgents: number;
  }>;
  g1ExactTol: number;
  g1AsaTol: number;
  g1FracTol: number;
  g2HorizonHours: number;
  g2WarmupHours: number;
  g2Replications: number;
  g2Seed: number;
  g2Checks: Array<{
    id: string;
    label: string;
    callsPer30: number;
    aht: number;
    seats: number;
    T: number;
    patienceMode: 'none' | 'exponential';
    patienceSec: number;
    metric: 'sl' | 'pw' | 'asa' | 'abandon';
    expected: number;
    tolerance: number;
    toleranceType: 'abs_pt' | 'rel_pct';
  }>;
  g3Scenario: {
    callsPer30: number;
    aht: number;
    seats: number;
    T: number;
    horizonHours: number;
    warmupHours: number;
    replications: number;
    seed: number;
    expectedSL: number;
    slTolerancePt: number;
    expectedPw: number;
    pwTolerancePt: number;
    expectedAsa: number;
    asaToleranceSec: number;
    minGapFromErlangPt: number;
  };
  g4ArrivalPattern: 'random' | 'poisson' | 'evenly_spaced';
  g4Expected: {
    fileVolume: number;
    excludedVolume: number;
    usedVolume: number;
    workloadHours: number;
    openDays: number;
    n0: number;
    dHours: number;
    seatStartTimes11: string[];
    coverage11: number[];
    searchPath: Array<{ seats: number; pass: boolean }>;
    acceptedSeats: number;
    requiredProductiveHours: number;
  };
  g5Replications: number;
  g5Seed: number;
  g5Rows: Array<{
    seats: number;
    sla: number;
    asa: number;
    ansPct: number;
    abandonPct: number;
    occupancy: number;
    utilization: number;
    pass: boolean;
  }>;
  g5Tolerances: {
    slaPt: number;
    ansPt: number;
    abandonPt: number;
    asaSec: number;
    occupancyPt: number;
    utilizationPt: number;
    abandonedAtClose11ExpectedPct: number;
    abandonedAtClose11TolPt: number;
    unavailable11ExpectedPct: number;
    unavailable11TolPt: number;
  };
  g6AltSeed: number;
  agentBenchmark: {
    flatShrinkageSeats: number;
    flatShrinkageComponents: {
      annualLeavePct: number;
      sickPct: number;
      trainingPct: number;
      coachingPct: number;
      meetingsPct: number;
      attritionPct: number;
    };
    paritySeats: number;
    parityReplications: number;
    paritySeed: number;
  };
  g8Benchmark15k?: {
    datasetId: string;
    replications: number;
    seed: number;
    expectedWorkloadHours: number;
    expectedN0: number;
    expectedMinSeats: number;
    slTolerancePt: number;
    ansTolerancePt: number;
    rows: Array<{
      seats: number;
      expectedSl: number;
      expectedAns: number;
    }>;
  };
}

export type AgentState =
  | 'available'
  | 'on_call'
  | 'acw'
  | 'break'
  | 'lunch'
  | 'meeting'
  | 'training'
  | 'offline';

export interface ShiftTemplateConfig {
  id: string;
  name: string;
  startTime: string;
  lengthHours: number;
  paidBreaksCount: number;
  paidBreakMin: number;
  lunchMin: number;
  lunchWindowStartOffsetMin: number;
  lunchWindowEndOffsetMin: number;
  acwSecPerCall: number;
  scheduledAuxMin: number;
  auxType: 'meeting' | 'training';
}

export interface ShrinkageBreakdownConfig {
  annualLeavePct: number;
  sickPct: number;
  trainingPct: number;
  coachingPct: number;
  meetingsPct: number;
  attritionPct: number;
}

export interface WeeklyPatternConfig {
  daysOffPerAgent: number;
  weekendWeekdays: number[]; // e.g. [5, 6] for UAE Fri-Sat, [6, 0] for Sat-Sun
  staggerOffDays: boolean;
}

export interface ProficiencyTierConfig {
  id: string;
  label: string;
  sharePct: number;
  ahtMultiplier: number;
}

export interface BreakRulesConfig {
  peakProtectionEnabled: boolean;
  peakProtectionStartTime: string;
  peakProtectionEndTime: string;
  minGapBetweenBreaksMin: number;
  staggerOffsetMin: number;
}

export interface AgentSimConfig {
  mode: 'simple' | 'agent';
  staffingInputType: 'template_search' | 'auto_eligible' | 'per_interval_csv';
  shrinkageMode: 'flat_pct' | 'real_offdays';
  shrinkage: ShrinkageBreakdownConfig;
  weeklyPattern: WeeklyPatternConfig;
  shiftTemplates: ShiftTemplateConfig[];
  autoShiftTemplate: ShiftTemplateConfig;
  eligibleStartsEnabled: boolean;
  eligibleStartIntervals: string[];
  applyEligibleStartsToSimpleMode: boolean;
  breakRules: BreakRulesConfig;
  proficiencyTiers: ProficiencyTierConfig[];
  maxOccupancyCapPct: number | null;
  whatIfShocks: {
    volumePct: number;
    ahtPct: number;
    shrinkagePts: number;
  };
  replications: number;
  seed: number;
}

export interface AppConfig {
  appVersion: string;
  appName: string;
  slotMinutes: number;
  input: {
    dateFormat: 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'DD-MM-YYYY' | 'YYYY/MM/DD';
    dateFormatOptions: string[];
    allowExcelSerialDate: boolean;
    ahtUnit: 'seconds' | 'minutes';
    duplicatePolicy: 'sum' | 'keep_last' | 'error';
    delimiters: string[];
    previewRowLimit: number;
    columnAliases: {
      date: string[];
      interval: string[];
      vol: string[];
      aht: string[];
      segment: string[];
    };
  };
  calendar: {
    openDaysMode: 'calendar_span' | 'dates_with_volume';
    minCoverageEnabled: boolean;
    minCoverageSeats: number;
    weekdays: WeekdayWindowConfig[];
  };
  targets: {
    sla: { enabled: boolean; pct: number; thresholdSec: number };
    asa: { enabled: boolean; maxSec: number; includeAbandonedWaits: boolean };
    ans: { enabled: boolean; minPct: number };
    patience: { mode: 'hard' | 'exponential' | 'none'; meanOrCutoffSec: number };
  };
  levels: {
    dailyFloor: {
      enabled: boolean;
      slaPct: number;
      ansMinPct: number;
    };
    intervalFloor: {
      enabled: boolean;
      slaPct: number;
      ansMinPct: number;
      minVolumeToQualify: number;
      minPassSharePct: number;
    };
  };
  randomness: {
    arrivalPattern: 'random' | 'poisson' | 'evenly_spaced';
    seed: number;
    newSeedEachRun: boolean;
    ahtDist: 'exponential' | 'lognormal' | 'gamma' | 'fixed';
    ahtCV: number;
    volumeRounding: 'stochastic' | 'round' | 'floor';
  };
  seats: {
    productiveHoursPerDay: number;
    maxSeatsCap: number;
    shrinkagePctPlaceholder: number;
    offDaysPlaceholder: number;
  };
  sim: {
    rSearch: number;
    rFinal: number;
    confidenceLevel: number;
    decisionBasis: 'mean' | 'conservative' | 'share';
    passShareThresholdPct: number;
    searchSeedBase: number;
    finalSeedBase: number;
    tablePageSize: number;
    shiftGranularitySlots: number;
    allowCrossMidnight: boolean;
    demandCurveMode: 'workload' | 'erlang';
    idleSeatPickRule: 'longest_idle' | 'lowest_index';
    slaDenominator: 'offered' | 'answered_plus_abandoned_after_T';
    shortAbandonSeconds: number;
    deprioritisePastDeadTime: boolean;
    warmupHandling: 'none';
    ascentFirstOffset: number;
    ascentIncrement: number;
    verifyLowerSteps: number;
    callTraceMaxRows: number;
    progressIntervalMs: number;
    workerChunkSize: number;
  };
  validation: {
    callsPer30: number;
    ahtSec: number;
    seats: number;
    slaThresholdSec: number;
    patienceMode: 'none' | 'hard' | 'exponential';
    patienceSec: number;
    horizonHours: number;
    warmupHours: number;
    replications: number;
    tolerancePctPt: number;
    asaTolerancePct: number;
    abandonTolerancePctPt: number;
    seed: number;
  };
  template: {
    startDate: string;
    startSlotMin: number;
    rowCount: number;
    volumes: number[];
    ahtSec: number;
    segment: string;
  };
  demoDatasets: DemoDatasetSpec[];
  uatBenchmark: UatBenchmarkConfig;
  theme: {
    sidebarBg: string;
    accentRed: string;
    mainBg: string;
    cardBg: string;
    amberWarn: string;
    blackChip: string;
  };
  agentSim: AgentSimConfig;
  kpiDefinitions: Array<{
    name: string;
    formula: string;
    bucketing: string;
  }>;
}

export const DEFAULT_CONFIG: AppConfig = {
  appVersion: '1.0.0',
  appName: 'QUEUE SIM',
  slotMinutes: 30,
  input: {
    dateFormat: 'DD/MM/YYYY',
    dateFormatOptions: ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY', 'YYYY/MM/DD'],
    allowExcelSerialDate: false,
    ahtUnit: 'seconds',
    duplicatePolicy: 'sum',
    delimiters: [',', ';', '\t', '|'],
    previewRowLimit: 12,
    columnAliases: {
      date: ['date', 'day', 'call_date', 'interval_date', 'dt', 'period_date'],
      interval: ['interval', 'int', 'time', 'slot', 'half_hour', 'period', 'start_time', 'interval_start'],
      vol: ['vol', 'volume', 'calls', 'offered', 'count', 'calls_offered', 'n_calls'],
      aht: ['aht', 'handle_time', 'avg_handle_time', 'aht_sec', 'aht_s', 'duration'],
      segment: ['segment', 'seg', 'queue', 'skill', 'lob', 'channel', 'workstream'],
    },
  },
  calendar: {
    openDaysMode: 'calendar_span',
    minCoverageEnabled: false,
    minCoverageSeats: 1,
    weekdays: [
      { weekday: 1, label: 'Monday', open: true, openTime: '00:00', closeTime: '24:00' },
      { weekday: 2, label: 'Tuesday', open: true, openTime: '00:00', closeTime: '24:00' },
      { weekday: 3, label: 'Wednesday', open: true, openTime: '00:00', closeTime: '24:00' },
      { weekday: 4, label: 'Thursday', open: true, openTime: '00:00', closeTime: '24:00' },
      { weekday: 5, label: 'Friday', open: true, openTime: '00:00', closeTime: '24:00' },
      { weekday: 6, label: 'Saturday', open: true, openTime: '00:00', closeTime: '24:00' },
      { weekday: 0, label: 'Sunday', open: true, openTime: '00:00', closeTime: '24:00' },
    ],
  },
  targets: {
    sla: { enabled: true, pct: 80, thresholdSec: 20 },
    asa: { enabled: false, maxSec: 15, includeAbandonedWaits: false },
    ans: { enabled: true, minPct: 90 },
    patience: { mode: 'exponential', meanOrCutoffSec: 120 },
  },
  levels: {
    dailyFloor: { enabled: false, slaPct: 75, ansMinPct: 85 },
    intervalFloor: {
      enabled: false,
      slaPct: 70,
      ansMinPct: 80,
      minVolumeToQualify: 5,
      minPassSharePct: 95,
    },
  },
  randomness: {
    arrivalPattern: 'poisson',
    seed: 12345,
    newSeedEachRun: false,
    ahtDist: 'exponential',
    ahtCV: 1.0,
    volumeRounding: 'stochastic',
  },
  seats: {
    productiveHoursPerDay: 8,
    maxSeatsCap: 500,
    shrinkagePctPlaceholder: 0,
    offDaysPlaceholder: 0,
  },
  sim: {
    rSearch: 30,
    rFinal: 100,
    confidenceLevel: 0.95,
    decisionBasis: 'mean',
    passShareThresholdPct: 80,
    searchSeedBase: 100000,
    finalSeedBase: 900000,
    tablePageSize: 25,
    shiftGranularitySlots: 1,
    allowCrossMidnight: false,
    demandCurveMode: 'workload',
    idleSeatPickRule: 'longest_idle',
    slaDenominator: 'offered',
    shortAbandonSeconds: 0,
    deprioritisePastDeadTime: false,
    warmupHandling: 'none',
    ascentFirstOffset: 1,
    ascentIncrement: 2,
    verifyLowerSteps: 2,
    callTraceMaxRows: 2000,
    progressIntervalMs: 150,
    workerChunkSize: 5,
  },
  validation: {
    callsPer30: 100,
    ahtSec: 180,
    seats: 12,
    slaThresholdSec: 20,
    patienceMode: 'none',
    patienceSec: 60,
    horizonHours: 24,
    warmupHours: 4,
    replications: 400,
    tolerancePctPt: 1.0,
    asaTolerancePct: 3.0,
    abandonTolerancePctPt: 0.5,
    seed: 424242,
  },
  template: {
    startDate: '14/12/2026',
    startSlotMin: 480,
    rowCount: 10,
    volumes: [20, 28, 36, 44, 52, 60, 64, 60, 56, 52],
    ahtSec: 240,
    segment: 'Support',
  },
  demoDatasets: [
    {
      id: 'uat_3day',
      title: 'UAT Reference Dataset (3 Open + 2 Closed Days)',
      subtitle: '7,284 file calls · 3,084 in-window · AHT 240s · Mon-Fri 08:00-20:00 · N0 = 9, Optimal = 11',
      badge: 'UAT BENCHMARK',
      startDate: '12/12/2026',
      days: 5,
      includeClosedWeekendRows: true,
      includeOutsideWindowRows: true,
      closedWeekdayVol: 60,
      outsideWindowVol: 15,
      ahtSec: 240,
      daySlotStartMin: 480,
      daySlotEndMin: 1200,
      patternVolumes: [20, 28, 36, 44, 52, 60, 64, 60, 56, 52, 56, 60, 64, 60, 52, 44, 40, 36, 32, 28, 24, 22, 20, 18],
      segments: [],
      recommendedCalendar: {
        openWeekdays: [1, 2, 3, 4, 5],
        openTime: '08:00',
        closeTime: '20:00',
      },
      recommendedTargets: {
        slaEnabled: true,
        slaPct: 78,
        slaThresholdSec: 20,
        asaEnabled: true,
        asaMaxSec: 10,
        ansEnabled: true,
        ansMinPct: 85,
        patienceMode: 'exponential',
        patienceSec: 120,
      },
    },
    {
      id: 'standard_week',
      title: 'Standard 5-Day Contact Center Week',
      subtitle: 'Mon-Fri 08:00-20:00 · Bimodal arrival curve · AHT 210s · Dual segments (Retail, VIP)',
      badge: 'MULTI-DAY DEMO',
      startDate: '07/12/2026',
      days: 5,
      includeClosedWeekendRows: false,
      includeOutsideWindowRows: false,
      closedWeekdayVol: 0,
      outsideWindowVol: 0,
      ahtSec: 210,
      daySlotStartMin: 480,
      daySlotEndMin: 1200,
      patternVolumes: [18, 26, 38, 50, 62, 74, 80, 76, 66, 58, 62, 70, 78, 72, 60, 52, 44, 38, 32, 26, 22, 18, 16, 12],
      segments: ['Retail', 'VIP'],
      recommendedCalendar: {
        openWeekdays: [1, 2, 3, 4, 5],
        openTime: '08:00',
        closeTime: '20:00',
      },
      recommendedTargets: {
        slaEnabled: true,
        slaPct: 80,
        slaThresholdSec: 20,
        asaEnabled: false,
        asaMaxSec: 15,
        ansEnabled: true,
        ansMinPct: 90,
        patienceMode: 'exponential',
        patienceSec: 120,
      },
    },
    {
      id: 'month_15k',
      title: '31-Day Workload Benchmark (15,000 Calls)',
      subtitle: '31 open days · 15,000 calls · AHT 450s · 1,875 workload hrs · N0 = 8 seats',
      badge: '31-DAY SCALE',
      startDate: '01/12/2026',
      days: 31,
      includeClosedWeekendRows: false,
      includeOutsideWindowRows: false,
      closedWeekdayVol: 0,
      outsideWindowVol: 0,
      ahtSec: 450,
      daySlotStartMin: 480,
      daySlotEndMin: 1200,
      patternVolumes: [12, 16, 20, 22, 24, 26, 28, 26, 24, 22, 24, 26, 28, 26, 24, 22, 20, 18, 16, 14, 12, 12, 11, 10.87096774],
      segments: [],
      recommendedCalendar: {
        openWeekdays: [0, 1, 2, 3, 4, 5, 6],
        openTime: '08:00',
        closeTime: '20:00',
      },
      recommendedTargets: {
        slaEnabled: true,
        slaPct: 80,
        slaThresholdSec: 20,
        asaEnabled: false,
        asaMaxSec: 15,
        ansEnabled: false,
        ansMinPct: 90,
        patienceMode: 'exponential',
        patienceSec: 150,
      },
    },
  ],
  uatBenchmark: {
    g1ErlangCVectors: [
      { callsPer30: 100, aht: 180, seats: 12, T: 20, A: 10.0, erlangC: 0.449388, sl: 0.640158, asaAll: 40.4449 },
      { callsPer30: 50, aht: 300, seats: 10, T: 30, A: 8.333333, erlangC: 0.487611, sl: 0.587247, asaAll: 87.7699 },
      { callsPer30: 240, aht: 240, seats: 36, T: 20, A: 32.0, erlangC: 0.388869, sl: 0.721363, asaAll: 23.3321 },
    ],
    g1ErlangAVectors: [
      { callsPer30: 100, aht: 180, seats: 11, patience: 60, abandon: 0.11178, ansPct: 0.88822 },
      { callsPer30: 100, aht: 180, seats: 10, patience: 60, abandon: 0.157527, ansPct: 0.842473 },
      { callsPer30: 50, aht: 300, seats: 9, patience: 45, abandon: 0.154456, ansPct: 0.845544 },
    ],
    g1FracAgentsVectors: [
      { callsPer30: 100, aht: 180, targetSL: 0.8, T: 20, agents: 14, fracAgents: 13.05 },
      { callsPer30: 100, aht: 180, targetSL: 0.9, T: 20, agents: 15, fracAgents: 14.22 },
      { callsPer30: 240, aht: 240, targetSL: 0.8, T: 20, agents: 37, fracAgents: 36.95 },
      { callsPer30: 50, aht: 300, targetSL: 0.85, T: 30, agents: 12, fracAgents: 11.74 },
    ],
    g1ExactTol: 1e-5,
    g1AsaTol: 0.001,
    g1FracTol: 0.01,
    g2HorizonHours: 24,
    g2WarmupHours: 4,
    g2Replications: 400,
    g2Seed: 777001,
    g2Checks: [
      {
        id: 'G2-SL',
        label: '100/30m, AHT 180s, 12 seats, T 20s, no aband — SL%',
        callsPer30: 100,
        aht: 180,
        seats: 12,
        T: 20,
        patienceMode: 'none',
        patienceSec: 60,
        metric: 'sl',
        expected: 64.02,
        tolerance: 1.0,
        toleranceType: 'abs_pt',
      },
      {
        id: 'G2-PW',
        label: '100/30m, AHT 180s, 12 seats, T 20s, no aband — Pw%',
        callsPer30: 100,
        aht: 180,
        seats: 12,
        T: 20,
        patienceMode: 'none',
        patienceSec: 60,
        metric: 'pw',
        expected: 44.94,
        tolerance: 1.0,
        toleranceType: 'abs_pt',
      },
      {
        id: 'G2-ASA',
        label: '100/30m, AHT 180s, 12 seats, T 20s, no aband — ASA (s)',
        callsPer30: 100,
        aht: 180,
        seats: 12,
        T: 20,
        patienceMode: 'none',
        patienceSec: 60,
        metric: 'asa',
        expected: 40.44,
        tolerance: 3.0,
        toleranceType: 'rel_pct',
      },
      {
        id: 'G2-AB',
        label: '100/30m, AHT 180s, 11 seats, exp patience 60s — Abandon%',
        callsPer30: 100,
        aht: 180,
        seats: 11,
        T: 20,
        patienceMode: 'exponential',
        patienceSec: 60,
        metric: 'abandon',
        expected: 11.18,
        tolerance: 0.5,
        toleranceType: 'abs_pt',
      },
    ],
    g3Scenario: {
      callsPer30: 100,
      aht: 180,
      seats: 12,
      T: 20,
      horizonHours: 24,
      warmupHours: 4,
      replications: 400,
      seed: 777002,
      expectedSL: 69.1,
      slTolerancePt: 1.0,
      expectedPw: 40.8,
      pwTolerancePt: 1.5,
      expectedAsa: 27.0,
      asaToleranceSec: 2.0,
      minGapFromErlangPt: 1.0,
    },
    g4ArrivalPattern: 'random',
  g4Expected: {
      fileVolume: 7284,
      excludedVolume: 4200,
      usedVolume: 3084,
      workloadHours: 205.6,
      openDays: 3,
      n0: 9,
      dHours: 8,
      seatStartTimes11: ['09:00', '09:30', '08:30', '10:00', '08:00', '10:30', '08:00', '12:00', '08:00', '12:00', '08:00'],
      coverage11: [4, 5, 6, 7, 8, 9, 9, 9, 11, 11, 11, 11, 11, 11, 11, 11, 7, 6, 5, 4, 3, 2, 2, 2],
      searchPath: [
        { seats: 9, pass: false },
        { seats: 10, pass: false },
        { seats: 12, pass: true },
        { seats: 11, pass: true },
        { seats: 10, pass: false },
      ],
      acceptedSeats: 11,
      requiredProductiveHours: 264,
    },
    g5Replications: 400,
    g5Seed: 888001,
    g5Rows: [
      { seats: 9, sla: 66.19, asa: 13.99, ansPct: 82.56, abandonPct: 17.44, occupancy: 78.59, utilization: 99.54, pass: false },
      { seats: 10, sla: 73.5, asa: 10.73, ansPct: 87.28, abandonPct: 12.72, occupancy: 74.85, utilization: 99.5, pass: false },
      { seats: 11, sla: 80.18, asa: 7.63, ansPct: 90.44, abandonPct: 9.56, occupancy: 70.55, utilization: 99.46, pass: true },
      { seats: 12, sla: 85.0, asa: 5.65, ansPct: 93.24, abandonPct: 6.76, occupancy: 66.75, utilization: 99.39, pass: true },
    ],
    g5Tolerances: {
      slaPt: 0.6,
      ansPt: 0.4,
      abandonPt: 0.4,
      asaSec: 0.3,
      occupancyPt: 0.5,
      utilizationPt: 0.1,
      abandonedAtClose11ExpectedPct: 0.09,
      abandonedAtClose11TolPt: 0.05,
      unavailable11ExpectedPct: 0.54,
      unavailable11TolPt: 0.1,
    },
    g6AltSeed: 888999,
    agentBenchmark: {
      flatShrinkageSeats: 11,
      flatShrinkageComponents: {
        annualLeavePct: 6,
        sickPct: 3,
        trainingPct: 2,
        coachingPct: 2,
        meetingsPct: 1,
        attritionPct: 1,
      },
      paritySeats: 11,
      parityReplications: 400,
      paritySeed: 888001,
    },
    g8Benchmark15k: {
      datasetId: 'month_15k',
      replications: 400,
      seed: 888001,
      expectedWorkloadHours: 1875,
      expectedN0: 8,
      expectedMinSeats: 11,
      slTolerancePt: 0.6,
      ansTolerancePt: 0.8,
      rows: [
        { seats: 9, expectedSl: 71.09, expectedAns: 84.33 },
        { seats: 10, expectedSl: 76.93, expectedAns: 88.02 },
        { seats: 11, expectedSl: 82.68, expectedAns: 91.31 },
        { seats: 12, expectedSl: 86.25, expectedAns: 93.36 },
      ],
    },
  },
  agentSim: {
    mode: 'simple',
    staffingInputType: 'template_search',
    shrinkageMode: 'flat_pct',
    shrinkage: {
      annualLeavePct: 6,
      sickPct: 3,
      trainingPct: 2,
      coachingPct: 2,
      meetingsPct: 0,
      attritionPct: 1,
    },
    weeklyPattern: {
      daysOffPerAgent: 2,
      weekendWeekdays: [5, 6], // UAE default Fri-Sat (configurable)
      staggerOffDays: true,
    },
    shiftTemplates: [
      {
        id: 'shift_morning',
        name: 'Morning 08:00 (9h gross / 1h lunch + 2x15m)',
        startTime: '08:00',
        lengthHours: 9,
        paidBreaksCount: 2,
        paidBreakMin: 15,
        lunchMin: 60,
        lunchWindowStartOffsetMin: 180,
        lunchWindowEndOffsetMin: 360,
        acwSecPerCall: 10,
        scheduledAuxMin: 0,
        auxType: 'meeting',
      },
      {
        id: 'shift_mid',
        name: 'Mid 10:00 (9h gross / 1h lunch + 2x15m)',
        startTime: '10:00',
        lengthHours: 9,
        paidBreaksCount: 2,
        paidBreakMin: 15,
        lunchMin: 60,
        lunchWindowStartOffsetMin: 180,
        lunchWindowEndOffsetMin: 360,
        acwSecPerCall: 10,
        scheduledAuxMin: 0,
        auxType: 'meeting',
      },
      {
        id: 'shift_late',
        name: 'Late 11:00 (9h gross / 1h lunch + 2x15m)',
        startTime: '11:00',
        lengthHours: 9,
        paidBreaksCount: 2,
        paidBreakMin: 15,
        lunchMin: 60,
        lunchWindowStartOffsetMin: 180,
        lunchWindowEndOffsetMin: 360,
        acwSecPerCall: 10,
        scheduledAuxMin: 0,
        auxType: 'meeting',
      },
    ],
    autoShiftTemplate: {
      id: 'auto_shift',
      name: 'Auto-Shift (9h gross / 1h lunch + 2x15m)',
      startTime: '08:00',
      lengthHours: 9,
      paidBreaksCount: 2,
      paidBreakMin: 15,
      lunchMin: 60,
      lunchWindowStartOffsetMin: 180,
      lunchWindowEndOffsetMin: 360,
      acwSecPerCall: 10,
      scheduledAuxMin: 0,
      auxType: 'meeting',
    },
    eligibleStartsEnabled: false,
    eligibleStartIntervals: ['00:00', '02:00', '04:00', '06:00', '08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00', '22:00'],
    applyEligibleStartsToSimpleMode: false,
    breakRules: {
      peakProtectionEnabled: true,
      peakProtectionStartTime: '11:00',
      peakProtectionEndTime: '13:30',
      minGapBetweenBreaksMin: 60,
      staggerOffsetMin: 30,
    },
    proficiencyTiers: [
      { id: 'tenured', label: 'Tenured (1.0x)', sharePct: 80, ahtMultiplier: 1.0 },
      { id: 'new_joiner', label: 'New Joiner (1.2x)', sharePct: 20, ahtMultiplier: 1.2 },
    ],
    maxOccupancyCapPct: null,
    whatIfShocks: {
      volumePct: 10,
      ahtPct: 5,
      shrinkagePts: 3,
    },
    replications: 50,
    seed: 12345,
  },
  theme: {
    sidebarBg: '#0a0a0a',
    accentRed: '#e11d2e',
    mainBg: '#f3f4f6',
    cardBg: '#ffffff',
    amberWarn: '#d97706',
    blackChip: '#0a0a0a',
  },
  kpiDefinitions: [
    { name: 'Offered', formula: 'Calls arriving inside open business window', bucketing: 'Arrival date & 30-min slot' },
    { name: 'Answered', formula: 'Calls assigned to an eligible seat', bucketing: 'Arrival date & 30-min slot' },
    { name: 'Abandoned', formula: 'Abandoned (patience) + Abandoned at close', bucketing: 'Arrival date & 30-min slot' },
    { name: 'SLA %', formula: 'answered(wait <= T) / SLA denominator * 100', bucketing: 'Arrival date & 30-min slot' },
    { name: 'ASA (s)', formula: 'sum(wait of answered) / answered (optionally incl. abandoned)', bucketing: 'Arrival date & 30-min slot' },
    { name: 'Ans %', formula: 'answered / offered * 100', bucketing: 'Arrival date & 30-min slot' },
    { name: 'Abandon rate %', formula: 'abandoned / offered * 100 (Ans% + Abandon% = 100%)', bucketing: 'Arrival date & 30-min slot' },
    { name: 'Short-abandon %', formula: 'abandoned(wait < shortAbandonSeconds) / offered * 100', bucketing: 'Arrival date & 30-min slot' },
    { name: 'Staffed (S)', formula: 'sum of scheduled shift block seconds', bucketing: 'Clock date & 30-min slot' },
    { name: 'Handled (H)', formula: 'seconds handling calls (split across slot boundaries)', bucketing: 'Clock date & 30-min slot' },
    { name: 'Available (V)', formula: 'idle on-shift seconds able to take calls', bucketing: 'Clock date & 30-min slot' },
    { name: 'Unavailable (U)', formula: 'tail-idle seconds blocked by strict-fit rule (H+V+U = S)', bucketing: 'Clock date & 30-min slot' },
    { name: 'Occupancy %', formula: 'H / (H + V) * 100', bucketing: 'Clock date & 30-min slot' },
    { name: 'Utilization %', formula: '(H + V) / S * 100 = 100% - U / S', bucketing: 'Clock date & 30-min slot' },
    { name: 'Workload ratio %', formula: 'planned workload seconds / S * 100', bucketing: 'Clock date & 30-min slot' },
  ],
};

export function cloneConfig(cfg: AppConfig = DEFAULT_CONFIG): AppConfig {
  return JSON.parse(JSON.stringify(cfg));
}

export function mergeConfig(partial: Partial<AppConfig>): AppConfig {
  const base = cloneConfig(DEFAULT_CONFIG);
  const deepMerge = (target: any, src: any): any => {
    if (!src || typeof src !== 'object' || Array.isArray(src)) return src !== undefined ? src : target;
    const out: any = Array.isArray(target) ? [...target] : { ...target };
    for (const key of Object.keys(src)) {
      if (src[key] && typeof src[key] === 'object' && !Array.isArray(src[key]) && target && typeof target[key] === 'object' && !Array.isArray(target[key])) {
        out[key] = deepMerge(target[key], src[key]);
      } else if (src[key] !== undefined) {
        out[key] = src[key];
      }
    }
    return out;
  };
  const merged = deepMerge(base, partial) as AppConfig;
  // Strip deprecated per-floor ASA/SLA-threshold overrides if present in saved state
  if (merged.levels?.dailyFloor) {
    delete (merged.levels.dailyFloor as any).slaThresholdSec;
    delete (merged.levels.dailyFloor as any).asaMaxSec;
  }
  if (merged.levels?.intervalFloor) {
    delete (merged.levels.intervalFloor as any).slaThresholdSec;
    delete (merged.levels.intervalFloor as any).asaMaxSec;
  }
  return merged;
}
