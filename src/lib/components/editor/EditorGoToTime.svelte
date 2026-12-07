<script lang="ts">
  import { formatElapsedTime, parseElapsedTime } from '$lib/domain';
  import type { StudioSession } from '$lib/studio/session.svelte';

  let { session } = $props<{ session: StudioSession }>();
  let timeDraft = $state('00:00:00.000');
  let timeError = $state('');
  let timeInput = $state<HTMLInputElement>();
  const duration = $derived(Math.max(session.durationMs(), 1));

  function commitTime() {
    const parsed = parseElapsedTime(timeDraft);
    if (parsed == null || parsed > duration) {
      timeError = `Enter a time as hh:mm:ss.mmm from 00:00:00.000 through ${formatElapsedTime(duration)}.`;
      return;
    }
    timeError = '';
    session.seek(parsed);
    session.revealNavigationPosition(parsed);
    timeDraft = formatElapsedTime(parsed);
  }

  $effect(() => {
    const position = Math.round(session.playheadMs);
    if (document.activeElement !== timeInput && !timeError) timeDraft = formatElapsedTime(position);
  });
</script>

<label class="goto-time">
  Go to time
  <input
    bind:this={timeInput}
    aria-label="Go to time"
    placeholder="hh:mm:ss.mmm"
    aria-invalid={Boolean(timeError)}
    aria-describedby="goto-time-error"
    title="Jump the playhead. Use hours, minutes, seconds, and milliseconds, such as 00:00:54.344."
    bind:value={timeDraft}
    onkeydown={(event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commitTime();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        timeError = '';
        timeDraft = formatElapsedTime(Math.round(session.playheadMs));
      }
    }}
  />
</label>
<span id="goto-time-error">
  {#if timeError}<span class="time-error" role="alert">{timeError}</span>{/if}
</span>

<style>
  .goto-time {
    display: flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }
  .goto-time input {
    width: 11rem;
    min-width: 0;
    font-family: var(--font-mono);
  }
  .time-error {
    display: block;
    max-width: min(280px, 100%);
    overflow-wrap: anywhere;
    color: var(--danger);
    font-size: 12px;
  }
  .goto-time input[aria-invalid='true'] {
    border-color: var(--danger);
  }
</style>
