<script lang="ts" module>
  export type BookPart = 'flights' | 'totals' | 'airports' | 'licenses';
</script>

<script lang="ts">
  import {
    factsOf,
    licensesOf,
    type Line,
    lineOf,
    totalsOf,
    type Visit,
    visitsOf,
    whenOf,
  } from '../app/book.ts';
  import { nice } from '../app/flight-plan.ts';
  import { CARDINAL_LANDING } from '../data/aircraft/cessna-177b-landing.ts';
  import {
    type Book,
    type License,
    type Progress,
    progressOf,
    type Skill,
  } from '../game/career.ts';
  import { scoreLanding, wordsFor } from '../game/landing.ts';
  import Rail from './parts/Rail.svelte';

  interface Props {
    book: Book;
    part: BookPart;
    /** Id of the flight, airport and license that are open. */
    flight: string | null;
    airport: string;
    license: string;
    onpart: (p: BookPart) => void;
    onflight: (id: string) => void;
    onairport: (id: string) => void;
    onlicense: (id: string) => void;
    /** The same flight, lesson or challenge once more. */
    onagain: (l: Line) => void;
    onremove: (id: string) => void;
    onfrom: (airport: string) => void;
    onskill: (go: Skill['go']) => void;
    onfly: () => void;
    /** To the home page. */
    onhome: () => void;
  }
  let p: Props = $props();

  const PARTS = [
    { id: 'flights', name: 'Flights', icon: 'list' },
    { id: 'totals', name: 'Totals', icon: 'sum' },
    { id: 'airports', name: 'Airports', icon: 'field' },
    { id: 'licenses', name: 'Licenses', icon: 'badge' },
  ] as const;

  /** Lines that are drawn at once; a long logbook shows more on request. */
  const PAGE = 60;
  let shown = $state(PAGE);
  const lines = $derived(p.book.flights.map((f) => lineOf(f, p.book)));
  const line = $derived(lines.find((l) => l.flight.id === p.flight) ?? lines[0] ?? null);
  const visits = $derived(visitsOf(p.book));
  const visit = $derived<Visit>(visits.find((v) => v.id === p.airport) ?? visits[0]!);
  const been = $derived(visits.filter((v) => v.touches.length || v.started));
  const all = $derived(licensesOf(p.book));
  const open = $derived(all.find((l) => l.license.id === p.license) ?? all[0]!);
  const steps = $derived(progressOf(open.license, p.book));
  const missing = $derived(steps.find((s) => !s.done));
  const count = (l: License) => progressOf(l, p.book).filter((s) => s.done).length;

  const landing = $derived(line?.flight.landings.at(-1) ?? null);
  const score = $derived(landing && scoreLanding(landing, CARDINAL_LANDING));
  const words = $derived(landing && score && wordsFor(landing, score, CARDINAL_LANDING));
  const again = $derived(
    !line ? 'Fly' : line.flight.lesson ? 'Lesson' : line.flight.challenge ? 'Challenge' : 'Plan it',
  );

  /** Asked once more: a flight cannot be brought back. */
  let sure = $state(false);
  $effect(() => {
    void line;
    sure = false;
  });

  const figure = ({ skill, reached }: Progress) =>
    `${nice(Math.min(reached, 9999))} of ${skill.need}${skill.unit ? ` ${skill.unit}` : ''}`;
  const part = ({ skill, reached }: Progress) => `${Math.min(1, reached / skill.need) * 100}%`;
</script>

<h1 class="sr-only">Logbook</h1>
<Rail
  label="Parts of the logbook"
  parts={PARTS}
  open={p.part}
  onopen={p.onpart}
  onhome={p.onhome}
/>
<section class="drawer panel" aria-label={PARTS.find((x) => x.id === p.part)!.name}>
  <h2>{PARTS.find((x) => x.id === p.part)!.name}</h2>
  {#if p.part === 'flights'}
    <div class="rows scrolls">
      {#each lines.slice(0, shown) as l (l.flight.id)}
        <button
          type="button"
          class="item"
          aria-pressed={l === line}
          onclick={() => p.onflight(l.flight.id)}
        >
          <b>{l.title}</b>
          <span class="side">{l.points ?? ''}</span>
          <small class="line"
            >{whenOf(l.flight.began)}, {Math.max(1, Math.round(l.flight.aloft / 60))} min</small
          >
        </button>
      {:else}
        <p class="note">
          Nothing here yet. Every flight of more than half a minute gets a line of its own.
        </p>
      {/each}
      {#if lines.length > shown}
        <button type="button" class="item" onclick={() => (shown += PAGE)}>
          <b>Show earlier flights</b>
        </button>
      {/if}
    </div>
  {:else if p.part === 'totals'}
    <dl>
      {#each totalsOf(p.book) as [name, value] (name)}
        <div>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      {/each}
    </dl>
  {:else if p.part === 'airports'}
    <div class="rows scrolls">
      {#each visits as v (v.id)}
        <button
          type="button"
          class="item"
          aria-pressed={v === visit}
          onclick={() => p.onairport(v.id)}
        >
          <b>{v.name}</b>
          <span class="side">
            {v.touches.length
              ? `${v.touches.length} ${v.touches.length === 1 ? 'landing' : 'landings'}`
              : v.started
                ? 'Started here'
                : 'New'}
          </span>
        </button>
      {/each}
    </div>
  {:else}
    {#each all as { license, at } (license.id)}
      <button
        type="button"
        class="item"
        aria-pressed={license === open.license}
        onclick={() => p.onlicense(license.id)}
      >
        <b>{license.name}</b>
        <span class="side">{at ? 'Earned' : `${count(license)} of ${license.skills.length}`}</span>
      </button>
    {/each}
    <p class="note">They show what you can do. Everything is open to you without them as well.</p>
  {/if}
</section>

{#if p.part === 'flights' && line}
  <section class="about panel scrolls" aria-label={line.title}>
    <p class="small">{whenOf(line.flight.began)}</p>
    <h2>{line.title}</h2>
    <ul>
      {#each factsOf(line.flight) as f (f)}<li>{f}</li>{/each}
    </ul>
    {#if line.flight.challenge?.points != null}
      <p class="points"><b>{line.flight.challenge.points}</b> points in the challenge</p>
    {/if}
    {#if score && landing}
      <p class="points">
        <b>{score.total}</b> points for the {line.flight.landings.length > 1 ? 'last ' : ''}landing
      </p>
      <table>
        <caption class="sr-only">Points of the landing</caption>
        <tbody>
          {#each score.parts as s (s.id)}
            <tr><th scope="row">{s.name}</th><td>{s.text}</td><td>{s.points} of {s.most}</td></tr>
          {/each}
        </tbody>
      </table>
      {#if words}<p class="words">{words.next ?? words.well}</p>{/if}
    {/if}
    <button
      type="button"
      class="plain"
      onclick={() => (sure ? p.onremove(line.flight.id) : (sure = true))}
    >
      {sure ? 'Remove for good' : 'Remove this flight'}
    </button>
  </section>
{:else if p.part === 'airports'}
  <section class="about panel" aria-label={visit.name}>
    <p class="small">{visit.id}</p>
    <h2>{visit.name}</h2>
    {#if visit.touches.length}
      <ul>
        <li>
          {visit.touches.length}
          {visit.touches.length === 1 ? 'landing' : 'landings'}
        </li>
        <li>The last one: {whenOf(visit.last!)}</li>
        <li>Best landing: {visit.best} points</li>
        <li>
          Runways: {[...new Set(visit.touches.map((t) => t.landing.runway))].toSorted().join(', ')}
        </li>
      </ul>
    {:else}
      <p>{visit.started ? 'You took off here, but never came back.' : 'You have not been here.'}</p>
    {/if}
  </section>
{:else if p.part === 'licenses'}
  <section class="about wide panel scrolls" aria-label={open.license.name}>
    <p class="small">{open.at ? `Earned ${whenOf(open.at)}` : 'Not earned yet'}</p>
    <h2>{open.license.name}</h2>
    <p>{open.license.text}</p>
    <ol>
      {#each steps as s (s.skill.name)}
        <li class={[s.done && 'done']}>
          <span>{s.skill.name}</span>
          <b>{figure(s)}</b>
          <i style:--part={part(s)} aria-hidden="true"></i>
          {#if !s.done}
            <button type="button" class="plain" onclick={() => p.onskill(s.skill.go)}>
              Practice<span class="sr-only">: {s.skill.name}</span>
            </button>
          {:else}<span class="ok">Done</span>{/if}
        </li>
      {/each}
    </ol>
  </section>
{/if}

<div class="sum">
  {#if p.part === 'flights'}
    <button type="button" class="go" data-first onclick={() => (line ? p.onagain(line) : p.onfly())}
      >{again}</button
    >
    <p class="panel">
      <b>{line?.title ?? 'Your first flight'}</b>
      {line ? 'The same once more, from the map' : 'It will be the first line of this book'}
    </p>
  {:else if p.part === 'airports'}
    <button type="button" class="go" data-first onclick={() => p.onfrom(visit.id)}>Plan it</button>
    <p class="panel">
      <b>From {visit.name}</b>{been.length} of {visits.length} airports visited
    </p>
  {:else if p.part === 'licenses'}
    <button
      type="button"
      class="go"
      data-first
      onclick={() => (missing ? p.onskill(missing.skill.go) : p.onfly())}
      >{missing ? 'Practice' : 'Fly'}</button
    >
    <p class="panel">
      <b>{open.license.name}</b>{missing
        ? `Next: ${missing.skill.name}`
        : 'You have shown all that it asks for'}
    </p>
  {:else}
    <button type="button" class="go" data-first onclick={p.onfly}>Fly</button>
    <p class="panel">
      <b>{p.book.flights.length === 1 ? 'One flight' : `${p.book.flights.length} flights`}</b>
      Settings, Saved data keeps them in a file
    </p>
  {/if}
</div>

<style>
  .rows {
    display: grid;
    gap: 1px;
    max-height: 470px;
    padding: 2px;
    margin: -2px;
  }
  .line {
    grid-column: 1 / -1;
  }
  .rows .side {
    font-variant-numeric: tabular-nums;
  }
  dl {
    margin: 0 11px;
  }
  dl div {
    display: flex;
    gap: 12px;
    justify-content: space-between;
    padding: 6px 0 7px;
    border-bottom: 1px solid var(--hair);
  }
  dl div:last-child {
    border: 0;
  }
  dd {
    margin: 0;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .about {
    position: absolute;
    top: 50%;
    right: 40px;
    z-index: 2;
    width: 370px;
    max-height: calc(100% - 200px);
    padding: 18px 22px 18px;
    translate: 0 -50%;
  }
  .about.wide {
    width: 430px;
  }
  .about h2 {
    margin: 1px 0 7px;
    font-size: 25px;
  }
  .small {
    color: var(--soft);
    font-size: 14.5px;
  }
  .about ul,
  .about ol {
    padding: 11px 0 0;
    border-top: 1px solid var(--hair);
    margin: 13px 0 0;
    list-style: none;
  }
  .about li {
    margin-top: 5px;
    font-size: 16px;
    line-height: 1.35;
  }
  .points {
    padding-top: 11px;
    border-top: 1px solid var(--hair);
    margin-top: 13px;
    font-size: 16px;
  }
  .points b {
    font-size: 24px;
    font-weight: 600;
  }
  table {
    width: 100%;
    margin-top: 5px;
    border-collapse: collapse;
    font-size: 14.5px;
  }
  th {
    font-weight: 400;
    text-align: left;
  }
  td {
    padding: 2px 0 2px 10px;
    color: var(--soft);
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  td:last-child {
    color: var(--cream);
    white-space: nowrap;
  }
  .words {
    margin-top: 9px;
    font-size: 15px;
    line-height: 1.4;
  }
  .about > .plain {
    margin-top: 14px;
  }
  /* The figure stands beside the one that is needed: green when it is reached, amber before that. */
  ol li {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 2px 14px;
    align-items: center;
    padding: 7px 0 9px;
    margin: 0;
  }
  ol li + li {
    border-top: 1px solid var(--hair);
  }
  ol b {
    grid-row: 2;
    color: var(--amber);
    font-size: 15px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  ol .done b,
  .ok {
    color: var(--good);
  }
  .ok {
    padding-right: 13px;
    font-size: 15px;
  }
  ol i {
    grid-column: 1 / -1;
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(90deg, var(--amber) var(--part), #fff8ec33 0);
  }
  ol .done i {
    background: var(--good);
  }
  ol .plain,
  .ok {
    grid-row: 1 / 3;
    grid-column: 2;
  }
  .sum {
    position: absolute;
    bottom: 40px;
    left: 40px;
    z-index: 3;
    display: flex;
    gap: 9px;
    align-items: stretch;
  }
  .go {
    flex: none;
    min-width: 150px;
    height: 66px;
    padding: 0 20px;
    font-size: 26px;
  }
  .sum p {
    padding: 9px 18px 10px;
    border-radius: var(--r-button);
    font-size: 16px;
    line-height: 1.35;
  }
  .sum b {
    display: block;
    font-size: 22px;
    font-weight: 600;
    line-height: 1.2;
  }
  @media (max-width: 1000px) {
    .about {
      top: auto;
      bottom: 122px;
      translate: none;
    }
  }
  @media (max-width: 720px) {
    .rows {
      max-height: 190px;
    }
    .drawer .note,
    .sum p {
      display: none;
    }
    .about,
    .about.wide {
      right: 14px;
      left: 14px;
      width: auto;
      max-height: 290px;
    }
    .sum {
      right: 14px;
      bottom: 14px;
      left: 14px;
    }
    .go {
      min-width: 104px;
      font-size: 21px;
    }
    .sum b {
      font-size: 18px;
    }
  }
</style>
