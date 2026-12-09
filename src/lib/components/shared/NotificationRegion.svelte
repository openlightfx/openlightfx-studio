<script lang="ts">
  // The single place Studio shows messages: bottom-right, mounted once at the app root.
  import StudioIcon from '$lib/components/shared/StudioIcon.svelte';
  import { notifications } from '$lib/stores/notifications.svelte';

  const notices = $derived(notifications.notices);
  const latestTransientId = $derived(notices.findLast((notice) => !notice.persistent)?.id);
</script>

{#if notices.length}
  <div class="notices" role="region" aria-label="Notifications">
    {#each notices as notice (notice.id)}
      {@const named =
        notice.label ?? (notice.id === latestTransientId ? 'Studio feedback' : undefined)}
      {@const live =
        notice.role === 'alert' ||
        notice.label ||
        notice.persistent ||
        notice.id === latestTransientId}
      <div class="notice" class:error={notice.error} data-kind={notice.kind}>
        <div
          class="notice-body"
          role={live ? notice.role : undefined}
          aria-label={live ? named : undefined}
        >
          <p>{notice.message}</p>
          {#if notice.progress !== undefined}
            <progress
              max="100"
              value={notice.progress}
              aria-label={notice.label ? `${notice.label} bar` : 'Progress'}
            ></progress>
          {/if}
          {#if notice.actions.length}
            <div class="notice-actions">
              {#each notice.actions as action (action.label)}
                {#if action.href}<a
                    href={action.href}
                    title={action.title}
                    onclick={(event) => {
                      if (!action.onclick) return;
                      event.preventDefault();
                      action.onclick();
                    }}>{action.label}</a
                  >{:else}<button
                    type="button"
                    disabled={action.disabled}
                    title={action.title}
                    onclick={() => action.onclick?.()}>{action.label}</button
                  >{/if}
              {/each}
            </div>
          {/if}
        </div>
        {#if notice.dismissible}<button
            type="button"
            class="notice-close"
            aria-label="Dismiss notification"
            onclick={() => notifications.close(notice)}
            ><StudioIcon name="close" size={14} /></button
          >{/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  .notices {
    position: fixed;
    z-index: 200;
    right: 16px;
    bottom: 16px;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
    max-width: min(420px, calc(100vw - 32px));
    pointer-events: none;
  }
  .notice {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 10px 10px 10px 14px;
    color: var(--text);
    font-size: 13px;
    line-height: 1.4;
    border: 1px solid var(--border-strong);
    border-left: 3px solid var(--accent);
    border-radius: var(--radius-sm);
    background: var(--surface2);
    box-shadow: var(--shadow-popover);
    pointer-events: auto;
    animation: notice-in 160ms ease-out;
  }
  .notice.error {
    border-left-color: var(--danger);
  }
  .notice[data-kind='warning'] {
    border-left-color: var(--warning);
  }
  .notice[data-kind='success'] {
    border-left-color: var(--success);
  }
  .notice-body {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 6px;
  }
  .notice p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .notice progress {
    width: 100%;
  }
  .notice-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .notice-close {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    color: var(--text-muted);
    border: 0;
    background: transparent;
  }
  @keyframes notice-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .notice {
      animation: none;
    }
  }
</style>
