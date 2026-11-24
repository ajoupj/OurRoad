import type { ClientPolicyResponse, PriorityPolicy } from './meta.ts';

export const PREFERENCE_DETOUR_CAP = 0.3;
export const TIRED_DETOUR_CAP = 0.15;

export const DEFAULT_CLIENT_POLICY = {
  policy_version: '2026-11-14.1',
  flags: {
    require_verified_base: true,
    env_ranking_enabled: false,
  },
  thresholds: {
    steep_slope_violation_abs_pct: 5.56,
    kerb_violation_cm: 2,
    width_violation_m: 1.2,
  },
  location: {
    uncertain_accuracy_m: 25,
    jump_m: 30,
    jump_window_s: 3,
    recover_good_fixes: 2,
    offroute_distance_m: 25,
    offroute_accuracy_m: 15,
    offroute_fixes: 2,
    map_low_accuracy_m: 50,
  },
  lead_distances: {
    voice: {
      TURN: [80, 30, 10],
      SLIGHT: [50, 15],
      CROSSING: [120, 40, 10],
      ELEVATOR: [50, 15],
      ARRIVE: [50, 15],
    },
    default: {
      TURN: [50, 15],
      SLIGHT: [30],
      CROSSING: [120, 20],
      ELEVATOR: [50],
      ARRIVE: [30],
    },
  },
  walking_speed_mps: 1.0,
  text_scale: {
    multipliers: {
      DEFAULT: 1.0,
      LARGE: 1.2,
      XLARGE: 1.4,
    },
    effective_max: {
      body: 3.0,
      heading: 2.6,
      compact: 2.4,
    },
  },
  report: {
    location_confirm_accuracy_m: 20,
    result_poll_interval_s: 2,
    result_poll_max_s: 20,
    note_max_chars: 300,
  },
  facilities: {
    radius_m: 100,
  },
  transit: {
    poll_after_s: 15,
    approach_remaining_stops: 1,
    approach_predict_min: 2,
  },
  disclaimer_keys: [
    'disclaimer.verified_only',
    'disclaimer.location_error',
    'disclaimer.env_reference',
    'disclaimer.no_realtime_obstacle',
    'disclaimer.no_door_position',
  ],
  min_app_version: '0.1.0',
} as const satisfies ClientPolicyResponse;

export const DEFAULT_PRIORITY_POLICY = {
  weights: {
    defect_confirmed: 35,
    traffic_impact: 25,
    report_frequency: 20,
    usage_demand: 10,
    env_burden: 10,
  },
  weights_status: 'PROPOSED',
  grade_cuts: { very_high: 70, high: 50, caution: 30 },
  report_window_days: 90,
  report_saturation: 10,
  usage_window_days: 30,
  usage_k_min: 5,
  shelter_radius_m: 300,
  shelter_bonus: 0.2,
} as const satisfies PriorityPolicy;
