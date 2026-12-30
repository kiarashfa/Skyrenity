/**
 * What is said on the radio. A line is made of pieces: whole phrases, and between them values such as
 * numbers and callsigns. The same pieces make the caption and the voice, so both always say the same.
 */
export interface Piece {
  /** What is spoken in one go, in words. It is also the name of the recording. */
  say: string;
  /** What comes after it: nothing, a comma, or the end of a sentence. */
  end: '' | ',' | '.';
}

export interface Line {
  /** As it is written. */
  text: string;
  pieces: Piece[];
}

/** A value inside a phrase: how it is written, and what is spoken for it, group by group. */
export interface Value {
  text: string;
  say: readonly string[];
  /** Words of the phrase before and after it that belong into the same breath. */
  lead?: readonly string[];
  trail?: readonly string[];
  /** Spoken together with the phrase around it. */
  within?: true;
}

const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
const LETTERS: Record<string, string> = {
  ...{ A: 'alfa', B: 'bravo', C: 'charlie', D: 'delta', E: 'echo', F: 'foxtrot', G: 'golf' },
  ...{ H: 'hotel', I: 'india', J: 'juliett', K: 'kilo', L: 'lima', M: 'mike', N: 'november' },
  ...{ O: 'oscar', P: 'papa', Q: 'quebec', R: 'romeo', S: 'sierra', T: 'tango', U: 'uniform' },
  ...{ V: 'victor', W: 'whiskey', X: 'x-ray', Y: 'yankee', Z: 'zulu' },
};
const TEENS = [
  ...['ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen'],
  ...['eighteen', 'nineteen'],
];
const TENS = [
  ...['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'],
];

/** One digit after the other, letters by their names. */
export const spell = (s: string): string[] =>
  [...s.toUpperCase()].flatMap((c) =>
    /\d/.test(c) ? [DIGITS[+c]!] : LETTERS[c] ? [LETTERS[c]] : c === '.' ? ['point'] : [],
  );

/** A number up to 99 as one says it, for flight numbers. */
const pair = (n: number): string[] =>
  n < 10
    ? [DIGITS[n]!]
    : n < 20
      ? [TEENS[n - 10]!]
      : [TENS[Math.floor(n / 10)]!, ...(n % 10 ? [DIGITS[n % 10]!] : [])];

/** Words as they are, in one piece. */
export const word = (text: string, say = text): Value => ({
  ...{ text, say: [say], trail: ['traffic', 'airport'], lead: ['contact'] },
});
/** Left or right: too short to be spoken alone. */
export const handOf = (text: string): Value => ({ text, say: [text], within: true });
/** A direction on the compass. */
export const sideOf = (text: string): Value => ({
  ...{ text, say: [text], lead: ['to the'], trail: ['of'] },
});

/** The number of a type of aircraft: spoken in words, written in figures. */
export function typeName(say: string): Value {
  const figures: [RegExp, string][] = [
    [/seven three seven/, '737'],
    [/seven sixty seven/, '767'],
    [/seven eight seven/, '787'],
    [/triple seven/, '777'],
    [/seven four seven/, '747'],
    [/three twenty one/, 'A321'],
    [/three twenty/, 'A320'],
    [/three fifty/, 'A350'],
    [/MD eleven/, 'MD-11'],
  ];
  const [words, figure] = figures.find(([w]) => w.test(say)) ?? [];
  const text = words ? say.replace(words, figure!) : say;
  return { text, say: [say], lead: ['follow', 'traffic is'] };
}

/** All signs in one breath. */
const told = (s: string): string => spell(s).join(' ');

/** The letter of the weather recording. */
export const letterOf = (text: string): Value => ({
  text,
  say: [told(text)],
  lead: ['information'],
});
/** A place in the queue. */
export const queueOf = (n: number): Value => ({
  text: `${n}`,
  say: [told(`${n}`)],
  lead: ['number'],
});
/** Four digits, two and two. */
export const codeOf = (text: string): Value => ({
  text,
  say: [told(text.slice(0, 2)), told(text.slice(2))],
});
/** Where to look, by the hours of a clock. */
export const clockOf = (hour: number): Value => ({
  text: `${hour} o'clock`,
  say: [`${hour === 9 ? 'nine' : pair(hour).join(' ')} o'clock`],
});

/** 28R is "two eight right". */
export function runway(name: string): Value {
  const at = { L: ' left', R: ' right', C: ' center' }[name.at(-1)!] ?? '';
  return { text: name, say: [told(name.replace(/[LRC]$/, '')) + at], lead: ['runway'] };
}

/** Heights in thousands and hundreds of feet. */
export function altitude(feet: number): Value {
  const v = Math.max(100, Math.round(feet / 100) * 100);
  const [k, h] = [Math.floor(v / 1000), (v % 1000) / 100];
  const say = [
    ...(k ? [`${told(`${k}`)} thousand`] : []),
    ...(h ? [`${told(`${h}`)} hundred`] : []),
  ];
  return { text: `${v.toLocaleString('en-US')} ft`, say, lead: ['at'] };
}

export function frequency(khz: number): Value {
  // The last digit of a quarter is not spoken: 118.025 is "one one eight point zero two five".
  const text = (khz / 1000).toFixed(3).replace(/0{1,2}$/, '');
  return { text, say: [told(text)] };
}

/** Wind as the tower gives it: tens of degrees from magnetic north, and knots. */
export function windOf(from: number, knots: number): Value {
  if (knots < 3) return { text: 'calm', say: ['calm'], lead: ['wind'] };
  const d = `${(Math.round(from / 10) * 10) % 360 || 360}`.padStart(3, '0');
  const kt = `${Math.round(knots)}`;
  return { text: `${d} at ${kt}`, say: [told(d), `at ${told(kt)}`], lead: ['wind'] };
}

export function pressure(inches: number): Value {
  const text = inches.toFixed(2);
  return { ...codeOf(text.replace('.', '')), text, lead: ['altimeter'] };
}

/** Whole miles; one is "one mile". */
export function miles(nm: number): Value {
  const n = Math.max(1, Math.round(nm));
  const unit = n === 1 ? 'mile' : 'miles';
  return {
    ...{ text: `${n} ${unit}`, say: [`${pair(n).join(' ')} ${unit}`] },
    ...{ lead: ['on'], trail: ['final'] },
  };
}

const EIGHT = [
  ...(['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west'] as const),
  'northwest',
] as const;
export type Compass = (typeof EIGHT)[number];
/** The nearest of eight directions, degrees from north. */
export const compass = (deg: number): Compass => EIGHT[((Math.round(deg / 45) % 8) + 8) % 8]!;

/** Names of taxiways one after the other. */
export function taxiways(names: readonly string[]): Value {
  return { text: names.join(', '), say: names.map(told), lead: ['taxi via'] };
}

/** Who speaks or is spoken to. */
export interface Callsign {
  full: Value;
  /** Once both know each other. */
  short: Value;
}

/** A small aircraft: its maker and its number, later only the last three signs. */
export function small(maker: string, mark: string): Callsign {
  const number = mark.replace(/^N/, '');
  const last = number.slice(-3);
  return {
    full: { text: `${maker} ${number}`, say: [maker, told(number.slice(0, -3)), told(last)] },
    short: { text: `${maker} ${last}`, say: [maker, told(last)] },
  };
}

/** An airliner: its name on the radio and a number in pairs, heavy ones say so. */
export function airliner(name: string, number: number, heavy: boolean): Callsign {
  const [a, b] = [Math.floor(number / 100), number % 100];
  const say = [
    name,
    ...(a ? [pair(a).join(' ')] : []),
    b ? `${a && b < 10 ? 'zero ' : ''}${pair(b).join(' ')}` : 'hundred',
    ...(heavy ? ['heavy'] : []),
  ];
  const v = { text: `${name} ${number}${heavy ? ' Heavy' : ''}`, say };
  return { full: v, short: v };
}

const escaped = (words: readonly string[]) => words.join('|');

/** Puts values into a phrase. Names in braces stand for them. */
export function line(phrase: string, values: Record<string, Value> = {}): Line {
  const pieces: Piece[] = [];
  let text = '';
  const value = (name: string): Value => {
    const v = values[name];
    if (!v) throw new Error(`"${phrase}" lacks ${name}`);
    return v;
  };
  const parts = phrase
    .replace(/\{(\w+)\}/g, (all, name: string) => (value(name).within ? value(name).text : all))
    .split(/\{(\w+)\}/);
  /** Words that the value before has already taken. */
  let taken = 0;
  parts.forEach((part, k) => {
    if (k % 2) {
      const v = value(part);
      text += v.text;
      const say = [...v.say];
      const before = pieces.at(-1);
      const lead =
        v.lead && new RegExp(`(?:^|\\s)(${escaped(v.lead)})$`, 'i').exec(before?.say ?? '');
      if (lead && !before!.end && /\w\s$/.test(parts[k - 1]!)) {
        say[0] = `${lead[1]!.toLowerCase()} ${say[0]}`;
        const rest = before!.say.slice(0, lead.index);
        pieces.pop();
        const end = /[,.]$/.exec(rest)?.[0] as Piece['end'] | undefined;
        if (rest) pieces.push({ say: rest.replace(/[,.]$/, ''), end: end ?? '' });
      }
      const trail = v.trail && new RegExp(`^ (${escaped(v.trail)})\\b`).exec(parts[k + 1] ?? '');
      if (trail) say.push(`${say.pop()} ${trail[1]}`);
      taken = trail ? trail[0].length : 0;
      for (const s of say) pieces.push({ say: s, end: '' });
      return;
    }
    text += part;
    const own = part.slice(taken);
    const mark = /^\s*([,.?!])/.exec(own)?.[1];
    if (mark && pieces.length) pieces.at(-1)!.end = mark === ',' ? ',' : '.';
    let say = own.replace(/^[\s,.?!]+/, '').trimEnd();
    if (!k && !/^I\b/.test(say)) say = say.charAt(0).toLowerCase() + say.slice(1);
    const end = /[,.?!]$/.exec(say)?.[0];
    say = say.replace(/[,.?!]+$/, '');
    if (say) pieces.push({ say, end: end ? (end === ',' ? ',' : '.') : '' });
  });
  return { text: text.charAt(0).toUpperCase() + text.slice(1), pieces };
}

/** Sentences one after the other. */
export const join = (...lines: (Line | null | undefined)[]): Line => {
  const all = lines.filter((l) => l !== null && l !== undefined);
  return { text: all.map((l) => l.text).join(' '), pieces: all.flatMap((l) => l.pieces) };
};

/** Rests after a piece, s: a breath between groups, a comma, a sentence. */
export const REST = { '': 0.055, ',': 0.11, '.': 0.3 } as const;

/** The name of the recording: at the end of a sentence the voice goes down. */
export const clipOf = (p: Piece): string => (p.end === '.' ? `${p.say}.` : p.say);

/** The words for a voice that reads whole sentences. */
export const wordsOf = (l: Line): string =>
  l.pieces
    .map((p) => p.say + p.end)
    .join(' ')
    .trim();

/** Seconds that a line takes when somebody speaks briskly. */
export const lengthOf = (l: Line): number =>
  0.35 + l.pieces.reduce((sum, p) => sum + REST[p.end] + 0.062 * p.say.length, 0);
