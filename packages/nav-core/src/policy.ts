import { DEFAULT_CLIENT_POLICY, type ClientPolicyResponse } from '@modu/contracts';

export type LeadTable = ClientPolicyResponse['lead_distances']['voice'];

export interface NavPolicy {
  location: ClientPolicyResponse['location'];
  lead_distances: ClientPolicyResponse['lead_distances'];
  arrive_radius_m: number;
  arrive_accuracy_m: number;
  moving_speed_mps: number;
  no_fix_uncertain_s: number;
  uncertain_repeat_s: number;
  crossing_zone_m: number;
  back_on_route_m: number;
  back_on_route_fixes: number;
  merge_gap_m: number;
  pass_margin_m: number;
}

export const DEFAULT_NAV_POLICY: NavPolicy = {
  location: DEFAULT_CLIENT_POLICY.location,
  lead_distances: DEFAULT_CLIENT_POLICY.lead_distances,
  arrive_radius_m: 15,
  arrive_accuracy_m: 20,
  moving_speed_mps: 0.3,
  no_fix_uncertain_s: 10,
  uncertain_repeat_s: 60,
  crossing_zone_m: 20,
  back_on_route_m: 10,
  back_on_route_fixes: 2,
  merge_gap_m: 25,
  pass_margin_m: 3,
};

export function navPolicyFrom(
  client: Pick<ClientPolicyResponse, 'location' | 'lead_distances'>,
): NavPolicy {
  return {
    ...DEFAULT_NAV_POLICY,
    location: client.location,
    lead_distances: client.lead_distances,
  };
}
