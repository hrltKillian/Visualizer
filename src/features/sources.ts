// Modulation sources: every value is 0..1 with a fixed meaning (one table, used by UI and sanitize).
import { CURVE_IDS } from '../analysis/types.ts';

export const PULSE_IDS = ['kick', 'snare', 'hat', 'beat'] as const;
export const PHASE_IDS = ['beatPhase', 'barPhase'] as const;
/** The Director phase appends 'build' and 'drop' (additive). */
export const FEATURE_IDS = [...CURVE_IDS, ...PULSE_IDS, ...PHASE_IDS] as const;

export type PulseId = (typeof PULSE_IDS)[number];
export type PhaseId = (typeof PHASE_IDS)[number];
export type FeatureId = (typeof FEATURE_IDS)[number];
export type SourceId = FeatureId | 'none';
export type TriggerId = PulseId | 'none';

export const SOURCE_GROUPS = ['Energy', 'Rhythm', 'Timbre'] as const;
export type SourceGroup = (typeof SOURCE_GROUPS)[number];

export interface FeatureSourceInfo {
  label: string;
  group: SourceGroup;
  kind: 'curve' | 'pulse' | 'phase';
  hint: string;
}

export const FEATURE_SOURCES: Readonly<Record<FeatureId, FeatureSourceInfo>> = {
  level: { label: 'Level', group: 'Energy', kind: 'curve', hint: 'Loudness (RMS), fast.' },
  energy: { label: 'Energy (2 s)', group: 'Energy', kind: 'curve', hint: 'Slow energy: mood.' },
  bass: { label: 'Bass', group: 'Energy', kind: 'curve', hint: '30–150 Hz.' },
  mid: { label: 'Mid', group: 'Energy', kind: 'curve', hint: '150 Hz–2 kHz.' },
  high: { label: 'High', group: 'Energy', kind: 'curve', hint: '2–16 kHz.' },
  brightness: {
    label: 'Brightness',
    group: 'Timbre',
    kind: 'curve',
    hint: 'Spectral centroid: dark → bright.',
  },
  flux: { label: 'Flux', group: 'Timbre', kind: 'curve', hint: 'Novelty: how much changes.' },
  kick: { label: 'Kick', group: 'Rhythm', kind: 'pulse', hint: 'Low hits (40–120 Hz).' },
  snare: { label: 'Snare', group: 'Rhythm', kind: 'pulse', hint: 'Mid hits (1–4 kHz).' },
  hat: { label: 'Hat', group: 'Rhythm', kind: 'pulse', hint: 'High hits (7–16 kHz).' },
  beat: { label: 'Beat', group: 'Rhythm', kind: 'pulse', hint: 'Tracked beat × confidence.' },
  beatPhase: { label: 'Beat phase', group: 'Rhythm', kind: 'phase', hint: 'Saw over one beat.' },
  barPhase: { label: 'Bar phase', group: 'Rhythm', kind: 'phase', hint: 'Saw over one bar.' },
};

export function isFeatureId(value: string): value is FeatureId {
  return (FEATURE_IDS as readonly string[]).includes(value);
}

export function isTriggerId(value: string): value is TriggerId {
  return value === 'none' || (PULSE_IDS as readonly string[]).includes(value);
}
