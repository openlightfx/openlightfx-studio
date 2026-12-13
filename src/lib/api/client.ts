import { libraryItemFromApi } from './items';
import { parseProjectSidecar } from '$lib/domain/save';
import {
  parseSceneIlluminationReviewDraft,
  parseSceneIlluminationReviewResult,
} from '$lib/domain/scene-illumination';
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
  SceneIlluminationCapabilities,
  SceneIlluminationJob,
  SceneIlluminationPairConfirmation,
  SceneIlluminationPairCancellation,
  SceneIlluminationPairing,
  SceneIlluminationReviewDraft,
  SceneIlluminationResultResponse,
  SceneIlluminationSelection,
  SceneIlluminationWorkerConfig,
} from './types';

export type {
  Bulb,
  LibraryItem,
  MediaInfo,
  StudioSettings,
  TrackSummary,
  GenerationOptions,
  GenerationJob,
  SceneIlluminationCapabilities,
  SceneIlluminationJob,
  SceneIlluminationPairConfirmation,
  SceneIlluminationPairing,
  SceneIlluminationReviewDraft,
  SceneIlluminationResultResponse,
  SceneIlluminationSelection,
  SceneIlluminationWorkerConfig,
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

function parseSceneIlluminationWorkerConfig(value: unknown): SceneIlluminationWorkerConfig {
  const body = value as any;
  if (
    !body ||
    typeof body.configured !== 'boolean' ||
    typeof body.endpointConfigured !== 'boolean' ||
    typeof body.paired !== 'boolean' ||
    typeof body.pairingPending !== 'boolean' ||
    (body.baseUrl !== undefined && typeof body.baseUrl !== 'string') ||
    (body.pairingId !== undefined && typeof body.pairingId !== 'string') ||
    (body.expiresAt !== undefined && typeof body.expiresAt !== 'string') ||
    (body.pairingExpired !== undefined && typeof body.pairingExpired !== 'boolean') ||
    (body.pairingState !== undefined && typeof body.pairingState !== 'string') ||
    (body.pairingLifecycleState !== undefined && typeof body.pairingLifecycleState !== 'string') ||
    (body.errorCode !== undefined && typeof body.errorCode !== 'string') ||
    (body.bootstrapCodeAvailable !== undefined &&
      typeof body.bootstrapCodeAvailable !== 'boolean') ||
    (body.localPairingForgotten !== undefined && typeof body.localPairingForgotten !== 'boolean') ||
    (body.workerRevocationUnconfirmed !== undefined &&
      typeof body.workerRevocationUnconfirmed !== 'boolean') ||
    (body.workerRevocationWarning !== undefined &&
      typeof body.workerRevocationWarning !== 'string') ||
    (body.workerRevoked !== undefined && typeof body.workerRevoked !== 'boolean') ||
    (body.message !== undefined && typeof body.message !== 'string')
  )
    throw new Error('The server returned an invalid worker-registration response.');
  const worker = body.worker;
  if (body.paired && !worker)
    throw new Error('The server marked a worker paired without returning its public identity.');
  if (
    worker !== undefined &&
    (!worker ||
      typeof worker.workerId !== 'string' ||
      typeof worker.workerFingerprint !== 'string' ||
      typeof worker.protocolVersion !== 'string')
  )
    throw new Error('The server returned an invalid paired-worker identity.');
  return {
    configured: body.configured,
    endpointConfigured: body.endpointConfigured,
    paired: body.paired,
    pairingPending: body.pairingPending,
    ...(body.pairingId ? { pairingId: body.pairingId } : {}),
    ...(body.expiresAt ? { expiresAt: body.expiresAt } : {}),
    ...(typeof body.pairingExpired === 'boolean' ? { pairingExpired: body.pairingExpired } : {}),
    ...(typeof body.pairingState === 'string' ? { pairingState: body.pairingState } : {}),
    ...(typeof body.pairingLifecycleState === 'string'
      ? { pairingLifecycleState: body.pairingLifecycleState }
      : {}),
    ...(typeof body.errorCode === 'string' ? { errorCode: body.errorCode } : {}),
    ...(typeof body.bootstrapCodeAvailable === 'boolean'
      ? { bootstrapCodeAvailable: body.bootstrapCodeAvailable }
      : {}),
    ...(typeof body.localPairingForgotten === 'boolean'
      ? { localPairingForgotten: body.localPairingForgotten }
      : {}),
    ...(typeof body.workerRevocationUnconfirmed === 'boolean'
      ? { workerRevocationUnconfirmed: body.workerRevocationUnconfirmed }
      : {}),
    ...(typeof body.workerRevocationWarning === 'string'
      ? { workerRevocationWarning: body.workerRevocationWarning }
      : {}),
    ...(typeof body.workerRevoked === 'boolean' ? { workerRevoked: body.workerRevoked } : {}),
    ...(body.message ? { message: body.message } : {}),
    ...(body.baseUrl ? { baseUrl: body.baseUrl } : {}),
    ...(worker ? { worker } : {}),
  };
}

export async function fetchSceneIlluminationWorkerConfig(): Promise<SceneIlluminationWorkerConfig> {
  const response = await send('/OpenLightFX/Studio/Illumination/Worker');
  if (!response.ok)
    throw new SceneIlluminationApiError(
      await responseMessage(response, 'Could not check the worker registration'),
      response.status
    );
  return parseSceneIlluminationWorkerConfig(await response.json());
}

export async function startSceneIlluminationPairing(
  baseUrl: string,
  bootstrapCode: string,
  reuseDurableReservation = false
): Promise<SceneIlluminationPairing> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    throw new Error('Enter the local worker address.');
  }
  const hostname = parsedUrl.hostname.toLowerCase();
  if (
    !['http:', 'https:'].includes(parsedUrl.protocol) ||
    !['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname) ||
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.pathname !== '/' ||
    parsedUrl.search ||
    parsedUrl.hash
  )
    throw new Error(
      'This plugin version pairs only with a loopback worker URL. Remote pairing requires an authenticated TLS/VPN route and is not supported here.'
    );
  const code = bootstrapCode.trim();
  if ((!code && !reuseDurableReservation) || code.length > 128)
    throw new Error(
      'Enter the short-lived worker pairing code unless the plugin confirms it has a protected retry copy.'
    );
  const response = await postJson('/OpenLightFX/Studio/Illumination/Pair', {
    baseUrl: parsedUrl.toString().replace(/\/$/, ''),
    bootstrapCode: code,
  });
  if (!response.ok)
    throw new SceneIlluminationApiError(
      await responseMessage(response, 'Could not start worker pairing'),
      response.status
    );
  const body = await response.json();
  const expiration = typeof body?.expiresAt === 'string' ? Date.parse(body.expiresAt) : Number.NaN;
  if (
    !body ||
    typeof body.pairingId !== 'string' ||
    !body.pairingId ||
    typeof body.workerId !== 'string' ||
    !body.workerId ||
    typeof body.workerFingerprint !== 'string' ||
    !body.workerFingerprint ||
    !Number.isFinite(expiration) ||
    expiration <= Date.now()
  )
    throw new Error('The server returned an invalid or expired worker pairing challenge.');
  return {
    pairingId: body.pairingId,
    workerId: body.workerId,
    workerFingerprint: body.workerFingerprint,
    expiresAt: body.expiresAt,
  };
}

export async function confirmSceneIlluminationPairing(
  pairingId: string,
  workerId: string,
  workerFingerprint: string
): Promise<SceneIlluminationPairConfirmation> {
  if (!pairingId || !workerId || !workerFingerprint)
    throw new Error('The displayed worker identity is required for explicit pairing confirmation.');
  const response = await postJson(
    `/OpenLightFX/Studio/Illumination/Pair/${encodeURIComponent(pairingId)}/Confirm`,
    { workerId, workerFingerprint }
  );
  if (!response.ok)
    throw new SceneIlluminationApiError(
      await responseMessage(response, 'Could not confirm worker identity'),
      response.status
    );
  const body = await response.json();
  if (
    !body ||
    body.paired !== true ||
    typeof body.workerId !== 'string' ||
    typeof body.workerFingerprint !== 'string'
  )
    throw new Error('The server did not confirm the worker identity.');
  return { paired: true, workerId: body.workerId, workerFingerprint: body.workerFingerprint };
}

export async function cancelSceneIlluminationPairing(
  pairingId: string,
  bootstrapCode?: string
): Promise<SceneIlluminationPairCancellation> {
  const route = `/OpenLightFX/Studio/Illumination/Pair/${encodeURIComponent(pairingId)}`;
  const code = bootstrapCode?.trim();
  if (bootstrapCode !== undefined && (!code || code.length > 128))
    throw new Error('Enter the current short-lived worker bootstrap code to retry cancellation.');
  const response = code
    ? await postJson(`${route}/Cancel`, { bootstrapCode: code })
    : await send(route, { method: 'DELETE' });
  if (!response.ok)
    throw await sceneIlluminationApiError(response, 'Could not cancel worker pairing');
  const body = await response.json();
  if (
    !body ||
    body.pairingId !== pairingId ||
    typeof body.canceled !== 'boolean' ||
    typeof body.workerRevoked !== 'boolean' ||
    typeof body.errorCode !== 'string' ||
    typeof body.message !== 'string'
  )
    throw new Error('The server returned an invalid pending-pairing cancellation response.');
  return {
    pairingId,
    canceled: body.canceled,
    workerRevoked: body.workerRevoked,
    errorCode: body.errorCode,
    message: body.message,
  };
}

export async function revokeSceneIlluminationWorker(): Promise<void> {
  const response = await send('/OpenLightFX/Studio/Illumination/Worker', { method: 'DELETE' });
  if (!response.ok)
    throw new SceneIlluminationApiError(
      await responseMessage(response, 'Could not revoke the worker pairing'),
      response.status
    );
  const body = parseSceneIlluminationWorkerConfig(await response.json());
  if (body.configured || body.workerRevoked !== true)
    throw new Error(
      body.message
        ? `${body.message} Worker revocation was not confirmed.`
        : 'The server did not confirm worker revocation.'
    );
}

export async function forgetSceneIlluminationWorkerLocally(): Promise<SceneIlluminationWorkerConfig> {
  const response = await postJson('/OpenLightFX/Studio/Illumination/Worker/Forget', {
    confirm: true,
  });
  if (!response.ok)
    throw new SceneIlluminationApiError(
      await responseMessage(response, 'Could not forget the local worker pairing'),
      response.status
    );
  const status = parseSceneIlluminationWorkerConfig(await response.json());
  if (
    !status.localPairingForgotten ||
    status.workerRevocationUnconfirmed !== true ||
    status.workerRevoked !== false ||
    status.configured ||
    status.errorCode !== 'worker_revocation_unconfirmed'
  )
    throw new Error(
      'The plugin did not confirm local-only forget with worker-side revocation explicitly unconfirmed.'
    );
  return status;
}

export async function fetchSceneIlluminationCapabilities(): Promise<SceneIlluminationCapabilities> {
  const response = await send('/OpenLightFX/Studio/Illumination/Capabilities');
  if (!response.ok)
    throw new Error(await responseMessage(response, 'Could not check the optional LiMo worker'));
  const body = await response.json();
  if (
    !body ||
    body.protocolVersion !== 1 ||
    typeof body.engineState !== 'string' ||
    typeof body.canSubmit !== 'boolean'
  )
    throw new Error('The server returned an unsupported scene-illumination capability response.');
  let worker: SceneIlluminationCapabilities['worker'];
  if (body.worker !== undefined) {
    const raw = body.worker;
    if (
      !raw ||
      typeof raw.workerId !== 'string' ||
      typeof raw.workerFingerprint !== 'string' ||
      typeof raw.protocolVersion !== 'string' ||
      typeof raw.name !== 'string'
    )
      throw new Error('The server returned an invalid scene-illumination worker identity.');
    worker = {
      id: raw.workerId,
      name: raw.name,
      fingerprint: raw.workerFingerprint,
      protocolVersion: raw.protocolVersion,
      ...(typeof raw.fingerprintNote === 'string' ? { fingerprintNote: raw.fingerprintNote } : {}),
    };
  }
  return {
    protocolVersion: 1,
    engineState: body.engineState,
    canSubmit: body.canSubmit,
    ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
    ...(typeof body.modelManifestDigest === 'string'
      ? { modelManifestDigest: body.modelManifestDigest }
      : {}),
    ...(Array.isArray(body.profiles) &&
    body.profiles.every((profile: unknown) => typeof profile === 'string')
      ? { profiles: body.profiles }
      : {}),
    ...(worker ? { worker } : {}),
  };
}

function parseSceneIlluminationJob(body: unknown): SceneIlluminationJob | null {
  if (!body || typeof body !== 'object') return null;
  const job = (body as { job?: unknown }).job;
  if (!job || typeof job !== 'object') return null;
  const record = job as Record<string, unknown>;
  if (
    typeof record.id !== 'string' ||
    !record.id ||
    typeof record.itemId !== 'string' ||
    typeof record.status !== 'string' ||
    typeof record.intent !== 'string' ||
    typeof record.resultAvailable !== 'boolean' ||
    !Array.isArray(record.selectedScenes) ||
    !record.selectedScenes.every(
      (scene) =>
        !!scene &&
        typeof scene === 'object' &&
        Number.isSafeInteger((scene as SceneIlluminationSelection).startMs) &&
        Number.isSafeInteger((scene as SceneIlluminationSelection).endMs) &&
        (scene as SceneIlluminationSelection).startMs >= 0 &&
        (scene as SceneIlluminationSelection).endMs > (scene as SceneIlluminationSelection).startMs
    )
  )
    return null;
  const progress = record.scenes;
  if (!progress || typeof progress !== 'object') return null;
  const counts = progress as Record<string, unknown>;
  if (![counts.total, counts.resolved, counts.unresolved].every(Number.isSafeInteger)) return null;
  if (
    (counts.total as number) < 0 ||
    (counts.resolved as number) < 0 ||
    (counts.unresolved as number) < 0
  )
    return null;
  return {
    id: record.id,
    itemId: record.itemId,
    status: record.status,
    state: typeof record.state === 'string' ? record.state : record.status,
    error: typeof record.error === 'string' ? record.error : '',
    workerStatus: typeof record.workerStatus === 'string' ? record.workerStatus : 'unknown',
    resultAvailable: record.resultAvailable === true,
    scenes: {
      total: counts.total as number,
      resolved: counts.resolved as number,
      unresolved: counts.unresolved as number,
    },
    errorCode: typeof record.errorCode === 'string' ? record.errorCode : '',
    message: typeof record.message === 'string' ? record.message : '',
    boundaryFingerprint:
      typeof record.boundaryFingerprint === 'string' ? record.boundaryFingerprint : '',
    sourceRevision: typeof record.sourceRevision === 'string' ? record.sourceRevision : '',
    boundaryRevision: typeof record.boundaryRevision === 'string' ? record.boundaryRevision : '',
    plannerVersion: typeof record.plannerVersion === 'string' ? record.plannerVersion : '',
    layout: typeof record.layout === 'string' ? record.layout : '',
    trackId: typeof record.trackId === 'string' ? record.trackId : '',
    trackRevision: typeof record.trackRevision === 'string' ? record.trackRevision : '',
    intent: record.intent as string,
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : '',
    selectedScenes: record.selectedScenes as SceneIlluminationSelection[],
  };
}

export class SceneIlluminationApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errorCode?: string
  ) {
    super(message);
    this.name = 'SceneIlluminationApiError';
  }
}

async function sceneIlluminationApiError(
  response: Response,
  fallback: string
): Promise<SceneIlluminationApiError> {
  let body: any;
  try {
    body = await response.json();
  } catch {
    return new SceneIlluminationApiError(fallback, response.status);
  }
  const message =
    typeof body?.message === 'string'
      ? body.message
      : typeof body?.Message === 'string'
        ? body.Message
        : typeof body?.ResponseStatus?.Message === 'string'
          ? body.ResponseStatus.Message
          : typeof body?.error === 'string'
            ? body.error
            : fallback;
  const errorCode =
    typeof body?.errorCode === 'string'
      ? body.errorCode
      : typeof body?.ResponseStatus?.ErrorCode === 'string'
        ? body.ResponseStatus.ErrorCode
        : undefined;
  return new SceneIlluminationApiError(message, response.status, errorCode);
}

async function sceneIlluminationResponse(response: Response, fallback: string) {
  if (!response.ok)
    throw new SceneIlluminationApiError(await responseMessage(response, fallback), response.status);
  const job = parseSceneIlluminationJob(await response.json());
  if (!job) throw new Error('The server returned an invalid scene-illumination job response.');
  return job;
}

export async function startSceneIllumination(
  itemId: string,
  idempotencyKey: string,
  selectedScenes: SceneIlluminationSelection[],
  identity: {
    expectedSourceRevision: string;
    expectedBoundaryRevision: string;
    layout: string;
    trackId: string;
    trackRevision: string;
    intent: 'private';
  }
): Promise<SceneIlluminationJob> {
  if (selectedScenes.length < 1) throw new Error('Movie timing is unavailable.');
  if (
    selectedScenes.some(
      (scene) =>
        !Number.isSafeInteger(scene.startMs) ||
        !Number.isSafeInteger(scene.endMs) ||
        scene.startMs < 0 ||
        scene.endMs <= scene.startMs
    ) ||
    new Set(selectedScenes.map((scene) => `${scene.startMs}:${scene.endMs}`)).size !==
      selectedScenes.length
  )
    throw new Error('Selected scenes must be unique, complete, non-empty intervals.');
  if (
    !/^[0-9a-f]{64}$/.test(identity.expectedSourceRevision) ||
    !/^[0-9a-f]{64}$/.test(identity.expectedBoundaryRevision)
  )
    throw new Error(
      'Refresh scene detection and proxy identity before submitting selected scenes.'
    );
  if (
    !identity.trackId ||
    !identity.trackRevision ||
    !['LAYOUT_AMBIENT', 'LAYOUT_2_0', 'LAYOUT_3_0', 'LAYOUT_5_0'].includes(identity.layout)
  )
    throw new Error('A valid track identity and positional layout are required.');
  const response = await postJson(
    `/OpenLightFX/Studio/Items/${encodeURIComponent(itemId)}/SceneIllumination`,
    {
      itemId,
      idempotencyKey,
      selectedScenes,
      expectedSourceRevision: identity.expectedSourceRevision,
      expectedBoundaryRevision: identity.expectedBoundaryRevision,
      layout: identity.layout,
      trackId: identity.trackId,
      trackRevision: identity.trackRevision,
      intent: identity.intent,
    }
  );
  const job = await sceneIlluminationResponse(response, 'Could not start scene illumination');
  if (
    job.itemId !== itemId ||
    job.trackId !== identity.trackId ||
    job.layout !== identity.layout ||
    job.trackRevision !== identity.trackRevision ||
    job.intent !== identity.intent ||
    job.sourceRevision !== identity.expectedSourceRevision ||
    job.boundaryRevision !== identity.expectedBoundaryRevision
  )
    throw new Error(
      'The server job identity does not match the submitted movie, track, layout, or source revisions.'
    );
  if (
    job.selectedScenes.length !== selectedScenes.length ||
    selectedScenes.some(
      (selected) =>
        !job.selectedScenes.some(
          (accepted) => accepted.startMs === selected.startMs && accepted.endMs === selected.endMs
        )
    )
  )
    throw new Error('The server accepted a different scene selection than the one requested.');
  return job;
}

export async function fetchSceneIllumination(jobId: string): Promise<SceneIlluminationJob> {
  const response = await send(`/OpenLightFX/Studio/SceneIllumination/${encodeURIComponent(jobId)}`);
  const job = await sceneIlluminationResponse(
    response,
    'Could not read scene-illumination progress'
  );
  if (job.id !== jobId) throw new Error('The server returned a different scene-illumination job.');
  return job;
}

export async function cancelSceneIllumination(jobId: string): Promise<SceneIlluminationJob> {
  const response = await send(
    `/OpenLightFX/Studio/SceneIllumination/${encodeURIComponent(jobId)}`,
    { method: 'DELETE' }
  );
  const job = await sceneIlluminationResponse(response, 'Could not cancel scene illumination');
  if (job.id !== jobId) throw new Error('The server returned a different scene-illumination job.');
  return job;
}

export async function fetchSceneIlluminationResult(
  jobId: string
): Promise<SceneIlluminationResultResponse> {
  const response = await send(
    `/OpenLightFX/Studio/SceneIllumination/${encodeURIComponent(jobId)}/Result`
  );
  if (!response.ok)
    throw new Error(
      await responseMessage(response, 'Could not load the scene-illumination review result')
    );
  const body = await response.json();
  if (
    !body ||
    body.jobId !== jobId ||
    typeof body.available !== 'boolean' ||
    typeof body.errorCode !== 'string' ||
    typeof body.message !== 'string' ||
    (body.applyContractVersion !== undefined && body.applyContractVersion !== 1) ||
    (body.applyEligible !== undefined && typeof body.applyEligible !== 'boolean') ||
    !Array.isArray(body.scenes)
  )
    throw new Error('The scene-illumination result response is malformed.');
  const scenes = body.scenes.map((scene: unknown) => parseSceneIlluminationReviewDraft(scene));
  if (scenes.some((scene: SceneIlluminationReviewDraft | null) => scene === null))
    throw new Error('The server returned an invalid scene review draft; no result can be applied.');
  const result =
    body.result === null || body.result === undefined
      ? null
      : parseSceneIlluminationReviewResult(body.result);
  if (body.result !== null && body.result !== undefined && !result)
    throw new Error('The server returned an invalid merged scene result; nothing can be applied.');
  if (body.available && (!result || scenes.length === 0))
    throw new Error('The server marked a result available without its merged track-ready payload.');
  if (!body.available && result)
    throw new Error('The server returned a merged result while marking it unavailable.');
  if (result && (body.applyContractVersion !== 1 || body.applyEligible !== result.applyEligible))
    throw new Error('The root apply authorization does not match the merged result.');
  if (result && JSON.stringify(result.sceneDetails) !== JSON.stringify(scenes))
    throw new Error('The top-level task drafts do not match the merged result details.');
  return {
    jobId,
    ...(body.applyContractVersion === 1 ? { applyContractVersion: 1 as const } : {}),
    ...(typeof body.applyEligible === 'boolean' ? { applyEligible: body.applyEligible } : {}),
    available: body.available,
    errorCode: body.errorCode,
    message: body.message,
    result,
    scenes: scenes as SceneIlluminationReviewDraft[],
  };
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
    if (typeof body?.ResponseStatus?.Message === 'string') return body.ResponseStatus.Message;
    if (typeof body?.error === 'string') return body.error;
    return fallback;
  } catch {
    return fallback;
  }
}
