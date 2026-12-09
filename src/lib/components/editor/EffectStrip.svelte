<script lang="ts">
  import {
    EFFECT_PRESETS,
    renderEffect,
    sampleEffectAt,
    type Channel,
    type EffectType,
  } from '$lib/domain';
  import type { StudioSession } from '$lib/studio/session.svelte';

  let { session } = $props<{ session: StudioSession }>();
  let open = $state(false);
  const targetName = $derived(
    session.channels.find((channel: Channel) => channel.id === session.activeChannelId)
      ?.displayName ??
      session.channels[0]?.displayName ??
      'a lane'
  );

  function colors(type: EffectType): string[] {
    const preset = EFFECT_PRESETS.find((item) => item.type === type)!;
    const commands = renderEffect({
      effectType: type,
      durationMs: Math.min(preset.defaultDurationMs, 2000),
      intensity: preset.defaultIntensity,
      primaryColor: preset.primaryColor,
      secondaryColor: preset.secondaryColor,
      params: preset.params,
      requiredCapability: preset.requiredCapability,
      fallbackColor: preset.fallbackColor,
      fallbackBrightness: preset.fallbackBrightness,
    });
    const span = Math.max(1, commands.at(-1)?.offsetMs ?? preset.defaultDurationMs);
    return [0, 0.35, 0.7].map((fraction) => {
      const sample = sampleEffectAt(commands, fraction * span);
      return sample ? `rgb(${sample.r}, ${sample.g}, ${sample.b})` : 'transparent';
    });
  }
</script>

<aside class="effects-drawer" class:open aria-label="Effects">
  <button
    type="button"
    class="effects-tab"
    aria-expanded={open}
    aria-controls="effects-drawer-panel"
    title={open ? 'Hide effects' : 'Show effects'}
    onclick={() => (open = !open)}>Effects</button
  >
  <div id="effects-drawer-panel" class="effects-panel" hidden={!open}>
    <p class="effect-hint">
      Click an effect to add it at the playhead on {targetName}. Drag it onto a lane to choose the
      place and time. Shift-click adds it on every lane.
    </p>
    {#each EFFECT_PRESETS as preset (preset.type)}
      {@const swatch = colors(preset.type)}
      <button
        type="button"
        class="effect-chip"
        draggable="true"
        title={`Click to add ${preset.name} at the playhead on ${targetName}. Drag onto a lane to place it. Shift-click adds it on every lane.`}
        aria-label={`Add ${preset.name} effect`}
        onclick={(event) => session.addEffect(preset.type, { allChannels: event.shiftKey })}
        ondragstart={(event) => {
          event.dataTransfer?.setData('application/x-openlightfx-effect', preset.type);
          event.dataTransfer?.setData('text/plain', preset.name);
        }}
      >
        <span class="preview" aria-hidden="true">
          {#each swatch as color, index (index)}
            <i style={`background:${color}`}></i>
          {/each}
        </span>
        <span>{preset.name}</span>
      </button>
    {/each}
  </div>
</aside>

<style>
  .effects-drawer {
    display: flex;
    flex: 0 0 auto;
    min-height: 0;
    min-width: 0;
    border-left: 1px solid var(--border);
    background: var(--surface);
  }
  .effects-tab {
    flex: 0 0 32px;
    width: 32px;
    margin: 0;
    padding: 12px 0;
    border: 0;
    border-radius: 0;
    writing-mode: vertical-rl;
    background: transparent;
    color: var(--text-muted);
    font-size: 11px;
    font-weight: 650;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .effects-tab:hover {
    color: var(--text);
    background: var(--surface2);
  }
  .effects-drawer.open .effects-tab {
    color: var(--text);
  }
  .effects-panel {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 220px;
    min-height: 0;
    overflow: auto;
    padding: 8px;
  }
  .effects-panel[hidden] {
    display: none;
  }
  .effect-hint {
    margin: 0;
    color: var(--text-muted);
    font-size: 11px;
    line-height: 1.35;
  }
  .effect-chip {
    display: grid;
    grid-template-columns: 36px minmax(0, 1fr);
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 32px;
    padding: 4px 8px;
    color: var(--text);
    background: var(--surface2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: 12px;
    text-align: left;
  }
  .effect-chip:hover {
    border-color: var(--accent);
  }
  .preview {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    height: 8px;
    overflow: hidden;
    border-radius: 99px;
  }
  .preview i {
    display: block;
  }
</style>
