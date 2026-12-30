<script lang="ts">
  import { TASKS } from '../data/challenges.ts';
  import { type Challenge, medalOf } from '../game/challenge.ts';
  import { type Due, leftOf } from '../game/daily.ts';
  import { bestOf, type Flight, triedOn } from '../game/logbook.ts';
  import { HELP, type Help, levelFor, type HelpLevel, levelOf } from '../sim/flight/help.ts';
  import type { IconName } from './parts/Icon.svelte';
  import Medal from './parts/Medal.svelte';
  import Pick from './parts/Pick.svelte';
  import Rail from './parts/Rail.svelte';
  import Scale from './parts/Scale.svelte';

  /** One that is open now, and the day or week it belongs to. */
  export interface Chosen {
    task: Challenge;
    key: string | null;
  }
  interface Props {
    chosen: Chosen;
    today: Due;
    week: Due;
    flights: readonly Flight[];
    help: Help;
    onpick: (c: Chosen) => void;
    onhelp: (help: Help) => void;
    /** `counts`: the one try of the day. */
    onstart: (counts: boolean) => void;
    /** To the home page. */
    onhome: () => void;
  }
  let { chosen, today, week, flights, help, onpick, onhelp, onstart, onhome }: Props = $props();

  const GROUPS = $derived([
    {
      id: 'now',
      name: 'Now',
      icon: 'today',
      list: [today, week].map((d) => ({ task: d.challenge, key: d.key as string | null })),
    },
    ...TASKS.map((g) => ({ ...g, list: g.tasks.map((task) => ({ task, key: null })) })),
  ]);
  const level = $derived(levelFor(help));
  const group = $derived(
    GROUPS.find((g) => (g.id === 'now') === !!chosen.key && g.list.some((c) => same(c, chosen)))!,
  );
  const same = (a: Chosen, b: Chosen) => a.task.id === b.task.id && a.key === b.key;
  /** For today only the one try stands in the list. */
  const best = (c: Chosen) =>
    c.key === today.key
      ? triedOn(flights, today.key)
      : bestOf(flights, { id: c.task.id, level, key: c.key });
  const kindOf = (c: Chosen) =>
    c.key === today.key ? 'Today' : c.key === week.key ? 'This week' : c.task.kind;
  const now = $derived(best(chosen));
  const daily = $derived(chosen.key === today.key);
  const tried = $derived(daily ? triedOn(flights, today.key) : null);
  const when = $derived(
    daily
      ? `Today, ${leftOf('day', new Date())}`
      : chosen.key
        ? `This week, ${leftOf('week', new Date())}`
        : `${chosen.task.kind}, about ${chosen.task.minutes} minutes`,
  );
  const said = $derived(
    daily
      ? tried
        ? tried.points === null
          ? 'Your try for today was given up. Practice is still open.'
          : `Your try for today: ${tried.points} points. Practice is still open.`
        : 'One try counts. Practice is free.'
      : now
        ? `Your best: ${now.points} points`
        : 'Not flown yet',
  );
  const levels: { id: HelpLevel; name: string }[] = [
    { id: 'relaxed', name: 'Relaxed' },
    { id: 'assisted', name: 'Assisted' },
    { id: 'real', name: 'Real' },
  ];
  const counts = $derived(daily && !tried);
</script>

<h1 class="sr-only">Challenges</h1>
<Rail
  label="Kinds of challenges"
  parts={GROUPS.map(({ id, name, icon }) => ({ id, name, icon: icon as IconName }))}
  open={group.id}
  onopen={(id) => onpick(GROUPS.find((g) => g.id === id)!.list[0]!)}
  {onhome}
/>
<section class="drawer panel" aria-label={group.name}>
  <h2>{group.name}</h2>
  {#each group.list as c (`${c.task.id}${c.key}`)}
    {@const b = best(c)}
    <button type="button" class="item" aria-pressed={same(c, chosen)} onclick={() => onpick(c)}>
      <b><Medal medal={b && medalOf(c.task, b.points ?? 0)} />{c.task.name}</b>
      <span class="side">{b ? (b.points ?? 'Given up') : 'New'}</span>
      <small class="line">{kindOf(c)}</small>
    </button>
  {/each}
</section>
<section class="about panel" aria-label={chosen.task.name}>
  <p class="small">{when}</p>
  <h2>{chosen.task.name}</h2>
  <p>{chosen.task.text}</p>
  <ul>
    {#each chosen.task.goals as g (g)}<li>{g}</li>{/each}
  </ul>
  <Scale task={chosen.task} points={now?.points ?? null} />
  <Pick
    name="Co-pilot"
    value={levelOf(help) as HelpLevel}
    options={levels}
    tip="Each level has medals of its own"
    onpick={(id) => onhelp({ ...HELP[id] })}
  />
</section>
<div class="sum">
  <button type="button" class="go" data-first onclick={() => onstart(counts)}>Fly</button>
  <div class="panel what">
    <p><b>{chosen.task.name}</b>{said}</p>
    {#if counts}
      <button type="button" class="plain" onclick={() => onstart(false)}>Practice first</button>
    {/if}
  </div>
</div>

<style>
  .item b {
    display: flex;
    gap: 10px;
    align-items: center;
  }
  .item .line {
    padding-left: 26px;
  }
  .about {
    position: absolute;
    top: 50%;
    right: 40px;
    width: 342px;
    padding: 18px 22px 14px;
    translate: 0 -50%;
  }
  .about h2 {
    margin: 1px 0 7px;
    font-size: 25px;
  }
  .small {
    color: var(--soft);
    font-size: 14.5px;
  }
  ul {
    padding-top: 12px;
    border-top: 1px solid var(--hair);
    margin-top: 14px;
  }
  li {
    position: relative;
    padding-left: 20px;
    margin-top: 5px;
    font-size: 16px;
    line-height: 1.35;
  }
  li::before {
    position: absolute;
    top: 0.45em;
    left: 2px;
    width: 8px;
    height: 8px;
    border: 1.5px solid var(--amber);
    border-radius: 50%;
    content: '';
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
    width: 150px;
    height: 66px;
    font-size: 26px;
  }
  .what {
    display: flex;
    gap: 18px;
    align-items: center;
    padding: 9px 18px 10px;
    border-radius: var(--r-button);
    font-size: 16px;
    line-height: 1.35;
  }
  .what b {
    display: block;
    font-size: 22px;
    font-weight: 600;
    line-height: 1.2;
  }
  .what button {
    padding: 7px 14px 9px;
    border-radius: var(--r-button);
    white-space: nowrap;
  }
  @media (max-width: 1000px) {
    .about {
      top: auto;
      bottom: 122px;
      translate: none;
    }
  }
  @media (max-width: 720px) {
    .about {
      right: 14px;
      left: 14px;
      width: auto;
    }
    .sum {
      right: 14px;
      bottom: 14px;
      left: 14px;
    }
    .go {
      width: 104px;
    }
    .what b {
      font-size: 18px;
    }
  }
</style>
