<script lang="ts" generics="T extends string | number | boolean">
  interface Props {
    name: string;
    value: T;
    options: readonly { id: T; name: string }[];
    onpick: (id: T) => void;
    /** What it does, shown while the mouse rests on it. */
    tip?: string;
  }
  let { name, value, options, onpick, tip }: Props = $props();
  const id = $props.id();
  const index = $derived(options.findIndex((o) => o.id === value));
  const by = (d: number) => onpick(options[(index + d + options.length) % options.length]!.id);
</script>

<div class="set" title={tip}>
  <label for={id}>{name}</label>
  <div class="pick">
    <select {id} value={index} onchange={(e) => onpick(options[Number(e.currentTarget.value)]!.id)}>
      {#if index < 0}<option value={-1}>Own mix</option>{/if}
      {#each options as o, k (k)}<option value={k}>{o.name}</option>{/each}
    </select>
    <button type="button" tabindex="-1" aria-hidden="true" onclick={() => by(-1)}><i></i></button>
    <button type="button" tabindex="-1" aria-hidden="true" onclick={() => by(1)}>
      <i class="on"></i>
    </button>
  </div>
</div>

<style>
  .pick {
    display: flex;
    align-items: center;
  }
  select {
    padding: 5px 8px 6px;
    border: 0;
    border-radius: var(--r-item);
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 600;
    text-align: right;
    text-align-last: right;
    appearance: none;
  }
  option {
    background: #17232a;
    color: var(--cream);
    font-weight: 500;
  }
  button {
    display: grid;
    width: 27px;
    height: 34px;
    place-items: center;
    border-radius: var(--r-item);
  }
  button:hover {
    background: var(--field);
  }
  i {
    width: 8px;
    height: 8px;
    border: solid;
    border-width: 0 0 2px 2px;
    margin-left: 4px;
    rotate: 45deg;
  }
  i.on {
    margin: 0 4px 0 0;
    rotate: 225deg;
  }
</style>
