<script lang="ts" module>
  const PATHS = {
    from: 'M4 21h16M20 9c.5 1.4-.3 2.5-1.6 3L7 15.5 2.8 10.8l1.8-.6 2.7 2 4.2-1.3-4.7-6 2.3-.7 7 5.3 4-1.3c.6-.2 0 0 .9.8z',
    to: 'M4 21h16M5 5l1.8.5 1.4 3 4.3 1.2-1.5-7.5 2.3.6 3.6 8 4 1.1c1.3.4 1.9 1.5 1.6 2.9-.2.7-.9 1-1.6.8L5.8 12z',
    craft:
      'M12 2.5c.9 0 1.3 1.3 1.3 3v3.2l8.2 3v2l-8.2-1.2-.4 5 2.6 1.5v1.7L12 20l-3.5.7V19l2.6-1.5-.4-5L2.5 13.7v-2l8.2-3V5.5c0-1.7.4-3 1.3-3z',
    sky: 'M7 18.5a4.3 4.3 0 0 1-.4-8.6A5.8 5.8 0 0 1 17.7 11a3.8 3.8 0 0 1-.4 7.5z',
    help: 'M12 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0M2.5 20c0-4 2.5-6.5 6-6.5s6 2.5 6 6.5M16.5 5.2a3.5 3.5 0 0 1 0 5.7M18.5 14c2 .9 3 3 3 6',
    find: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0M15.5 15.5 21 21',
    eye: 'M2 12c3-5 6.5-7 10-7s7 2 10 7c-3 5-6.5 7-10 7s-7-2-10-7M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    sound: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
    keys: 'M4.5 6h15A1.5 1.5 0 0 1 21 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9A1.5 1.5 0 0 1 4.5 6M7 10h.1M10.3 10h.1M13.7 10h.1M17 10h.1M8 14h8',
    dial: 'M4 17a9 9 0 1 1 16 0M12 14l4-5M9 20h6',
    keep: 'M12 4v11M7.5 11 12 15.5 16.5 11M4 20h16',
  } as const;
  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name, size = 26 }: { name: IconName; size?: number } = $props();
</script>

<svg
  viewBox="0 0 24 24"
  width={size}
  height={size}
  fill="none"
  stroke="currentColor"
  stroke-width="1.6"
  stroke-linejoin="round"
  stroke-linecap="round"
  aria-hidden="true"
>
  <path d={PATHS[name]} />
</svg>
