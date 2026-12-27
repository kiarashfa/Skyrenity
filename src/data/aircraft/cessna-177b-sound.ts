import type { Tone, VoiceData } from '../../audio/cues.ts';

/*
 * What shapes the sound of the Cardinal. Four cylinders and two blades: both beat twice in every
 * turn, which gives this kind of aircraft its plain, steady drone. The stall warning is a reed near
 * the top of the windshield on the left, blown by the suction at the wing's leading edge.
 * Pipe lengths and what the cabin answers to are estimates.
 */
export const CARDINAL_VOICE: VoiceData = {
  cylinders: [1, 0.9, 1.07, 0.95],
  risers: [0.62, 0.78, 0.55, 0.71],
  tailpipe: 0.85,
  mufflerHz: 520,
  blades: 2,
  cabin: [
    [118, 2.5, 0.35],
    [238, 4, 0.55],
    [322, 4, 0.7],
    [500, 3.5, 1.5],
    [680, 4, 1],
    [1040, 3, 1],
  ],
  // A clean tone, set by ear after the real one.
  warningHz: [860, 890],
};

/** How loud and how bright each part is, where it differs from the plain setting of 1. */
export const CARDINAL_TONE: Partial<Tone> = {};
