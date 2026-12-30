<script lang="ts">
  import { spotOf } from '../app/flight-plan.ts';
  import { LESSONS, SCHOOL } from '../data/lessons.ts';
  import type { Lesson } from '../game/lesson.ts';
  import type { IconName } from './parts/Icon.svelte';
  import Rail from './parts/Rail.svelte';

  interface Props {
    lesson: Lesson;
    /** Names of the lessons that were passed. */
    passed: ReadonlySet<string>;
    onpick: (l: Lesson) => void;
    onstart: () => void;
    /** Opens the drawing of the lesson, when it has one. */
    ondrawing: (() => void) | null;
    /** To the home page. */
    onhome: () => void;
  }
  let { lesson, passed, onpick, onstart, ondrawing, onhome }: Props = $props();

  const PARTS = SCHOOL.map(({ id, name, icon }) => ({ id, name, icon: icon as IconName }));
  const block = $derived(SCHOOL.find((b) => b.lessons.includes(lesson))!);
  const number = (l: Lesson) => LESSONS.indexOf(l) + 1;
  const next = $derived(LESSONS.find((l) => !passed.has(l.id)));
  const count = $derived(LESSONS.filter((l) => passed.has(l.id)).length);
  function open(id: string) {
    const { lessons } = SCHOOL.find((b) => b.id === id)!;
    onpick(lessons.find((l) => !passed.has(l.id)) ?? lessons[0]!);
  }
</script>

<h1 class="sr-only">Flight School</h1>
<Rail label="Parts of the school" parts={PARTS} open={block.id} onopen={open} {onhome} />
<section class="drawer panel" aria-label={block.name}>
  <h2>{block.name}</h2>
  {#each block.lessons as l (l.id)}
    <button type="button" class="item" aria-pressed={l === lesson} onclick={() => onpick(l)}>
      <b><i>{number(l)}</i>{l.name}</b>
      <span class="side">
        {passed.has(l.id) ? 'Passed' : l === next ? 'Next' : `${l.minutes} min`}
      </span>
    </button>
  {/each}
</section>
<section class="about panel" aria-label={lesson.name}>
  <p class="small">
    Lesson {number(lesson)}, about {lesson.minutes} minutes, {spotOf(lesson.from)?.name}
  </p>
  <h2>{lesson.name}</h2>
  <p>{lesson.text}</p>
  <ul>
    {#each lesson.goals as g (g)}<li class={[passed.has(lesson.id) && 'done']}>{g}</li>{/each}
  </ul>
  {#if ondrawing}
    <button type="button" class="plain draw" onclick={ondrawing}>See the drawing</button>
  {/if}
</section>
<div class="sum">
  <button type="button" class="go" data-first onclick={onstart}>Start</button>
  <p class="panel">
    <b>Lesson {number(lesson)}: {lesson.name}</b>{count} of {LESSONS.length} passed
  </p>
</div>

<style>
  .item i {
    display: inline-block;
    width: 1.75em;
    font-style: normal;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    opacity: 0.7;
  }
  .about {
    position: absolute;
    top: 50%;
    right: 40px;
    width: 332px;
    padding: 18px 22px 21px;
    translate: 0 -50%;
  }
  .draw {
    padding: 6px 14px 8px;
    margin-top: 15px;
    border-radius: var(--r-button);
    font-size: 16px;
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
  li.done::before {
    border-color: var(--good);
    background: var(--good);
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
    .sum b {
      font-size: 18px;
    }
  }
</style>
