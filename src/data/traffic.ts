import type { FieldFacts } from '../traffic/schedule.ts';
import type { FieldFile } from '../traffic/ways.ts';

/**
 * What moves at each airport: how much, on which runways, and where to. Estimates that make a lively
 * picture, not taken from a timetable.
 */
export const TRAFFIC: Readonly<Record<string, FieldFacts>> = {
  KSFO: {
    flows: [
      { land: ['28L', '28R'], leave: ['1L', '1R'], heavy: { leave: ['28R', '28L'] } },
      { land: ['19L', '19R'], leave: ['10L', '10R'] },
      { land: ['10L', '10R'], leave: ['10L', '10R'] },
      { land: ['1R'], leave: ['1L', '1R'] },
    ],
    large: 62,
    small: 2,
    courses: [345, 20, 60, 85, 105, 130],
  },
  KOAK: {
    flows: [
      { land: ['30'], leave: ['30'], small: { land: ['28L', '28R'], leave: ['28L', '28R'] } },
      { land: ['12'], leave: ['12'], small: { land: ['10L', '10R'], leave: ['10L', '10R'] } },
    ],
    large: 26,
    small: 14,
    right: ['28R', '10R'],
    courses: [340, 15, 80, 110, 135],
  },
  KSJC: {
    flows: [
      { land: ['30L', '30R'], leave: ['30L', '30R'] },
      { land: ['12L', '12R'], leave: ['12L', '12R'] },
    ],
    large: 26,
    small: 5,
    courses: [330, 350, 100, 125, 140],
  },
  KSQL: { large: 0, small: 24, right: ['30'] },
  KPAO: { large: 0, small: 26, right: ['31'] },
  KHAF: { large: 0, small: 10, right: ['30'] },
  KHWD: { large: 0, small: 22, right: ['28R', '10R'] },
  KLVK: { large: 0, small: 24, right: ['25R', '7R'] },
  KCCR: { large: 0, small: 18, right: ['19R', '1R'] },
  KNUQ: { large: 0, small: 4 },
  KDVO: { large: 0, small: 10 },
  KAPC: { large: 0, small: 14, right: ['19R', '1R'] },
};

/** The networks of the airports, fetched when a flight begins. */
export const loadWays = async (): Promise<FieldFile[]> =>
  (await import('./ways/bay.json')).default as unknown as FieldFile[];
