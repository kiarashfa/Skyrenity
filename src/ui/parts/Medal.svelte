<script lang="ts">
  import type { Medal } from '../../game/challenge.ts';

  let { medal, size = 16 }: { medal: Medal | null; size?: number } = $props();
  const NAMES = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold' };
</script>

<i
  class={['medal', medal ?? 'none']}
  style:--size={`${size}px`}
  role="img"
  aria-label={medal ? NAMES[medal] : 'No medal yet'}
></i>

<style>
  .medal {
    display: inline-block;
    width: var(--size);
    height: var(--size);
    flex: none;
    border-radius: 50%;
    background: var(--c);
    box-shadow: inset 0 0 0 calc(var(--size) * 0.14) rgb(0 0 0 / 0.16);
  }
  .none {
    border: 1.5px solid currentcolor;
    background: none;
    box-shadow: none;
    opacity: 0.45;
  }
  .bronze {
    --c: #d08e5b;
  }
  .silver {
    --c: #cfd6db;
  }
  .gold {
    --c: #ffcf57;
  }
</style>
