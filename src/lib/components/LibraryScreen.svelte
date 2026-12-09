<script lang="ts">
  import { onMount } from 'svelte';
  import StudioHeader from '$lib/components/layout/StudioHeader.svelte';
  import { fetchItemsPage } from '$lib/api/client';
  import { loadBulbs, loadRooms } from '$lib/api/rooms';
  import type { LibraryItem } from '$lib/api/types';

  type SortOrder = 'title' | 'recent' | 'tracked';
  let items = $state<LibraryItem[]>([]);
  let roomCount = $state<number | null>(null);
  let namedBulbCount = $state<number | null>(null);
  let search = $state('');
  let sort = $state<SortOrder>('title');
  let loading = $state(true);
  let error = $state('');
  let missingPosters = $state<Record<string, boolean>>({});
  let timer: ReturnType<typeof setTimeout>;
  let requestGeneration = 0;
  let searchController: AbortController | undefined;
  let nextIndex = 0;
  let hasMore = $state(false);
  let loadingMore = $state(false);
  let moreError = $state('');
  let moreController: AbortController | undefined;
  let sentinel = $state<HTMLElement | undefined>();

  // Fetch the next page whenever the end of the grid scrolls near the viewport.
  $effect(() => {
    const target = sentinel;
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  });

  const sortedItems = $derived.by(() => {
    const rows = [...items];
    if (sort === 'recent')
      return rows.sort(
        (a, b) => (Date.parse(b.dateAdded ?? '') || 0) - (Date.parse(a.dateAdded ?? '') || 0)
      );
    if (sort === 'tracked')
      return rows.sort(
        (a, b) => (b.trackCount ?? 0) - (a.trackCount ?? 0) || a.name.localeCompare(b.name)
      );
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  });

  onMount(() => {
    const saved = localStorage.getItem('olfx-library-sort');
    if (saved === 'title' || saved === 'recent' || saved === 'tracked') sort = saved;
    void Promise.all([
      loadRooms()
        .then((rooms) => (roomCount = rooms.length))
        .catch(() => (roomCount = null)),
      loadBulbs()
        .then((bulbs) => (namedBulbCount = bulbs.filter((bulb) => bulb.isNamed).length))
        .catch(() => (namedBulbCount = null)),
      searchItems(''),
    ]);
    return () => {
      clearTimeout(timer);
      requestGeneration++;
      searchController?.abort();
      moreController?.abort();
    };
  });

  async function searchItems(query: string) {
    const generation = ++requestGeneration;
    searchController?.abort();
    moreController?.abort();
    searchController = new AbortController();
    loading = true;
    loadingMore = false;
    error = '';
    moreError = '';
    try {
      const page = await fetchItemsPage(query, 0, searchController.signal);
      if (generation !== requestGeneration) return;
      items = page.items;
      nextIndex = page.nextIndex;
      hasMore = page.hasMore;
    } catch (e) {
      if (generation === requestGeneration)
        error = (e as Error).message || 'Studio could not load movies.';
    } finally {
      if (generation === requestGeneration) loading = false;
    }
  }
  async function loadMore() {
    if (!hasMore || loading || loadingMore || moreError) return;
    const generation = requestGeneration;
    moreController = new AbortController();
    loadingMore = true;
    try {
      const page = await fetchItemsPage(search.trim(), nextIndex, moreController.signal);
      if (generation !== requestGeneration) return;
      const seen = new Set(items.map((item) => item.itemId));
      const fresh = page.items.filter((item) => !seen.has(item.itemId));
      items = [...items, ...fresh];
      nextIndex = page.nextIndex;
      // A page of only repeats means the server has nothing new to give.
      hasMore = page.hasMore && fresh.length > 0;
    } catch (e) {
      if (generation === requestGeneration && (e as Error).name !== 'AbortError')
        moreError = (e as Error).message || 'Studio could not load more movies.';
    } finally {
      if (generation === requestGeneration) loadingMore = false;
    }
  }
  function retryMore() {
    moreError = '';
    void loadMore();
  }
  function updateSearch(value: string) {
    search = value;
    clearTimeout(timer);
    requestGeneration++;
    searchController?.abort();
    loading = true;
    error = '';
    timer = setTimeout(() => void searchItems(value.trim()), 250);
  }
  function updateSort(value: string) {
    sort = value as SortOrder;
    localStorage.setItem('olfx-library-sort', sort);
  }
  function trackBadge(item: LibraryItem) {
    const count = item.trackCount ?? 0;
    if (count === 0) return 'No track';
    const label = `${count} ${count === 1 ? 'track' : 'tracks'}`;
    return item.hasActiveTrack
      ? `${label} · ${count > 1 ? '1 plays in Emby' : 'Plays in Emby'}`
      : label;
  }
</script>

<svelte:head><title>Library · OpenLightFX Studio</title></svelte:head>
<div class="library-app studio-page">
  <StudioHeader current="library" />
  {#if roomCount === 0}<p class="no-room">
      No room set up. You can still write tracks.
      {#if namedBulbCount === 0}<a href="#/bulbs">Find and name bulbs</a>{:else}<a href="#/rooms"
          >Set up a room</a
        >{/if}
    </p>{/if}
  <main>
    <section class="page-intro">
      <p class="eyebrow">From your Emby server</p>
      <h1>Movie library</h1>
      <p>Pick a movie, any movie lolol</p>
    </section>
    <div class="toolbar">
      <label
        >Search <input
          type="search"
          value={search}
          oninput={(e) => updateSearch(e.currentTarget.value)}
          placeholder="Search movies"
        /></label
      >
      <label
        >Sort <select
          aria-label="Sort"
          value={sort}
          onchange={(e) => updateSort(e.currentTarget.value)}
        >
          <option value="title">Title A–Z</option><option value="recent">Recently added</option
          ><option value="tracked">Has a track first</option>
        </select></label
      >
    </div>
    {#if error}<p role="alert" class="error">
        Studio can't reach the OpenLightFX plugin. {error}
        <button onclick={() => void searchItems(search.trim())}>Retry</button>
      </p>
    {:else if loading}
      <div class="loading-state" role="status" aria-label="Loading movies">
        <p class="loading-label">Loading movies…</p>
        <div class="grid" aria-hidden="true">
          {#each Array(8) as _}<div class="placeholder"></div>{/each}
        </div>
      </div>
    {:else if items.length === 0}
      {#if search.trim()}<p class="empty">
          No movies match "{search}". Check the spelling or clear the search.
          <button onclick={() => updateSearch('')}>Clear search</button>
        </p>
      {:else}<p class="empty">
          Emby has no movies yet. Add a movie library in Emby, then come back.
        </p>{/if}
    {:else}
      <div class="grid" aria-label="Movies">
        {#each sortedItems as item (item.itemId)}
          <a
            class="movie"
            href={'#/movie/' + encodeURIComponent(item.itemId)}
            onclick={() => sessionStorage.setItem('olfx-selected-movie', JSON.stringify(item))}
            aria-label={`${item.name}${item.year ? `, ${item.year}` : ''}`}
          >
            {#if item.posterUrl && !missingPosters[item.itemId]}<img
                src={item.posterUrl}
                alt=""
                onerror={() => (missingPosters[item.itemId] = true)}
              />
            {:else}<div class="poster-fallback" aria-hidden="true">{item.name}</div>{/if}
            <span class="title">{item.name}</span><span class="year"
              >{item.year || 'Year unknown'}</span
            >
            <span class="badge" class:active={item.hasActiveTrack}>{trackBadge(item)}</span>
          </a>
        {/each}
      </div>
      {#if moreError}<p role="alert" class="error more">
          Couldn't load more movies. {moreError}
          <button onclick={retryMore}>Retry</button>
        </p>
      {:else if hasMore}
        <div class="more" bind:this={sentinel}>
          {#if loadingMore}<p role="status">Loading more movies…</p>{:else}<button
              onclick={() => void loadMore()}>Load more movies</button
            >{/if}
        </div>
      {/if}
    {/if}
  </main>
</div>

<style>
  .no-room {
    margin: var(--space-6) var(--page-gutter) 0;
  }
  .no-room a {
    margin-left: var(--space-2);
  }
  main {
    max-width: 1800px;
    margin: 0 auto;
    padding: var(--space-10) var(--page-gutter);
  }
  .toolbar {
    display: flex;
    align-items: end;
    gap: 16px;
    margin-bottom: var(--space-8);
    padding-bottom: var(--space-6);
    border-bottom: 1px solid var(--border);
  }
  .toolbar label {
    display: grid;
    gap: var(--space-2);
    color: var(--text-muted);
    font-size: 12px;
  }
  input {
    width: min(360px, 100%);
  }
  input,
  select {
    font-size: 14px;
  }
  .toolbar label:first-child {
    flex: 1;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
    gap: var(--space-8) var(--space-6);
  }
  .movie {
    display: flex;
    flex-direction: column;
    gap: 6px;
    color: var(--text);
    text-decoration: none;
    min-width: 0;
  }
  .movie img,
  .poster-fallback,
  .placeholder {
    width: 100%;
    aspect-ratio: 2/3;
    object-fit: cover;
    background: var(--surface2);
    border-radius: var(--radius);
    transition:
      box-shadow var(--transition),
      filter var(--transition);
  }
  .poster-fallback {
    display: grid;
    place-items: center;
    text-align: center;
    padding: 12px;
    box-sizing: border-box;
    font-size: 18px;
    font-weight: 600;
  }
  .loading-label {
    margin: 0 0 12px;
    color: var(--text-muted);
  }
  .placeholder {
    background: linear-gradient(
      100deg,
      var(--surface2) 30%,
      var(--surface3) 45%,
      var(--surface2) 60%
    );
    background-size: 200% 100%;
    animation: poster-shimmer 1.4s ease-in-out infinite;
  }
  @keyframes poster-shimmer {
    to {
      background-position-x: -200%;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .placeholder {
      animation: none;
    }
  }
  .title {
    margin-top: var(--space-2);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .year {
    font-size: 12px;
    color: var(--text-muted);
  }
  .badge {
    align-self: flex-start;
    border-radius: var(--radius-sm);
    padding: 3px 8px;
    background: var(--surface2);
    font-size: 11px;
    color: var(--text-muted);
  }
  .badge.active {
    color: var(--accent-text);
    background: var(--accent-soft);
  }
  .movie:hover img,
  .movie:hover .poster-fallback {
    box-shadow: 0 0 0 2px var(--accent);
    filter: brightness(1.08);
  }
  .movie:focus-visible {
    outline: 2px solid var(--accent2);
    outline-offset: 3px;
  }
  .empty,
  .error {
    margin: 30px 0;
    color: var(--text-muted);
  }
  .error {
    color: var(--danger);
    background: var(--danger-soft);
    padding: var(--space-5);
    border-radius: var(--radius);
  }
  .empty {
    padding: var(--space-12);
    text-align: center;
    background: var(--surface);
    border-radius: var(--radius-lg);
  }
  .error button,
  .empty button {
    margin-left: var(--space-3);
  }
  @media (max-width: 600px) {
    main {
      padding: 14px;
    }
    .toolbar {
      align-items: stretch;
      flex-direction: column;
    }
    .toolbar input,
    .toolbar select {
      width: 100%;
      box-sizing: border-box;
    }
    .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .more {
    display: flex;
    justify-content: center;
    margin-top: var(--space-8);
    color: var(--text-muted);
  }
</style>
