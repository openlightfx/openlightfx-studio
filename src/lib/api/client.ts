import { libraryItemFromApi } from './items';
import { parseProjectSidecar } from '$lib/domain/save';
import {
  emptySceneCuts,
  parseSceneCutJob,
  parseSceneCuts,
  type SceneCutJob,
  type SceneCuts,
} from '$lib/domain/scene-cuts';
import type { ProjectSidecar } from '$lib/domain/types';
import type {
  Bulb,
  LibraryItem,
  MediaInfo,
  ProxyInfo,
  StudioSettings,
  TrackSummary,
  GenerationOptions,
  GenerationJob,
} from './types';

export type {
  Bulb,
  LibraryItem,
  MediaInfo,
  StudioSettings,
  TrackSummary,
  GenerationOptions,
  GenerationJob,
  SceneCuts,
  SceneCutJob,
};

/**
 * Scene-cut routes from openlightfx-emby#15.
 * GET document is any signed-in user. POST start, GET job, and marker edits are Admin.
 * The plugin's scene-cut document is the only store of a movie's scene markers (detected and
 * manual). Marker edits return the updated document.
 */
export const SCENE_CUT_ROUTES = {
  document: (itemId: string) => `/OpenLightFX/Studio/Items/${encodeURIComponent(itemId)}/SceneCuts`,
  start: (itemId: string) => `/OpenLightFX/Studio/Items/${encodeURIComponent(itemId)}/SceneCuts`,
  job: (jobId: string) => `/OpenLightFX/Studio/SceneCuts/${encodeURIComponent(jobId)}`,
  markers: (itemId: string) =>
    `/OpenLightFX/Studio/Items/${encodeURIComponent(itemId)}/SceneCuts/Markers`,
  marker: (itemId: string, markerId: string) =>
    `/OpenLightFX/Studio/Items/${encodeURIComponent(itemId)}/SceneCuts/Markers/${encodeURIComponent(markerId)}`,
} as const;

export interface SourceWorkspaceProgress {
  required: boolean;
  state: 'copying' | 'ready' | 'failed' | 'released';
  error: string;
  copiedBytes: number;
  totalBytes: number;
  progressPercent: number;
}

const sourceWorkspaceRoute = (itemId: string) =>
  `/OpenLightFX/Studio/Items/${encodeURIComponent(itemId)}/SourceWorkspace`;

export class SourceWorkspaceForbiddenError extends Error {
  constructor() {
    super('Only an Emby administrator can prepare the source workspace');
    this.name = 'SourceWorkspaceForbiddenError';
  }
}

export async function startSourceWorkspace(itemId: string): Promise<SourceWorkspaceProgress> {
  const response = await send(sourceWorkspaceRoute(itemId), { method: 'POST' });
  if (response.status === 403) throw new SourceWorkspaceForbiddenError();
  if (!response.ok) throw new Error(await responseMessage(response, 'Could not prepare the movie'));
  return response.json();
}

export async function fetchSourceWorkspace(
  itemId: string,
  signal?: AbortSignal
): Promise<SourceWorkspaceProgress> {
  const response = await send(sourceWorkspaceRoute(itemId), { signal });
  if (!response.ok)
    throw new Error(await responseMessage(response, 'Could not read copy progress'));
  return response.json();
}

export function releaseSourceWorkspace(itemId: string, keepalive = false): Promise<Response> {
  return send(sourceWorkspaceRoute(itemId), { method: 'DELETE', keepalive });
}

export class SceneCutForbiddenError extends Error {
  readonly status = 403;
  constructor() {
    super('Admin is required to detect scenes');
    this.name = 'SceneCutForbiddenError';
  }
}

export class SceneCutAlreadyRunningError extends Error {
  readonly status = 409;
  constructor() {
    super('Scene detection is already running');
    this.name = 'SceneCutAlreadyRunningError';
  }
}

/** A copy whose buffer is a plain ArrayBuffer, which fetch and Blob accept. */
export function bytesAsBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

interface EmbyStoredUser {
  UserId?: string;
  AccessToken?: string;
}

interface EmbyStoredServer {
  UserId?: string;
  Id?: string;
  ServerId?: string;
  ManualAddress?: string;
  LocalAddress?: string;
  RemoteAddress?: string;
  Users?: EmbyStoredUser[];
}

interface EmbyStoredCredentials {
  Servers?: EmbyStoredServer[];
}

function embyTokenFromSession(): string | null {
  if (typeof window === 'undefined') return null;

  // When Studio is opened from Emby, use its active API client if the Web app exposes it.
  const apiClient = (window as Window & { ApiClient?: { accessToken?: () => string } }).ApiClient;
  const activeToken = apiClient?.accessToken?.();
  if (activeToken) return activeToken;

  // Emby Web 4.9 stores signed-in server credentials under this key. Studio shares the
  // server origin, so it can select only the credential for the Emby instance serving it.
  try {
    const stored = window.localStorage.getItem('servercredentials3');
    if (!stored) return null;
    const credentials = JSON.parse(stored) as EmbyStoredCredentials;
    const currentUrl = new URL(window.location.href);
    const server = (credentials.Servers ?? [])
      .map((candidate) => {
        const matchingAddress = [
          candidate.ManualAddress,
          candidate.LocalAddress,
          candidate.RemoteAddress,
        ]
          .filter((address): address is string => !!address)
          .map((address) => {
            try {
              const url = new URL(address);
              const pathBase = url.pathname.replace(/\/$/, '');
              const pathMatches =
                !pathBase ||
                currentUrl.pathname === pathBase ||
                currentUrl.pathname.startsWith(`${pathBase}/`);
              return url.origin === currentUrl.origin && pathMatches ? pathBase.length : -1;
            } catch {
              return -1;
            }
          })
          .reduce((longest, length) => Math.max(longest, length), -1);
        return { candidate, matchingAddress };
      })
      .filter(({ matchingAddress }) => matchingAddress >= 0)
      .sort((a, b) => b.matchingAddress - a.matchingAddress)[0]?.candidate;
    if (!server?.UserId) return null;
    return server.Users?.find((user) => user.UserId === server.UserId)?.AccessToken ?? null;
  } catch {
    // Storage can be unavailable in private browsing; normal Emby URL-token auth still works.
    return null;
  }
}

export function authHeaders(): Record<string, string> {
  const key = new URLSearchParams(location.search).get('api_key') ?? embyTokenFromSession();
  return key ? { 'X-Emby-Token': key } : {};
}

let studioToken: string | null | undefined;
let studioTokenRequest: Promise<string | null> | null = null;

async function resolveStudioToken(): Promise<string | null> {
  if (studioToken !== undefined) return studioToken;
  if (studioTokenRequest) return studioTokenRequest;

  studioTokenRequest = (async () => {
    const explicitHeaders = authHeaders();
    const requestSession = (headers: Record<string, string>) =>
      fetch('/OpenLightFX/Studio/Session', {
        headers,
        credentials: 'same-origin',
        cache: 'no-store',
      });

    try {
      let response = await requestSession(explicitHeaders);
      if (!response.ok && Object.keys(explicitHeaders).length > 0) {
        // If Emby rotated its login token, the page's HttpOnly ticket may still be valid.
        response = await requestSession({});
      }
      if (response.ok) {
        const body = (await response.json()) as { accessToken?: string };
        if (body.accessToken) return body.accessToken;
      }
    } catch {
      // Older plugin builds may not provide the session exchange route.
    }

    return explicitHeaders['X-Emby-Token'] ?? null;
  })();
  studioToken = await studioTokenRequest;
  studioTokenRequest = null;
  return studioToken;
}

export async function studioAuthHeaders(): Promise<Record<string, string>> {
  const key = await resolveStudioToken();
  return key ? { 'X-Emby-Token': key } : {};
}

export class ProjectSidecarLoadError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly invalid = false
  ) {
    super(message);
    this.name = 'ProjectSidecarLoadError';
  }
}

export async function fetchProjectSidecar(
  itemId: string,
  trackId: string,
  signal?: AbortSignal
): Promise<ProjectSidecar> {
  const query = new URLSearchParams({ itemId });
  const response = await send(
    `/OpenLightFX/Studio/Projects/${encodeURIComponent(trackId)}?${query}`,
    { signal }
  );
  if (response.status === 404)
    return {
      version: 1,
      itemId,
      trackId,
      channelGroups: [],
    };
  if (!response.ok)
    throw new ProjectSidecarLoadError(
      `Project sidecar could not be loaded (${response.status})`,
      response.status
    );
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ProjectSidecarLoadError(
      'Project sidecar response is not valid JSON',
      response.status,
      true
    );
  }
  try {
    // A movie can receive a new Emby item ID after a library rescan or restore.
    // The sidecar is stored beside this movie's track, so preserve it when its
    // track ID matches and rebind its movie ID to the current item on load.
    return parseProjectSidecar(body, { itemId, trackId }, { allowItemIdRebind: true });
  } catch (error) {
    throw new ProjectSidecarLoadError(
      (error as Error).message || 'Project sidecar is invalid',
      response.status,
      true
    );
  }
}

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(path, {
    ...init,
    headers: { ...(await studioAuthHeaders()), ...(init.headers ?? {}) },
  });
}

function embyUserIdFromSession(): string | null {
  if (typeof window === 'undefined') return null;
  const apiClient = window as Window & {
    ApiClient?: { getCurrentUserId?: () => string };
  };
  const currentUserId = apiClient.ApiClient?.getCurrentUserId?.();
  if (currentUserId) return currentUserId;

  try {
    const token = authHeaders()['X-Emby-Token'];
    if (!token) return null;
    const credentials = JSON.parse(
      window.localStorage.getItem('servercredentials3') ?? '{}'
    ) as EmbyStoredCredentials;
    for (const server of credentials.Servers ?? []) {
      const user = server.Users?.find((candidate) => candidate.AccessToken === token);
      if (user?.UserId) return user.UserId;
    }
  } catch {
    // The item endpoint without an explicit user ID remains available as a fallback.
  }
  return null;
}

/** Emby guid, with or without hyphens. The library id is the numeric internal id instead. */
function isItemGuid(value: string): boolean {
  return (
    /^[0-9a-f]{32}$/i.test(value) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function movieFromRecord(raw: unknown, requestedId: string): LibraryItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const type =
    typeof record.Type === 'string'
      ? record.Type
      : typeof record.type === 'string'
        ? record.type
        : '';
  if (type && type !== 'Movie') return null;
  const item = libraryItemFromApi(record);
  if (!item.itemId) return null;
  // A guid link is an older Emby id. The response carries the numeric id the library uses.
  if (item.itemId === requestedId || isItemGuid(requestedId)) return item;
  return null;
}

function movieFromBody(body: unknown, requestedId: string): LibraryItem | null {
  if (Array.isArray(body)) return body.length === 1 ? movieFromRecord(body[0], requestedId) : null;
  if (!body || typeof body !== 'object') return null;
  const record = body as Record<string, unknown>;
  const list = Array.isArray(record.Items)
    ? record.Items
    : Array.isArray(record.items)
      ? record.items
      : null;
  if (list) return list.length === 1 ? movieFromRecord(list[0], requestedId) : null;
  return movieFromRecord(record, requestedId);
}

export async function fetchItem(itemId: string): Promise<LibraryItem | null> {
  if (!itemId) return null;
  const fields = new URLSearchParams({ Fields: 'DateCreated,MediaSources,ProviderIds' });
  const ids = new URLSearchParams({
    Ids: itemId,
    Fields: 'DateCreated,MediaSources,ProviderIds',
    IncludeItemTypes: 'Movie',
    Limit: '1',
  });
  const userId = embyUserIdFromSession();
  const encoded = encodeURIComponent(itemId);
  const paths = [
    ...(userId
      ? [
          `/emby/Users/${encodeURIComponent(userId)}/Items/${encoded}?${fields}`,
          `/emby/Users/${encodeURIComponent(userId)}/Items?${ids}`,
        ]
      : []),
    `/emby/Items/${encoded}?${fields}`,
    `/emby/Items?${ids}`,
    `/OpenLightFX/Studio/Items/${encoded}`,
  ];
  let lastError: Error | null = null;
  for (const path of paths) {
    const response = await send(path);
    if (response.status === 404) continue;
    if (!response.ok) {
      lastError = new Error(`Item ${response.status}`);
      continue;
    }
    const item = movieFromBody(await response.json(), itemId);
    if (item) return item;
    lastError = new Error('Emby returned details for a different movie');
  }
  if (lastError) throw lastError;
  return null;
}

/** Movies per library page; the server returns the most recently added first. */
export const LIBRARY_PAGE_SIZE = 25;

export interface LibraryPage {
  items: LibraryItem[];
  /** Index to request next, counting every row the server returned. */
  nextIndex: number;
  hasMore: boolean;
}

/** One page of the movie library, newest additions first. */
export async function fetchItemsPage(
  search = '',
  startIndex = 0,
  signal?: AbortSignal,
  limit = LIBRARY_PAGE_SIZE
): Promise<LibraryPage> {
  const query = new URLSearchParams({
    search,
    startIndex: String(startIndex),
    limit: String(limit),
  });
  const response = await send(`/OpenLightFX/Studio/Items?${query}`, { signal });
  if (!response.ok) throw new Error(`Items ${response.status}`);
  const body = await response.json();
  const rows = Array.isArray(body) ? body : (body?.Items ?? []);
  const items: LibraryItem[] = rows
    .map((row: Record<string, unknown>) => libraryItemFromApi(row))
    .filter((item: LibraryItem) => item.itemId);
  return { items, nextIndex: startIndex + rows.length, hasMore: rows.length >= limit };
}

export async function fetchItems(search = '', signal?: AbortSignal): Promise<LibraryItem[]> {
  const pageSize = 200;
  const items: LibraryItem[] = [];
  const seen = new Set<string>();
  for (let startIndex = 0; ; startIndex += pageSize) {
    const query = new URLSearchParams({
      search,
      startIndex: String(startIndex),
      limit: String(pageSize),
    });
    const response = await send(`/OpenLightFX/Studio/Items?${query}`, { signal });
    if (!response.ok) throw new Error(`Items ${response.status}`);
    const body = await response.json();
    const rows = Array.isArray(body) ? body : (body?.Items ?? []);
    const page: LibraryItem[] = rows.map((row: Record<string, unknown>) => libraryItemFromApi(row));
    const unseen = page.filter((item) => item.itemId && !seen.has(item.itemId));
    for (const item of unseen) seen.add(item.itemId);
    items.push(...unseen);
    if (page.length < pageSize || unseen.length === 0) return items;
  }
}

export async function restartProxy(itemId: string): Promise<ProxyInfo> {
  const response = await send(`/OpenLightFX/Studio/Items/${encodeURIComponent(itemId)}/Proxy`, {
    method: 'POST',
  });
  if (!response.ok) throw new Error(`Proxy ${response.status}`);
  return response.json();
}

export async function fetchMediaInfo(itemId: string): Promise<MediaInfo> {
  const response = await send(`/OpenLightFX/Studio/Items/${encodeURIComponent(itemId)}/MediaInfo`);
  if (!response.ok) throw new Error(`MediaInfo ${response.status}`);
  return response.json();
}

export async function fetchTracks(itemId: string): Promise<TrackSummary[]> {
  const response = await send(`/OpenLightFX/Studio/Tracks?itemId=${encodeURIComponent(itemId)}`);
  if (!response.ok) throw new Error(`Tracks ${response.status}`);
  return response.json();
}

export async function deleteTrack(trackId: string, itemId: string): Promise<void> {
  const response = await send(
    `/OpenLightFX/Studio/Tracks/${encodeURIComponent(trackId)}?itemId=${encodeURIComponent(itemId)}`,
    { method: 'DELETE' }
  );
  if (response.ok) return;

  let message = `Delete track failed (${response.status})`;
  try {
    const body = (await response.json()) as { message?: string; error?: string };
    message = body.message || body.error || message;
  } catch {
    // Keep the status message for non-JSON errors.
  }
  throw new Error(message);
}

function currentEmbyServer(): { serverId: string; base: string | null } {
  const apiClient = (
    window as Window & {
      ApiClient?: { serverId?: () => string; getServerId?: () => string };
    }
  ).ApiClient;
  let serverId = apiClient?.serverId?.() ?? apiClient?.getServerId?.() ?? '';
  let base: string | null = null;
  try {
    const stored = JSON.parse(
      localStorage.getItem('servercredentials3') ?? '{}'
    ) as EmbyStoredCredentials;
    for (const server of stored.Servers ?? []) {
      for (const address of [server.ManualAddress, server.LocalAddress, server.RemoteAddress]) {
        if (!address) continue;
        try {
          const url = new URL(address);
          const path = url.pathname.replace(/\/$/, '');
          if (
            url.origin !== location.origin ||
            (path && location.pathname !== path && !location.pathname.startsWith(`${path}/`))
          )
            continue;
          if (base === null || path.length > base.length) {
            base = path;
            if (!apiClient?.serverId?.() && !apiClient?.getServerId?.())
              serverId = server.ServerId ?? server.Id ?? '';
          }
        } catch {
          // Ignore malformed stored addresses.
        }
      }
    }
  } catch {
    // The movie link can still use the current Studio path without stored credentials.
  }
  return { serverId, base };
}

/** Link to this movie in the same Emby Web instance, retaining its path base. */
export function embyMovieUrl(itemId: string): string {
  const marker = '/OpenLightFX/studio';
  const index = location.pathname.toLowerCase().indexOf(marker.toLowerCase());
  const fallbackBase = index < 0 ? '' : location.pathname.slice(0, index);
  const server = currentEmbyServer();
  const base = server.base ?? fallbackBase;
  const serverId = server.serverId;
  return `${base}/web/index.html#!/item?id=${encodeURIComponent(itemId)}${serverId ? `&serverId=${encodeURIComponent(serverId)}` : ''}`;
}

export async function setActiveTrack(
  itemId: string,
  trackId: string | null
): Promise<{ trackId: string; embyUrl: string }> {
  const serverId = currentEmbyServer().serverId;
  const response = await send(
    `/OpenLightFX/Studio/Items/${encodeURIComponent(itemId)}/ActiveTrack`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...(trackId === null ? { disabled: true } : { trackId }),
        ...(serverId ? { serverId } : {}),
      }),
    }
  );
  if (!response.ok) {
    if (response.status === 401 || response.status === 403)
      throw new Error('An Emby administrator is required to change the active track.');
    throw new Error(await responseMessage(response, 'Could not change the active track.'));
  }
  return response.json();
}

export async function fetchActiveTrackPath(itemId: string): Promise<string | null> {
  const query = new URLSearchParams({ ItemId: itemId });
  const response = await send(`/OpenLightFX/Tracks/ByItem?${query}`);
  if (!response.ok) throw new Error(`Track selection ${response.status}`);
  const body = (await response.json()) as { globalSelectedTrack?: string | null };
  return body.globalSelectedTrack ?? null;
}

export async function fetchTrackBytes(trackId: string, itemId: string): Promise<Uint8Array> {
  const response = await send(
    `/OpenLightFX/Studio/Tracks/${encodeURIComponent(trackId)}?itemId=${encodeURIComponent(itemId)}`
  );
  if (!response.ok) throw new Error(`Track ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

export async function fetchBulbs(): Promise<Bulb[]> {
  const response = await send('/OpenLightFX/Studio/Bulbs');
  if (!response.ok) throw new Error(`Bulbs ${response.status}`);
  return response.json();
}

export async function fetchSettings(): Promise<StudioSettings> {
  const response = await send('/OpenLightFX/Settings');
  if (!response.ok) throw new Error(`Settings ${response.status}`);
  return response.json();
}

export async function putBytes(
  path: string,
  bytes: Uint8Array,
  extra: Record<string, string> = {}
): Promise<Response> {
  return send(path, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream', ...extra },
    body: bytesAsBuffer(bytes),
  });
}

export async function putJson(path: string, body: unknown): Promise<Response> {
  return send(path, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function postJson(path: string, body: unknown): Promise<Response> {
  return send(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function fetchFrame(
  itemId: string,
  timeMs: number,
  signal?: AbortSignal
): Promise<Response> {
  return send(
    `/OpenLightFX/Studio/Items/${encodeURIComponent(itemId)}/Frame?timeMs=${Math.round(timeMs)}`,
    { signal }
  );
}

export async function startKeyframeGeneration(
  itemId: string,
  options: GenerationOptions
): Promise<GenerationJob> {
  const response = await postJson(
    `/OpenLightFX/Studio/Items/${encodeURIComponent(itemId)}/Generate`,
    options
  );
  if (!response.ok) throw new Error(await responseMessage(response, 'Could not start generation'));
  return response.json();
}

export async function fetchSceneCuts(itemId: string, signal?: AbortSignal): Promise<SceneCuts> {
  const response = await send(SCENE_CUT_ROUTES.document(itemId), { signal });
  if (response.status === 404) return emptySceneCuts(itemId);
  if (!response.ok)
    throw new Error(await responseMessage(response, `Scene cuts ${response.status}`));
  const parsed = parseSceneCuts(await response.json());
  if (!parsed || parsed.itemId !== itemId)
    throw new Error('Scene cuts response did not match this movie');
  return parsed;
}

export async function startSceneCutDetection(
  itemId: string,
  sceneCutThreshold?: number
): Promise<SceneCutJob> {
  const body =
    sceneCutThreshold == null
      ? {}
      : { sceneCutThreshold: Math.max(0.01, Math.min(1, sceneCutThreshold)) };
  const response = await postJson(SCENE_CUT_ROUTES.start(itemId), body);
  if (response.status === 403) throw new SceneCutForbiddenError();
  if (response.status === 409) {
    const message = await responseMessage(response, '');
    if (!message || /already running/i.test(message)) throw new SceneCutAlreadyRunningError();
    throw new Error(message);
  }
  if (!response.ok)
    throw new Error(await responseMessage(response, 'Could not start scene detection'));
  const job = parseSceneCutJob(await response.json());
  if (!job) throw new Error('Scene detection did not return a job');
  return job;
}

async function sceneCutEditResult(
  itemId: string,
  response: Response,
  fallback: string
): Promise<SceneCuts> {
  if (response.status === 403) throw new SceneCutForbiddenError();
  if (!response.ok) throw new Error(await responseMessage(response, fallback));
  const parsed = parseSceneCuts(await response.json());
  if (!parsed || parsed.itemId !== itemId)
    throw new Error('Scene cuts response did not match this movie');
  return parsed;
}

/** Add a manual scene marker to the movie. */
export async function addSceneMarker(
  itemId: string,
  marker: { timeMs: number; label?: string }
): Promise<SceneCuts> {
  const response = await postJson(SCENE_CUT_ROUTES.markers(itemId), {
    timeMs: Math.round(marker.timeMs),
    ...(marker.label == null ? {} : { label: marker.label }),
  });
  return sceneCutEditResult(itemId, response, 'Could not add the scene marker');
}

/** Move or rename one of the movie's scene markers. A detected marker stays detected. */
export async function updateSceneMarker(
  itemId: string,
  markerId: string,
  patch: { timeMs?: number; label?: string }
): Promise<SceneCuts> {
  const response = await putJson(SCENE_CUT_ROUTES.marker(itemId, markerId), {
    ...(patch.timeMs == null ? {} : { timeMs: Math.round(patch.timeMs) }),
    ...(patch.label == null ? {} : { label: patch.label }),
  });
  return sceneCutEditResult(itemId, response, 'Could not change the scene marker');
}

/** Delete one of the movie's scene markers. */
export async function deleteSceneMarker(itemId: string, markerId: string): Promise<SceneCuts> {
  const response = await send(SCENE_CUT_ROUTES.marker(itemId, markerId), { method: 'DELETE' });
  return sceneCutEditResult(itemId, response, 'Could not delete the scene marker');
}

export async function fetchSceneCutJob(
  jobId: string,
  signal?: AbortSignal
): Promise<SceneCutJob | null> {
  const response = await send(SCENE_CUT_ROUTES.job(jobId), { signal });
  if (response.status === 404) return null;
  if (response.status === 403) throw new SceneCutForbiddenError();
  if (!response.ok)
    throw new Error(await responseMessage(response, 'Could not read scene detection progress'));
  const job = parseSceneCutJob(await response.json());
  if (!job) throw new Error('Scene detection progress was not a job');
  return job;
}

export async function fetchKeyframeGeneration(
  jobId: string,
  afterSequence: number
): Promise<GenerationJob> {
  const query = new URLSearchParams({ afterSequence: String(afterSequence) });
  const response = await send(
    `/OpenLightFX/Studio/Generation/${encodeURIComponent(jobId)}?${query}`
  );
  if (!response.ok)
    throw new Error(await responseMessage(response, 'Could not read generation progress'));
  return response.json();
}

async function responseMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json();
    if (typeof body?.message === 'string') return body.message;
    if (typeof body?.Message === 'string') return body.Message;
    if (typeof body?.error === 'string') return body.error;
    return fallback;
  } catch {
    return fallback;
  }
}
