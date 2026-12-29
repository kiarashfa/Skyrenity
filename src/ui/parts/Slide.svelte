<script lang="ts">
  interface Props {
    name: string;
    value: number;
    min?: number;
    max?: number;
    step?: number;
    show?: (v: number) => string;
    onslide: (v: number) => void;
    /** The hand has let go. */
    ondone?: () => void;
    tip?: string;
    /** Name for screen readers when the short one is not enough. */
    label?: string;
    disabled?: boolean;
  }
  let {
    name,
    value,
    min = 0,
    max = 1,
    step = 0.05,
    show = (v) => `${Math.round(v * 100)}%`,
    onslide,
    ondone,
    tip,
    label,
    disabled = false,
  }: Props = $props();
</script>

<label class="set" title={tip}>
  <span>{name}</span>
  <span class="slide">
    <input
      type="range"
      {min}
      {max}
      {step}
      {value}
      {disabled}
      aria-label={label ?? name}
      aria-valuetext={show(value)}
      style:--part={`${((value - min) / (max - min)) * 100}%`}
      oninput={(e) => onslide(Number(e.currentTarget.value))}
      onchange={() => ondone?.()}
    />
    <output>{show(value)}</output>
  </span>
</label>
