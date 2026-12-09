<script lang="ts">
  import '../app.css';
  import NotificationRegion from '$lib/components/shared/NotificationRegion.svelte';

  let { children } = $props();
</script>

{@render children()}
<NotificationRegion />
