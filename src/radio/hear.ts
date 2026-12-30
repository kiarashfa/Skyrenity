import {
  altitude,
  codeOf,
  type Compass,
  frequency,
  handOf,
  letterOf,
  miles,
  queueOf,
  runway,
  sideOf,
  taxiways,
  type Value,
} from './line.ts';

/** What somebody said in free words: what it was about, and the values in it. */
export interface Heard {
  /** Kinds of calls that it could be, the most likely first; the names are those of the desk. */
  about: string[];
  values: Record<string, Value>;
  /** Where to, for a departure. */
  plan: 'pattern' | Compass | null;
  /** It says only that it was heard, such as "roger". */
  nod: boolean;
}

const ONES: Record<string, number> = {
  ...{ zero: 0, oh: 0, one: 1, two: 2, three: 3, tree: 3, four: 4, five: 5, fife: 5, six: 6 },
  ...{ seven: 7, eight: 8, nine: 9, niner: 9 },
};
const MORE: Record<string, number> = {
  ...{ ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16 },
  ...{ seventeen: 17, eighteen: 18, nineteen: 19 },
};
const TENS: Record<string, number> = {
  ...{ twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80 },
  ninety: 90,
};
/** Letters by their names, also as people write them. */
const NAMES =
  'alfa|alpha bravo charlie delta echo foxtrot golf hotel india juliett|juliet|juliette kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey|whisky x-ray|xray|x yankee zulu'
    .split(' ')
    .flatMap((names, k) => names.split('|').map((n) => [n, String.fromCharCode(65 + k)] as const));
const LETTER = new Map<string, string>(NAMES);

/** Short forms, and what a speech recognizer writes for words of the radio. */
const SAME: [RegExp, string][] = [
  [/\b(?:rwy|rnwy|r\/w)\b/g, 'runway'],
  [/\btake[- ]?off\b/g, 'takeoff'],
  [/\btouch(?:[- ]and[- ]|\s*&\s*|\s?n\s?)go\b|\bt&g\b/g, 'touch and go'],
  [/\bflight[- ]following\b/g, 'flight following'],
  [/\bdown ?wind\b/g, 'downwind'],
  [/\bcross ?wind\b/g, 'crosswind'],
  [/\b(?:nm|nautical miles?|mi)\b/g, 'miles'],
  [/\bin ?bound\b/g, 'inbound'],
  [/\bgo-around\b/g, 'go around'],
  [/\bread ?back\b/g, 'readback'],
  [/\bcenter ?line\b/g, 'centerline'],
  [/\b(\d+)k\b/g, '$1000'],
  // As they sound: "one niner are right", "runway to eight left", "runway 2.8".
  [/\bnight(?= (?:or|right|left)\b)/g, 'nine'],
  [/\b(?:are|our|or) (right|left)\b/g, '$1'],
  [/\bwrite (?=downwind|down one|base|traffic)/g, 'right '],
  [/\b(left|right) down one\b/g, '$1 downwind'],
  [/\b(runway|squawk|niner|zero|one|three) (?:to|too)\b/g, '$1 two'],
  [/\b(runway|squawk|niner|zero|one|two|three) for\b/g, '$1 four'],
  [/\brunway ([0-3])\.(\d)\b/g, 'runway $1$2'],
];

/** Numbers as figures: "three zero" is 30, "four thousand five hundred" is 4500. */
function figures(words: readonly string[]): string[] {
  const out: string[] = [];
  let run = '';
  /** Digits said one by one belong together; a number that was written stands alone. */
  const close = () => {
    if (run) out.push(run.replace(/\.$/, ''));
    run = '';
  };
  for (let k = 0; k < words.length; k++) {
    const w = words[k]!;
    const next = words[k + 1] ?? '';
    if (w in ONES) run += ONES[w];
    else if (/^\d$/.test(w)) run += w;
    else if (w in MORE) run += MORE[w];
    else if (w in TENS) {
      const one = ONES[next];
      run += TENS[w]! + (one || 0);
      if (one) k++;
    } else if (/^(?:point|decimal|dot)$/.test(w) && run) run += '.';
    else if (w === 'hundred' || w === 'thousand') {
      const before = run || (/^\d+$/.test(out.at(-1) ?? '') ? out.pop()! : '');
      const big = w === 'thousand' ? 1000 : 100;
      // "Four thousand five hundred": the thousands wait in the list.
      let n = Number(before || 1) * big;
      if (big === 100 && /^\d+000$/.test(out.at(-1) ?? '') && before.length === 1)
        n += Number(out.pop());
      run = '';
      out.push(`${n}`);
    } else {
      close();
      out.push(w);
    }
  }
  close();
  return out;
}

/** The same words in one form, numbers as figures. */
export function plain(text: string): string {
  let t = ` ${text.toLowerCase()} `.replace(/[’']/g, '').replace(/(\d),(\d{3})\b/g, '$1$2');
  for (const [from, to] of SAME) t = t.replace(from, to);
  const words = t
    .replace(/x-ray/g, 'xray')
    .replace(/(\d)-(?=\d)/g, '$1 ')
    .replace(/[^a-z0-9. ]+/g, ' ')
    .replace(/\.(?!\d)|(?<!\d)\./g, ' ')
    // 28R and 28 R, but not K3.
    .replace(/\b(\d{1,2})([lrc])\b/g, '$1 $2')
    .split(/\s+/)
    .filter(Boolean);
  return figures(words).join(' ');
}

const SIDE: Record<string, string> = { left: 'L', right: 'R', center: 'C', l: 'L', r: 'R', c: 'C' };
const END = '(\\d{1,2})(?: (left|right|center|l|r|c)\\b)?(?! ?(?:miles|\\d))';
const endOf = (m: RegExpExecArray | null): Value | null => {
  const n = Number(m?.[1]);
  return m && n >= 1 && n <= 36 ? runway(`${n}${SIDE[m[2] ?? ''] ?? ''}`) : null;
};

/** Taxiways after "via": letters, some with a number. */
function wayIn(words: readonly string[]): string[] {
  const out: string[] = [];
  for (const w of words) {
    const one = LETTER.get(w) ?? /^([a-z])(\d{0,2})$/.exec(w)?.[0].toUpperCase();
    if (one) out.push(one);
    else if (/^\d{1,2}$/.test(w) && out.length && /^[A-Z]$/.test(out.at(-1)!))
      out.push(out.pop()! + w);
    else if (w !== 'and' && w !== 'then') break;
  }
  return out;
}

const DIRECTION = /\b(north|south)?[ -]?(east|west)\b|\b(north|south)\b/;
const directionIn = (t: string): Compass | null => {
  const m = DIRECTION.exec(t);
  return m ? (((m[1] ?? '') + (m[2] ?? '') || m[3]) as Compass) : null;
};

function valuesIn(all: string): Record<string, Value> {
  const out: Record<string, Value> = {};
  let t = all;
  const take = (name: string, r: RegExp, make: (m: RegExpExecArray) => Value | null) => {
    const m = r.exec(t);
    const v = m && make(m);
    if (!m || !v) return;
    out[name] = v;
    // What is understood is not taken for something else.
    t = `${t.slice(0, m.index)} | ${t.slice(m.index + m[0].length)}`;
  };
  take('khz', /\b(1[123]\d(?:\.\d{1,3})?)\b/, (m) => {
    const khz = Math.round(Number(m[1]) * 1000);
    // 118.02 is short for 118.025, 121.77 for 121.775.
    return khz >= 118_000 && khz < 137_000 ? frequency(khz % 25 === 20 ? khz + 5 : khz) : null;
  });
  take('code', /\bsquawk(?:ing)?((?: [0-7]{1,4})+)\b/, (m) => {
    const digits = m[1]!.replaceAll(' ', '');
    return digits.length === 4 ? codeOf(digits) : null;
  });
  take('miles', /\b(\d{1,2}) miles?\b/, (m) => miles(Number(m[1])));
  take('cross', new RegExp(`\\bcross(?:ing)? (?:runway )?${END}`), endOf);
  take('runway', new RegExp(`\\brunway ${END}`), endOf);
  take('number', /\bnumber (\d)\b/, (m) => queueOf(Number(m[1])));
  take('letter', /\binformation (\w+)\b/, (m) => {
    const l = LETTER.get(m[1]!) ?? (/^[a-z]$/.test(m[1]!) ? m[1]!.toUpperCase() : null);
    return l ? letterOf(l) : null;
  });
  take(
    'hand',
    /\b(left|right) (?=(?:hand )?(?:closed|traffic|pattern|downwind|base|crosswind))/,
    (m) => handOf(m[1]!),
  );
  take('height', /\b(\d{3,5})(?: (?:feet|ft))?\b/, (m) => {
    const ft = Number(m[1]);
    return ft >= 100 && ft <= 18_000 ? altitude(ft) : null;
  });
  // Many leave out the word.
  if (!out['runway']) take('runway', new RegExp(`\\b${END}`), endOf);
  const via = /\bvia (.+)/.exec(all)?.[1];
  const way = via ? wayIn(via.split(' ')) : [];
  if (way.length) out['way'] = taxiways(way);
  const side = directionIn(t);
  if (side) out['side'] = sideOf(side);
  return out;
}

/** What each kind of call sounds like. What stands higher is more certain. */
const ABOUT: [string, RegExp][] = [
  ['repeat', /\bsay again\b|\brepeat\b|\bcome again\b|\bpardon\b|\bdid not (?:copy|understand)\b/],
  ['around', /\bgo(?:ing)? around\b|\bmissed approach\b/],
  ['endFollow', /\b(?:cancel|end|stop|terminate)\b.*\b(?:following|advisories|radar)\b/],
  ['follow', /\bflight following\b|\bradar (?:service|advisories)\b|\bvfr advisories\b/],
  [
    'looking',
    /\b(?:looking|searching)\b|\bnot in sight\b|\bnegative contact\b|\bno contact\b|\bdo not see\b/,
  ],
  [
    'sight',
    /\bin sight\b|\bhave (?:the|that) (?:traffic|aircraft)\b|\bsee (?:the|that|him|them|it)\b/,
  ],
  [
    'bravo',
    /\b(?:through|into|enter|request|clearance)\b.*\bbravo\b|\bclass b\b|\bbravo (?:clearance|airspace)\b/,
  ],
  ['weather', /\b(?:weather|atis|awos)\b/],
  ['again', /\btouch and go\b|\bstay(?:ing)? in the (?:pattern|circuit) (?:again|for)\b/],
  [
    'clear',
    /\bclear of\b|\boff the runway\b|\bvacated\b|\b(?:taxi )?to (?:the )?(?:parking|ramp|stand)\b/,
  ],
  [
    'pass',
    /\bpass(?:ing)? through\b|\btransition\b|\boverfl(?:y|ight)\b|\bthrough your\b|\bcross your\b/,
  ],
  ['leaving', /\bleaving\b|\bfrequency change\b|\bclear of your airspace\b/],
  ['taxi', /\btaxi(?:ing)?\b/],
  ['go', /\bdepart(?:ing)?\b.*\brunway\b|\btaking off\b|\btakeoff\b/],
  ['ready', /\bready\b|\bholding short\b|\btakeoff\b|\blined up\b|\bdeparture\b/],
  ['downwind', /\bdownwind\b|\bmidfield\b/],
  ['crosswind', /\bcrosswind\b/],
  ['base', /\bbase\b/],
  ['final', /\bfinal\b/],
  ['inbound', /\binbound\b|\bland(?:ing)?\b|\bfull stop\b/],
];
const NOD =
  /\b(?:roger|wilco|copy|copied|thanks|thank you|affirm|affirmative|ok|okay|understood|will do|got it)\b/;

/** Understands a call or a readback in free words, typed or spoken. */
export function hear(text: string): Heard {
  const t = plain(text);
  const about = ABOUT.filter(([, r]) => r.test(t)).map(([name]) => name);
  const stay = /\b(?:pattern|circuits?|closed traffic|closed)\b/.test(t);
  const values = valuesIn(t);
  // "Departing to the south", "southbound", but not "five miles south of San Carlos".
  const to =
    /\b(?:to the|depart(?:ing|ure)?(?: to)?(?: the)?|head(?:ing|ed)|toward) ([a-z]+(?: (?:east|west)\b)?)/g;
  const where = [...t.matchAll(to)].map((m) => directionIn(m[1]!)).find(Boolean);
  const bound = /\b([a-z]+) ?bound\b/.exec(t.replace(/\binbound\b/g, ''))?.[1];
  const depart = /\b([a-z]+) departure\b/.exec(t)?.[1];
  const plan = where ?? directionIn(bound ?? '') ?? directionIn(depart ?? '');
  return { about, values, plan: stay ? 'pattern' : (plan ?? null), nod: NOD.test(t) };
}
