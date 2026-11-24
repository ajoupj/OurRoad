import type { ManeuverType } from '@modu/contracts';
import type { LeadTable, NavPolicy } from './policy.ts';
import type { NavRoute, RouteManeuver } from './progress.ts';

export type LeadCategory = keyof LeadTable;
export type GuidanceEvt = 'EVT-TURN-LEFT' | 'EVT-TURN-RIGHT' | 'EVT-CROSSING';

export function leadCategory(type: ManeuverType): LeadCategory | null {
  switch (type) {
    case 'LEFT':
    case 'RIGHT':
    case 'SHARP_LEFT':
    case 'SHARP_RIGHT':
      return 'TURN';
    case 'SLIGHT_LEFT':
    case 'SLIGHT_RIGHT':
      return 'SLIGHT';
    case 'CROSSING':
      return 'CROSSING';
    case 'ELEVATOR':
      return 'ELEVATOR';
    case 'ARRIVE':
      return 'ARRIVE';
    default:
      return null;
  }
}

export function guidanceEvt(type: ManeuverType): GuidanceEvt | null {
  if (type === 'LEFT' || type === 'SLIGHT_LEFT' || type === 'SHARP_LEFT') return 'EVT-TURN-LEFT';
  if (type === 'RIGHT' || type === 'SLIGHT_RIGHT' || type === 'SHARP_RIGHT')
    return 'EVT-TURN-RIGHT';
  if (type === 'CROSSING') return 'EVT-CROSSING';
  return null;
}

export function leadDistances(
  m: RouteManeuver,
  voice: boolean,
  policy: NavPolicy | null,
): number[] {
  const cat = leadCategory(m.type);
  if (!cat) return [];
  const raw = policy ? policy.lead_distances[voice ? 'voice' : 'default'][cat] : m.leadM;
  return [...new Set(raw)].filter((v) => v > 0).sort((a, b) => b - a);
}

export interface ManeuverAnnouncement {
  seq: number;
  maneuver: ManeuverType;
  instructionKey: string;
  evt: GuidanceEvt | null;
  leadM: number;
  distanceM: number;
  final: boolean;
  followedBy?: { seq: number; maneuver: ManeuverType; instructionKey: string; gapM: number };
}

export function createScheduler(route: NavRoute, voice: boolean, policy: NavPolicy) {
  const leads = new Map(route.maneuvers.map((m) => [m.seq, leadDistances(m, voice, policy)]));
  const done = new Set<string>();
  let next = route.maneuvers.findIndex((m) => (leads.get(m.seq) ?? []).length > 0);
  if (next < 0) next = route.maneuvers.length;
  const key = (seq: number, lead: number) => `${seq}:${lead}`;

  function advance(along: number) {
    while (next < route.maneuvers.length) {
      const m = route.maneuvers[next]!;
      const passed = m.type !== 'ARRIVE' && along >= m.along + policy.pass_margin_m;
      if (passed || (leads.get(m.seq) ?? []).length === 0) next += 1;
      else break;
    }
  }

  function update(along: number): ManeuverAnnouncement[] {
    advance(along);
    const m = route.maneuvers[next];
    if (!m) return [];
    const list = leads.get(m.seq) ?? [];
    const remaining = m.along - along;
    const crossed = list.filter((lead) => remaining <= lead && !done.has(key(m.seq, lead)));
    if (crossed.length === 0) return [];
    for (const lead of crossed) done.add(key(m.seq, lead));
    for (const lead of list) if (lead > Math.min(...crossed)) done.add(key(m.seq, lead));
    const lead = Math.min(...crossed);
    const final = lead === list[list.length - 1];
    const distanceM =
      m.type === 'CROSSING' && remaining <= 0
        ? 0
        : Math.min(lead, Math.max(5, Math.round(remaining / 5) * 5));
    const out: ManeuverAnnouncement = {
      seq: m.seq,
      maneuver: m.type,
      instructionKey: m.instructionKey,
      evt: guidanceEvt(m.type),
      leadM: lead,
      distanceM,
      final,
    };
    const after = route.maneuvers[next + 1];
    const afterLeads = after ? (leads.get(after.seq) ?? []) : [];
    if (after && afterLeads.length && after.type !== 'ARRIVE') {
      const gap = after.along - m.along;
      if (gap <= policy.merge_gap_m) {
        out.followedBy = {
          seq: after.seq,
          maneuver: after.type,
          instructionKey: after.instructionKey,
          gapM: Math.round(gap),
        };
        for (const l of afterLeads.slice(0, -1)) done.add(key(after.seq, l));
      }
    }
    return [out];
  }

  function resync(along: number): {
    next: RouteManeuver | null;
    remaining: number | null;
    announcements: ManeuverAnnouncement[];
  } {
    advance(along);
    const m = route.maneuvers[next];
    if (!m) return { next: null, remaining: null, announcements: [] };
    const remaining = m.along - along;
    const stages = leads.get(m.seq) ?? [];
    const finalLead = stages.at(-1);
    const announcements =
      m.type === 'CROSSING' && finalLead !== undefined && remaining <= finalLead
        ? update(along)
        : [];
    for (const lead of stages) if (lead >= remaining) done.add(key(m.seq, lead));
    return { next: m, remaining, announcements };
  }

  return { update, resync };
}

export type Scheduler = ReturnType<typeof createScheduler>;
