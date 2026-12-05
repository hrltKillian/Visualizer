// The remappable event trigger of event-driven layers (rule 4): one select over the pulse sources,
// resolved to events by FrameContext.events(key).
import { PULSE_IDS, type TriggerId } from '../features/sources.ts';
import { selectOptions } from '../params/schema.ts';
import type { SelectParam } from '../params/types.ts';

const TRIGGER_IDS = [...PULSE_IDS, 'none'] as const satisfies readonly TriggerId[];

/** A trigger select whose option values are typed (so ValuesOf narrows presets to TriggerId). */
export interface TriggerParam extends SelectParam {
  options: readonly { value: TriggerId; label: string }[];
  default: TriggerId;
}

/** `safety: 'lum'` reads the flash-kept events: for triggers that light up a large area. */
export function triggerParam(defaultTrigger: TriggerId, safety?: 'lum'): TriggerParam {
  return {
    kind: 'select',
    label: 'Trigger',
    hint: 'The hits that fire this layer.',
    options: selectOptions(TRIGGER_IDS, {
      kick: 'Kick',
      snare: 'Snare',
      hat: 'Hat',
      beat: 'Beat',
      none: 'None',
    }),
    default: defaultTrigger,
    trigger: true,
    ...(safety ? { safety } : {}),
  };
}
