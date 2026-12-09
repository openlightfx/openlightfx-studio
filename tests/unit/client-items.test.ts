import { afterEach, expect, it, vi } from 'vitest';
import {
  fetchItem,
  fetchItems,
  fetchItemsPage,
  LIBRARY_PAGE_SIZE,
  SourceWorkspaceForbiddenError,
  startSourceWorkspace,
} from '$lib/api/client';

afterEach(() => vi.unstubAllGlobals());

it('distinguishes source-workspace permissions from other preparation failures', async () => {
  vi.stubGlobal('location', { search: '?api_key=unit-test' });
  let status = 403;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://studio.test');
      if (url.pathname === '/OpenLightFX/Studio/Session')
        return Response.json({ accessToken: 'unit-test' });
      return Response.json({ message: 'Disk unavailable' }, { status });
    })
  );
  await expect(startSourceWorkspace('movie-42')).rejects.toBeInstanceOf(
    SourceWorkspaceForbiddenError
  );
  status = 500;
  await expect(startSourceWorkspace('movie-42')).rejects.toThrow('Disk unavailable');
});

it('LIB-001 @unit fetches one Emby item by ID and maps its title', async () => {
  vi.stubGlobal('location', { search: '?api_key=unit-test' });
  const requests: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://studio.test');
      requests.push(url.pathname);
      if (url.pathname === '/OpenLightFX/Studio/Session')
        return Response.json({ accessToken: 'unit-test' });
      return Response.json({ Id: 'movie-42', Name: 'A Known Movie', ProductionYear: 2024 });
    })
  );

  await expect(fetchItem('movie-42')).resolves.toMatchObject({
    itemId: 'movie-42',
    name: 'A Known Movie',
    year: 2024,
  });
  expect(requests).toContain('/emby/Items/movie-42');
  expect(requests).not.toContain('/OpenLightFX/Studio/Items');
});

it('LIB-001 @unit item listing follows every API page', async () => {
  vi.stubGlobal('location', { search: '' });
  const requests: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://studio.test');
      const startIndexParam = url.searchParams.get('startIndex');
      if (startIndexParam !== null) requests.push(startIndexParam);
      const startIndex = Number(startIndexParam);
      const items =
        startIndex === 0
          ? Array.from({ length: 200 }, (_, index) => ({
              itemId: String(index + 1),
              name: `Movie ${index + 1}`,
            }))
          : [{ itemId: '201', name: 'Movie 201' }];
      return Response.json(items);
    })
  );

  const items = await fetchItems('');

  expect(requests).toEqual(['0', '200']);
  expect(items).toHaveLength(201);
  expect(items.at(-1)?.itemId).toBe('201');
});

it('LIB-002 @unit cancelled item listing passes its signal and never requests another page', async () => {
  vi.stubGlobal('location', { search: '' });
  const controller = new AbortController();
  controller.abort();
  const pages: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://studio.test');
      if (!url.searchParams.has('startIndex')) return Response.json({ accessToken: 'unit-test' });
      pages.push(url.searchParams.get('startIndex')!);
      expect(init?.signal).toBe(controller.signal);
      throw controller.signal.reason;
    })
  );
  await expect(fetchItems('old query', controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(pages).toEqual(['0']);
});

it('LIB-001 @unit repeated API pages are deduplicated rather than causing an infinite request loop', async () => {
  vi.stubGlobal('location', { search: '' });
  const pages: string[] = [];
  const rows = Array.from({ length: 200 }, (_, index) => ({
    itemId: String(index),
    name: `Movie ${index}`,
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://studio.test');
      if (url.searchParams.has('startIndex')) pages.push(url.searchParams.get('startIndex')!);
      return Response.json(rows);
    })
  );
  expect(await fetchItems('')).toHaveLength(200);
  expect(pages).toEqual(['0', '200']);
});

it('LIB-001 @unit library pages request 25 movies at a time and report when more remain', async () => {
  vi.stubGlobal('location', { search: '' });
  const requests: { startIndex: string | null; limit: string | null }[] = [];
  const total = 30;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://studio.test');
      const startIndex = Number(url.searchParams.get('startIndex'));
      const limit = Number(url.searchParams.get('limit'));
      requests.push({
        startIndex: url.searchParams.get('startIndex'),
        limit: url.searchParams.get('limit'),
      });
      const rows = Array.from(
        { length: Math.max(0, Math.min(limit, total - startIndex)) },
        (_, i) => ({
          itemId: String(startIndex + i + 1),
          name: `Movie ${startIndex + i + 1}`,
        })
      );
      return Response.json(rows);
    })
  );

  const first = await fetchItemsPage('');
  expect(LIBRARY_PAGE_SIZE).toBe(25);
  expect(first.items).toHaveLength(25);
  expect(first).toMatchObject({ nextIndex: 25, hasMore: true });
  const second = await fetchItemsPage('', first.nextIndex);
  expect(second.items.map((item) => item.itemId)).toEqual(['26', '27', '28', '29', '30']);
  expect(second).toMatchObject({ nextIndex: 30, hasMore: false });
  expect(requests).toEqual([
    { startIndex: '0', limit: '25' },
    { startIndex: '25', limit: '25' },
  ]);
});
