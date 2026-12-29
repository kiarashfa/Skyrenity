import { expect, it } from 'vitest';
import { finalsOf, STRIPS } from '../../src/app/flight-plan.ts';
import { DRAWINGS } from '../../src/data/drawings.ts';
import { LESSONS } from '../../src/data/lessons.ts';
import { type Flight, triesOf } from '../../src/game/logbook.ts';

it('every drawing belongs to a lesson and has a number for each step', () => {
  for (const [id, d] of Object.entries(DRAWINGS)) {
    expect(
      LESSONS.find((l) => l.id === id),
      id,
    ).toBeDefined();
    expect(d.sketch.marks, id).toHaveLength(d.steps.length);
    for (const s of [d.sketch, ...(d.ideas ?? []).map((i) => i.sketch)]) {
      const places = [...(s.marks ?? []), ...s.craft, ...(s.words ?? [])];
      for (const [x, y] of places) {
        expect(x > 10 && x < 550 && y > 10 && y < 330, `${id} ${x} ${y}`).toBe(true);
      }
    }
  }
});

it('approaches keep out of the hills', () => {
  const none = STRIPS.filter((s) => !finalsOf(s.airport, s.name).length);
  expect(none.map((s) => `${s.airport} ${s.name}`).sort()).toEqual(['KSFO 1L', 'KSFO 1R']);
});

it('tries are those of the same approach with the same help, the oldest first', () => {
  const flight = (began: number, change: Partial<Flight>) =>
    ({
      ...{ began, from: 'KHAF', runway: '30', final: 5556, help: 'Assisted' },
      ...{ landings: [{ t: 0 }, { t: began }] },
      ...change,
    }) as unknown as Flight;
  const all = [
    flight(3, {}),
    flight(1, {}),
    flight(2, { help: 'Real' }),
    flight(4, { final: 9260 }),
    flight(5, { final: undefined }),
    flight(6, { landings: [] }),
  ];
  const p = { from: 'KHAF', runway: '30', final: 5556, help: 'Assisted' };
  expect(triesOf(all, p).map((l) => l.t)).toEqual([1, 3]);
});
