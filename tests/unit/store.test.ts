import { describe, expect, it } from 'vitest';
import { STARTS } from '../../src/app/start-places.ts';
import { KNOWLEDGE, PLACES } from '../../src/data/places.ts';
import { allowance, leaving, type StoredPack } from '../../src/platform/data-store.ts';
import { packOf, PACKS } from '../../src/platform/packs.ts';

const pack = (name: string, megabytes: number, used: number): StoredPack => ({
  name,
  bytes: megabytes * 1e6,
  files: 1,
  used,
  index: '',
});

describe('store of world data', () => {
  it('takes a quarter of the space at most, and never more than a gigabyte', () => {
    expect(allowance(2e9)).toBe(0.5e9);
    expect(allowance(400e9)).toBe(1e9);
    expect(allowance(undefined)).toBe(1e9);
  });

  it('lets the longest unused region go first, and only as many as needed', () => {
    const all = [
      pack('alps', 300, 3),
      pack('coast', 300, 1),
      pack('lakes', 300, 2),
      pack('assets-core', 30, 0),
    ];
    // With 30 for shared files, 970 are left for regions, and 900 are taken.
    expect(leaving(all, 'bay', 300e6, 1e9)).toEqual(['coast']);
    expect(leaving(all, 'bay', 600e6, 1e9)).toEqual(['coast', 'lakes']);
    expect(leaving(all, 'bay', 50e6, 1e9)).toEqual([]);
  });

  it('never throws out shared files or the region that is flown', () => {
    const all = [pack('bay', 700, 1), pack('assets-core', 30, 0), pack('alps', 200, 5)];
    expect(leaving(all, 'bay', 750e6, 0.4e9)).toEqual(['alps']);
  });

  it('knows each published pack by its address', () => {
    // Without a page there is no address to complete, so whole ones are asked for.
    Object.assign(globalThis, {
      self: { location: { href: 'https://example.org/Skyrenity/fly/' } },
    });
    for (const [name, p] of Object.entries(PACKS)) {
      expect(p.address).toMatch(/^\/Skyrenity-(region|assets)-[a-z-]+\/([a-z-]+\/)?$/);
      expect(packOf(`https://example.org${p.address}a/b.0123456789.tile`)).toBe(name);
      expect(p.bytes).toBeLessThan(900e6);
      expect(p.first).toBeLessThanOrEqual(p.bytes);
    }
    expect(packOf('https://example.org/Skyrenity/fly/')).toBeNull();
  });
});

describe('start places', () => {
  it('have a start for each choice on the page', () => {
    expect(PLACES.map((p) => p.id).sort()).toEqual(Object.keys(STARTS).sort());
    for (const p of PLACES) {
      const onGround = STARTS[p.id].flying === null;
      expect(/In the air|ahead/.test(p.facts.join(' '))).toBe(!onGround);
    }
  });

  it('come with short pieces of knowledge, each only once', () => {
    expect(new Set(KNOWLEDGE).size).toBe(KNOWLEDGE.length);
    for (const k of KNOWLEDGE) expect(k.length).toBeLessThan(160);
  });
});
