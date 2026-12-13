export interface LibraryItem {
  itemId: string;
  name: string;
  year: number;
  runtimeMs: number;
  posterUrl?: string;
  dateAdded?: string;
  trackCount?: number;
  hasActiveTrack?: boolean;
}

export interface ProxyInfo {
  state: 'missing' | 'building' | 'ready' | 'failed';
  reason?: string;
  encodedThroughMs: number;
  fps: number;
  keyframeIntervalMs: number;
  width: number;
  height: number;
  editUrl?: string;
}

export interface MediaChapter {
  timeMs: number;
  title: string;
}

export interface MediaInfo {
  runtimeMs: number;
  chapters?: MediaChapter[];
  width: number;
  height: number;
  videoCodec: string;
  hdr: boolean;
  colorTransfer: string;
  audioCodec: string;
  proxy: ProxyInfo;
}

export interface TrackSummary {
  trackId: string;
  title: string;
  itemId: string;
  updatedAt: string;
  active?: boolean;
  author?: string;
  layout?: string;
}

export interface Bulb {
  id: string;
  name: string;
  protocol: string;
  capabilities: { rgb: boolean; minTransitionMs: number };
}

export interface StudioSettings {
  photosensitivityMode: boolean;
  mappingProfile: Record<string, string[]>;
}

export interface GenerationZone {
  channelId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GenerationOptions {
  sampleRateFps: number;
  centerExclusionPercent: number;
  zones: GenerationZone[];
  /** Ramp zone keyframes through fades. Lightning and siren are skipped when their channel lists are empty. */
  fades?: boolean;
  lightningChannels?: string[];
  sirenChannels?: string[];
}

export interface GeneratedEffect {
  id: string;
  channelId: string;
  timestampMs: number;
  durationMs: number;
  effectType: 'LIGHTNING' | 'SIREN';
  intensity: number;
  r: number;
  g: number;
  b: number;
  secondaryR: number;
  secondaryG: number;
  secondaryB: number;
  pulseRateHz: number;
  flashCount: number;
  decayMs: number;
}

export interface GeneratedKeyframe {
  id: string;
  channelId: string;
  timestampMs: number;
  r: number;
  g: number;
  b: number;
  transitionMs: number;
  powerOn: boolean;
  brightness?: number;
}

export interface SceneIlluminationSelection {
  startMs: number;
  endMs: number;
}

export interface SceneIlluminationPairing {
  pairingId: string;
  workerId: string;
  workerFingerprint: string;
  expiresAt: string;
}

export interface SceneIlluminationPairConfirmation {
  paired: true;
  workerId: string;
  workerFingerprint: string;
}

export interface SceneIlluminationPairCancellation {
  pairingId: string;
  canceled: boolean;
  workerRevoked: boolean;
  errorCode: string;
  message: string;
}

export interface SceneIlluminationWorkerConfig {
  configured: boolean;
  endpointConfigured?: boolean;
  paired?: boolean;
  pairingPending?: boolean;
  pairingId?: string;
  expiresAt?: string;
  pairingExpired?: boolean;
  pairingState?: string;
  pairingLifecycleState?: string;
  errorCode?: string;
  bootstrapCodeAvailable?: boolean;
  localPairingForgotten?: boolean;
  workerRevocationUnconfirmed?: boolean;
  workerRevocationWarning?: string;
  workerRevoked?: boolean;
  message?: string;
  baseUrl?: string;
  worker?: { workerId: string; workerFingerprint: string; protocolVersion: string };
}

export interface SceneIlluminationCapabilities {
  protocolVersion: number;
  engineState:
    | 'unpaired'
    | 'ready'
    | 'initializing'
    | 'incompatible'
    | 'offline'
    | 'not_installed'
    | string;
  canSubmit?: boolean;
  reason?: string;
  worker?: {
    id: string;
    name: string;
    fingerprint?: string;
    protocolVersion?: string;
    fingerprintNote?: string;
  };
  profiles?: string[];
}

export interface SceneIlluminationCoverage extends SceneIlluminationSelection {
  status: string;
  reason: string;
}

export interface SceneIlluminationUnresolvedRange extends SceneIlluminationSelection {
  reason: string;
}

/** Per-task scene-evidence draft; these payloads are review detail and must never be applied directly. */
export interface SceneIlluminationReviewDraft {
  reviewState: string;
  applyAllowed: boolean;
  applyEligible: boolean;
  partialOptInRequired: boolean;
  intent: 'private' | 'creator' | string;
  warning: string;
  itemId: string;
  trackId: string;
  trackRevision: string;
  layout: string;
  sourceRevision: string;
  boundaryRevision: string;
  profileId: string;
  modelManifestDigest: string;
  inputHdr: boolean;
  inputColorTransfer: string;
  inputToneMap: string;
  artifactSha256: string;
  projectionVersion: string;
  bakeVersion: string;
  selectionReason: string;
  selectedScenes: SceneIlluminationSelection[];
  supportedRangesMs: SceneIlluminationUnresolvedRange[];
  coverage: SceneIlluminationCoverage[];
  unresolvedRanges: SceneIlluminationUnresolvedRange[];
  generatedKeyframes: GeneratedKeyframe[];
  inputTransforms?: unknown[];
  provenance?: Record<string, unknown>;
  resultRevision: string;
}

export interface SceneIlluminationReviewResult {
  reviewState: string;
  applyAllowed: boolean;
  applyEligible: boolean;
  partialOptInRequired: boolean;
  warning: string;
  itemId: string;
  trackId: string;
  trackRevision: string;
  intent: string;
  layout: string;
  sourceRevision: string;
  boundaryRevision: string;
  profileId: string;
  modelManifestDigest: string;
  inputHdr: boolean;
  inputColorTransfer: string;
  inputToneMap: string;
  selectedScenes: SceneIlluminationSelection[];
  coverage: SceneIlluminationCoverage[];
  supportedRangesMs: SceneIlluminationUnresolvedRange[];
  workerUnresolvedRangesMs: SceneIlluminationUnresolvedRange[];
  unresolvedRanges: SceneIlluminationUnresolvedRange[];
  generatedKeyframes: GeneratedKeyframe[];
  sceneDetails: SceneIlluminationReviewDraft[];
  resultRevision: string;
}

export interface SceneIlluminationResultResponse {
  jobId: string;
  /** Versioned server authorization for applying the merged, range-bounded result. */
  applyContractVersion?: number;
  applyEligible?: boolean;
  available: boolean;
  errorCode: string;
  message: string;
  result: SceneIlluminationReviewResult | null;
  /** Per-worker-task drafts are review detail only; application uses `result`. */
  scenes: SceneIlluminationReviewDraft[];
}

export interface SceneIlluminationJob {
  id: string;
  itemId: string;
  status: string;
  state: string;
  error: string;
  workerStatus: string;
  resultAvailable: boolean;
  scenes: { total: number; resolved: number; unresolved: number };
  errorCode: string;
  message: string;
  boundaryFingerprint: string;
  sourceRevision: string;
  boundaryRevision: string;
  plannerVersion: string;
  layout: string;
  trackId: string;
  trackRevision: string;
  intent: string;
  createdAt: string;
  selectedScenes: SceneIlluminationSelection[];
}

export interface GenerationJob {
  jobId: string;
  state: 'pending' | 'processing' | 'done' | 'failed';
  error: string;
  progress: number;
  throughMs: number;
  sequence: number;
  keyframes: GeneratedKeyframe[];
  /** Full set of prefilled lightning and siren effects so far. */
  effects?: GeneratedEffect[];
}

export type {
  SceneCuts,
  SceneCutDetector,
  SceneCutJob,
  SceneCutStatus,
} from '$lib/domain/scene-cuts';
