<script lang="ts">
  // One stroke-based icon vocabulary for Studio chrome, rendered with Lucide icons
  // (@lucide/svelte, ISC license; see THIRD_PARTY_NOTICES.md). Lighting colors remain content.
  import type { Component } from 'svelte';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import Bookmark from '@lucide/svelte/icons/bookmark';
  import Check from '@lucide/svelte/icons/check';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import CircleQuestionMark from '@lucide/svelte/icons/circle-question-mark';
  import Clapperboard from '@lucide/svelte/icons/clapperboard';
  import Diamond from '@lucide/svelte/icons/diamond';
  import DoorOpen from '@lucide/svelte/icons/door-open';
  import Film from '@lucide/svelte/icons/film';
  import Library from '@lucide/svelte/icons/library';
  import Lightbulb from '@lucide/svelte/icons/lightbulb';
  import Maximize from '@lucide/svelte/icons/maximize';
  import Monitor from '@lucide/svelte/icons/monitor';
  import Pause from '@lucide/svelte/icons/pause';
  import Play from '@lucide/svelte/icons/play';
  import Plus from '@lucide/svelte/icons/plus';
  import Redo from '@lucide/svelte/icons/redo';
  import RotateCcwClock from '@lucide/svelte/icons/rotate-ccw-clock';
  import RotateCwClock from '@lucide/svelte/icons/rotate-cw-clock';
  import Save from '@lucide/svelte/icons/save';
  import Scan from '@lucide/svelte/icons/scan';
  import Search from '@lucide/svelte/icons/search';
  import Undo from '@lucide/svelte/icons/undo';
  import X from '@lucide/svelte/icons/x';

  type LucideComponent = Component<Record<string, unknown>>;
  type IconSpec = {
    icon: LucideComponent;
    /** Direction chevron shown beside the icon: before it (left) or after it (right). */
    direction?: 'left' | 'right';
  };

  let { name, size = 20 }: { name: string; size?: number } = $props();

  const icons: Record<string, IconSpec> = {
    bulb: { icon: Lightbulb },
    room: { icon: DoorOpen },
    library: { icon: Library },
    help: { icon: CircleQuestionMark },
    search: { icon: Search },
    plus: { icon: Plus },
    arrow: { icon: ArrowRight },
    back: { icon: ArrowLeft },
    play: { icon: Play },
    pause: { icon: Pause },
    undo: { icon: Undo },
    redo: { icon: Redo },
    save: { icon: Save },
    check: { icon: Check },
    screen: { icon: Monitor },
    'fit-movie': { icon: Maximize },
    'fit-selection': { icon: Scan },
    'fit-frame': { icon: Film },
    close: { icon: X },
    // Transport pairs: type icon plus a direction chevron on the outside.
    'skip-back-5': { icon: RotateCcwClock },
    'skip-forward-5': { icon: RotateCwClock },
    'chapter-prev': { icon: Bookmark, direction: 'left' },
    'chapter-next': { icon: Bookmark, direction: 'right' },
    'scene-prev': { icon: Clapperboard, direction: 'left' },
    'scene-next': { icon: Clapperboard, direction: 'right' },
    'key-prev': { icon: Diamond, direction: 'left' },
    'key-next': { icon: Diamond, direction: 'right' },
    'frame-prev': { icon: Film, direction: 'left' },
    'frame-next': { icon: Film, direction: 'right' },
  };

  const STROKE = 1.7;
  const spec = $derived(icons[name] ?? icons.bulb);
  const paired = $derived(Boolean(spec.direction));
  // Pairs are wider: a small chevron plus the type icon.
  const width = $derived(paired ? Math.round(size * 1.55) : size);
  const typeSize = $derived(size);
  const chevronSize = $derived(Math.round(size * 0.62));
  const a11y = { 'aria-hidden': 'true', focusable: 'false' } as const;
</script>

<span
  class="studio-icon"
  class:paired
  style={`width:${width}px;height:${size}px`}
  aria-hidden="true"
>
  {#if spec.direction === 'left'}
    <ChevronLeft size={chevronSize} strokeWidth={STROKE * 1.6} {...a11y} />
  {/if}
  <spec.icon size={typeSize} strokeWidth={STROKE} {...a11y} />
  {#if spec.direction === 'right'}
    <ChevronRight size={chevronSize} strokeWidth={STROKE * 1.6} {...a11y} />
  {/if}
</span>

<style>
  .studio-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    vertical-align: middle;
  }
  .studio-icon :global(svg) {
    display: block;
    flex: none;
  }
  .studio-icon.paired {
    margin-inline: -4px;
  }
</style>
