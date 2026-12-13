<script lang="ts">
  import { untrack } from 'svelte';
  import { announce } from '$lib/stores/notify.svelte';
  import Modal from '$lib/components/shared/Modal.svelte';
  import Button from '$lib/components/shared/Button.svelte';
  import {
    cancelSceneIllumination,
    cancelSceneIlluminationPairing,
    confirmSceneIlluminationPairing,
    fetchFrame,
    fetchSceneIllumination,
    fetchSceneIlluminationCapabilities,
    fetchSceneIlluminationResult,
    fetchSceneIlluminationWorkerConfig,
    SceneIlluminationApiError,
    startSceneIllumination,
    startSceneIlluminationPairing,
    revokeSceneIlluminationWorker,
    forgetSceneIlluminationWorkerLocally,
  } from '$lib/api/client';
  import type { Channel, Track } from '$lib/domain';
  import type {
    GenerationOptions,
    GenerationZone,
    SceneIlluminationJob,
    SceneIlluminationResultResponse,
    SceneIlluminationReviewDraft,
    SceneIlluminationSelection,
    SceneIlluminationPairing,
    SceneIlluminationWorkerConfig,
  } from '$lib/api/types';
  import type { SceneCuts } from '$lib/domain/scene-cuts';
  import {
    createSceneIlluminationIdempotencyKey,
    planSceneIlluminationMerge,
    relevantUnresolvedRanges,
    supportedRangesInSelection,
    trackRevision,
    validateSceneIlluminationReviewResult,
  } from '$lib/domain/scene-illumination';

  let {
    open,
    itemId,
    channels,
    busy = false,
    progress = 0,
    throughMs = 0,
    durationMs = 0,
    minSpacingMs = 200,
    sceneCuts = null,
    track = null,
    trackId = '',
    trackUpdatedAt = '',
    trackDirty = false,
    proxyReady = false,
    error = '',
    onstart,
    onapply,
    onSaveTrack,
    onRefreshScenes,
    onclose,
  }: {
    open: boolean;
    itemId: string;
    channels: Channel[];
    busy?: boolean;
    progress?: number;
    throughMs?: number;
    durationMs?: number;
    minSpacingMs?: number;
    sceneCuts?: SceneCuts | null;
    track?: Track | null;
    trackId?: string;
    trackUpdatedAt?: string;
    trackDirty?: boolean;
    proxyReady?: boolean;
    error?: string;
    onstart: (options: GenerationOptions) => void;
    onapply: (
      result: SceneIlluminationResultResponse,
      allowPartial: boolean,
      selectedScenes: SceneIlluminationSelection[],
      localTrackRevision: string,
      serverTrackRevision: string
    ) => Promise<string | null>;
    onSaveTrack: () => Promise<boolean>;
    onRefreshScenes: () => void;
    onclose: () => void;
  } = $props();

  type PendingIlluminationRequest = {
    itemId: string;
    idempotencyKey: string;
    selectedScenes: SceneIlluminationSelection[];
    expectedSourceRevision: string;
    expectedBoundaryRevision: string;
    layout: string;
    trackId: string;
    trackRevision: string;
    localTrackRevision: string;
    intent: 'private';
  };
  let selectedMethod = $state<'zones' | 'illumination'>('zones');
  let illuminationCapability = $state('checking');
  let illuminationCanSubmit = $state(false);
  let illuminationReason = $state('Checking the optional LiMo worker…');
  let workerConfig = $state<SceneIlluminationWorkerConfig | null>(null);
  let pairingBaseUrl = $state('');
  let bootstrapCode = $state('');
  let pairingChallenge = $state<SceneIlluminationPairing | null>(null);
  let pairingNow = $state(Date.now());
  let pairingSubmitting = $state(false);
  let pairingConfirming = $state(false);
  let pairingCanceling = $state(false);
  let pairingCancelCodeRequired = $state(false);
  let pairingCancelBootstrapCode = $state('');
  let pairingRevoking = $state(false);
  let revokeConfirmation = $state(false);
  let localForgetAvailable = $state(false);
  let localForgetWarning = $state(false);
  let localForgetWarningMessage = $state('');
  let forgetConfirmation = $state(false);
  let forgettingWorker = $state(false);
  let pairingMessage = $state('');
  let pairingError = $state('');
  let confirmedWorker = $state<{ workerId: string; workerFingerprint: string } | null>(null);
  let capabilitiesWorkerId = $state('');
  let illuminationSubmitting = $state(false);
  let illuminationRestoring = $state(false);
  let illuminationCanceling = $state(false);
  let illuminationPollEpoch = 0;
  let illuminationCancelEpoch = 0;
  let resultLoadJobId = '';
  let illuminationError = $state('');
  let illuminationJob = $state<SceneIlluminationJob | null>(null);
  let savedJobId = $state('');
  let pollingJobId = '';
  let illuminationResult = $state<SceneIlluminationResultResponse | null>(null);
  let pendingRequest = $state<PendingIlluminationRequest | null>(null);
  let submittedLocalTrackRevision = $state('');
  let submittedServerTrackRevision = $state('');
  let submissionEpoch = 0;
  let savingTrackForAnalysis = $state(false);
  let allowPartial = $state(false);
  let reviewError = $state('');
  let applyingResult = $state(false);
  let appliedResultId = $state('');
  let appliedSummary = $state<{
    jobId: string;
    added: number;
    skipped: number;
    unsafe: number;
  } | null>(null);
  const pairingExpired = $derived(
    Boolean(pairingChallenge && Date.parse(pairingChallenge.expiresAt) <= pairingNow)
  );
  let imageUrl = $state('');
  let imageError = $state('');
  let imageAspect = $state('16 / 9');
  let activeChannelId = $state('');
  let zones = $state<Record<string, GenerationZone>>({});
  let centerExclusionPercent = $state(0);
  let fades = $state(true);
  let lightningIds = $state<string[]>([]);
  let sirenIds = $state<string[]>([]);
  let prefillLoaded = '';
  let activeItemId = '';
  let wasVisible = false;
  announce(() => error);
  announce(() => imageError);

  const PREFILL_KEY = 'openlightfx.prefill-effects.v1';
  const PAIRING_STORAGE_KEY = 'openlightfx.scene-illumination.pending-pairing.v1';
  const LOCAL_FORGET_WARNING_KEY =
    'openlightfx.scene-illumination.unconfirmed-worker-revocation.v1';
  const LOCAL_FORGET_WARNING_FALLBACK =
    'A previous worker pairing was forgotten locally without remote revocation. The old worker may still accept its credential; delayed confirmation may still activate it, and already-submitted work may continue. Local forget does not fence worker requests. Secure or retire that worker.';
  const PAIRING_CODE_STORAGE_NOTE =
    'Studio keeps bootstrap codes only in memory and never writes them to browser storage or logs. The plugin may temporarily store a submitted code in its access-restricted data folder for durable retry until worker identity is persisted or cancellation is confirmed.';

  function readPrefill(): { fades: boolean; lightning: string[]; siren: string[] } | null {
    try {
      const raw = localStorage.getItem(PREFILL_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as {
        fades?: boolean;
        lightning?: string[];
        siren?: string[];
      };
      return {
        fades: parsed.fades !== false,
        lightning: Array.isArray(parsed.lightning) ? parsed.lightning : [],
        siren: Array.isArray(parsed.siren) ? parsed.siren : [],
      };
    } catch {
      return null;
    }
  }
  let frame = $state<HTMLElement>();
  let dragStart: { x: number; y: number } | null = null;
  let draftZone = $state<GenerationZone | null>(null);

  $effect(() => {
    const visible = open;
    const id = itemId;
    const movieDurationMs = durationMs;
    if (!visible || !id) {
      if (!visible) wasVisible = false;
      return;
    }
    const controller = new AbortController();
    let url = '';
    const initialize = !untrack(() => wasVisible) || untrack(() => activeItemId) !== id;
    if (initialize) {
      const previousItemId = untrack(() => activeItemId);
      if (previousItemId && previousItemId !== id) {
        savedJobId = '';
        illuminationSubmitting = false;
        submittedLocalTrackRevision = '';
        submittedServerTrackRevision = '';
        pollingJobId = '';
        illuminationPollEpoch++;
        illuminationCancelEpoch++;
        illuminationCanceling = false;
        submissionEpoch++;
      }
      activeItemId = id;
      wasVisible = true;
      selectedMethod = 'zones';
      illuminationCapability = 'checking';
      illuminationCanSubmit = false;
      illuminationReason = 'Checking the optional LiMo worker…';
      illuminationError = '';
      illuminationResult = null;
      const previousJob = untrack(() => illuminationJob);
      if (previousJob && previousJob.itemId !== id) illuminationJob = null;
      if (previousJob?.itemId !== id) {
        illuminationJob = null;
        pendingRequest = null;
        illuminationResult = null;
        submittedLocalTrackRevision = '';
        submittedServerTrackRevision = '';
        allowPartial = false;
        appliedResultId = '';
        appliedSummary = null;
      }
      try {
        if (localStorage.getItem(LOCAL_FORGET_WARNING_KEY) === 'unconfirmed') {
          localForgetWarning = true;
          localForgetWarningMessage = LOCAL_FORGET_WARNING_FALLBACK;
        }
        const serializedPairing = localStorage.getItem(PAIRING_STORAGE_KEY);
        if (serializedPairing && !untrack(() => pairingChallenge)) {
          pairingChallenge = parseSavedPairing(serializedPairing);
          if (pairingChallenge && Date.parse(pairingChallenge.expiresAt) <= Date.now()) {
            pairingChallenge = null;
            localStorage.removeItem(PAIRING_STORAGE_KEY);
          }
        }
        const serializedRequest = localStorage.getItem(pendingRequestKey(id));
        const restoredRequest = serializedRequest ? parsePendingRequest(serializedRequest) : null;
        if (restoredRequest?.itemId === id) {
          pendingRequest = restoredRequest;
          submittedLocalTrackRevision = restoredRequest.localTrackRevision;
          submittedServerTrackRevision = restoredRequest.trackRevision;
        }
        if (!restoredRequest) {
          const savedRaw = localStorage.getItem(savedJobKey(id));
          const saved = savedRaw ? parseSavedJob(savedRaw) : null;
          if (saved?.jobId) {
            savedJobId = saved.jobId;
            submittedLocalTrackRevision = saved.localTrackRevision;
            submittedServerTrackRevision = saved.trackRevision;
            illuminationRestoring = true;
            void refreshJob(saved.jobId)
              .catch((cause) => {
                if (itemId === id)
                  illuminationError =
                    cause instanceof Error ? cause.message : 'Could not restore saved job status.';
              })
              .finally(() => {
                illuminationRestoring = false;
              });
          }
        }
      } catch {
        illuminationError =
          'Browser storage is unavailable; durable retry recovery cannot be guaranteed.';
      }
      void fetchSceneIlluminationWorkerConfig()
        .then(reconcileWorkerConfiguration)
        .catch((cause) => {
          pairingError =
            cause instanceof Error
              ? `${cause.message} This plugin may not expose secure pairing yet.`
              : 'Could not check worker registration.';
        });
      void fetchSceneIlluminationCapabilities()
        .then((capabilities) => {
          if (itemId !== id) return;
          illuminationCapability = capabilities.engineState;
          capabilitiesWorkerId = capabilities.worker?.id ?? '';
          illuminationCanSubmit = capabilities.canSubmit ?? capabilities.engineState === 'ready';
          illuminationReason =
            capabilities.reason ||
            (capabilities.engineState === 'ready'
              ? 'Worker is ready.'
              : `Worker state: ${capabilities.engineState}.`);
        })
        .catch((cause) => {
          if (itemId !== id) return;
          illuminationCapability = 'unavailable';
          illuminationReason =
            cause instanceof Error ? cause.message : 'Could not check the optional worker.';
        });
    }
    imageError = '';
    imageUrl = '';
    imageAspect = '16 / 9';
    const previewTimeMs = Math.min(130_000, Math.max(0, movieDurationMs - 1_000));
    void fetchFrame(id, previewTimeMs, controller.signal)
      .then(async (response) => {
        if (!response.ok) throw new Error('The movie frame could not be loaded');
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        imageUrl = url;
      })
      .catch(() => {
        if (!controller.signal.aborted)
          imageError = 'Could not load a movie frame for zone selection.';
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      if (imageUrl === url) imageUrl = '';
    };
  });

  $effect(() => {
    const challenge = pairingChallenge;
    if (!challenge) return;
    const timer = window.setInterval(() => (pairingNow = Date.now()), 1000);
    return () => window.clearInterval(timer);
  });

  $effect(() => {
    const currentChannels = channels;
    if (!currentChannels.length) return;
    if (!currentChannels.some((channel) => channel.id === activeChannelId))
      activeChannelId = currentChannels[0].id;
    const next = { ...zones };
    let changed = false;
    for (const [index, channel] of currentChannels.entries()) {
      if (!next[channel.id]) {
        next[channel.id] = defaultZone(channel, index, currentChannels.length);
        changed = true;
      }
    }
    if (changed) zones = next;
  });

  function defaultZone(channel: Channel, index: number, count: number): GenerationZone {
    const identity = `${channel.id} ${channel.spatialHint}`.toLowerCase().replaceAll('_', '-');
    if (identity.includes('ambient'))
      return { channelId: channel.id, x: 0.04, y: 0.04, width: 0.92, height: 0.92 };
    if (identity.includes('surround-left'))
      return { channelId: channel.id, x: 0, y: 0.5, width: 0.5, height: 0.5 };
    if (identity.includes('surround-right'))
      return { channelId: channel.id, x: 0.5, y: 0.5, width: 0.5, height: 0.5 };
    if (identity.includes('left'))
      return { channelId: channel.id, x: 0, y: 0, width: 0.42, height: 1 };
    if (identity.includes('right'))
      return { channelId: channel.id, x: 0.58, y: 0, width: 0.42, height: 1 };
    if (identity.includes('center'))
      return { channelId: channel.id, x: 0.34, y: 0.15, width: 0.32, height: 0.7 };
    const width = 1 / Math.max(1, count);
    return { channelId: channel.id, x: index * width, y: 0, width, height: 1 };
  }

  function normalizedPoint(event: PointerEvent) {
    const bounds = frame?.getBoundingClientRect();
    if (!bounds || !bounds.width || !bounds.height) return null;
    return {
      x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
      y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
    };
  }

  function pointerDown(event: PointerEvent) {
    if (busy || !imageUrl || !activeChannelId) return;
    const point = normalizedPoint(event);
    if (!point) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    dragStart = point;
    draftZone = { channelId: activeChannelId, x: point.x, y: point.y, width: 0, height: 0 };
  }

  function pointerMove(event: PointerEvent) {
    if (!dragStart || !activeChannelId) return;
    const point = normalizedPoint(event);
    if (!point) return;
    draftZone = {
      channelId: activeChannelId,
      x: Math.min(dragStart.x, point.x),
      y: Math.min(dragStart.y, point.y),
      width: Math.abs(point.x - dragStart.x),
      height: Math.abs(point.y - dragStart.y),
    };
  }

  function pointerUp(event: PointerEvent) {
    if (!dragStart || !activeChannelId) return;
    pointerMove(event);
    const zone = draftZone;
    if (zone && zone.width >= 0.02 && zone.height >= 0.02)
      zones = { ...zones, [activeChannelId]: zone };
    dragStart = null;
    draftZone = null;
  }

  function adjustZoneWithKeyboard(event: KeyboardEvent) {
    if (
      busy ||
      !activeChannelId ||
      !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    )
      return;
    const zone = zones[activeChannelId];
    if (!zone) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.02 : 0.01;
    let next = { ...zone };
    if (event.shiftKey && event.key === 'ArrowRight')
      next.width = Math.min(1 - next.x, next.width + step);
    else if (event.shiftKey && event.key === 'ArrowLeft')
      next.width = Math.max(0.02, next.width - step);
    else if (event.shiftKey && event.key === 'ArrowDown')
      next.height = Math.min(1 - next.y, next.height + step);
    else if (event.shiftKey && event.key === 'ArrowUp')
      next.height = Math.max(0.02, next.height - step);
    else if (event.key === 'ArrowRight') next.x = Math.min(1 - next.width, next.x + step);
    else if (event.key === 'ArrowLeft') next.x = Math.max(0, next.x - step);
    else if (event.key === 'ArrowDown') next.y = Math.min(1 - next.height, next.y + step);
    else if (event.key === 'ArrowUp') next.y = Math.max(0, next.y - step);
    zones = { ...zones, [activeChannelId]: next };
  }

  $effect(() => {
    if (!open) {
      prefillLoaded = '';
      return;
    }
    const key = channels.map((channel) => channel.id).join('|');
    if (prefillLoaded === key) return;
    prefillLoaded = key;
    const saved = readPrefill();
    const ids = new Set(channels.map((channel) => channel.id));
    fades = saved?.fades ?? true;
    lightningIds = (saved?.lightning ?? []).filter((id) => ids.has(id));
    sirenIds = (saved?.siren ?? []).filter((id) => ids.has(id));
  });

  function toggleChannel(list: string[], id: string, assign: (next: string[]) => void) {
    assign(list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  }

  function start() {
    if (busy || !channels.length || channels.some((channel) => !zones[channel.id])) return;
    const lightningChannels = lightningIds.filter((id) =>
      channels.some((channel) => channel.id === id)
    );
    const sirenChannels = sirenIds.filter((id) => channels.some((channel) => channel.id === id));
    try {
      localStorage.setItem(
        PREFILL_KEY,
        JSON.stringify({ fades, lightning: lightningChannels, siren: sirenChannels })
      );
    } catch {
      // The prefill still runs if the browser refuses storage.
    }
    onstart({
      sampleRateFps: 1,
      centerExclusionPercent: Math.max(0, Math.min(90, centerExclusionPercent)),
      zones: channels.map((channel) => zones[channel.id]),
      fades,
      lightningChannels,
      sirenChannels,
    });
  }

  async function saveTrackForAnalysis(): Promise<void> {
    if (savingTrackForAnalysis) return;
    savingTrackForAnalysis = true;
    illuminationError = '';
    try {
      const saved = await onSaveTrack();
      if (!saved || trackDirty || !trackUpdatedAt)
        illuminationError =
          'Save did not establish a current server track revision. Resolve the save issue before submitting LiMo work.';
    } catch (cause) {
      illuminationError =
        cause instanceof Error ? cause.message : 'Could not save this track before analysis.';
    } finally {
      savingTrackForAnalysis = false;
    }
  }

  function storePairingChallenge(challenge: SceneIlluminationPairing): void {
    try {
      localStorage.setItem(PAIRING_STORAGE_KEY, JSON.stringify(challenge));
    } catch {
      pairingError =
        'Could not persist the short-lived pairing challenge. Keep this dialog open or cancel the challenge.';
    }
  }

  function clearPairingChallenge(): void {
    try {
      localStorage.removeItem(PAIRING_STORAGE_KEY);
    } catch {
      /* optional browser storage */
    }
    pairingChallenge = null;
    pairingCancelCodeRequired = false;
    pairingCancelBootstrapCode = '';
  }

  function pairingCancelNeedsCurrentCode(cause: unknown): boolean {
    const errorCode =
      cause instanceof SceneIlluminationApiError
        ? cause.errorCode
        : typeof cause === 'object' && cause !== null && 'errorCode' in cause
          ? String((cause as { errorCode?: unknown }).errorCode ?? '')
          : '';
    return ['bootstrap_proof_required', 'bootstrap_proof_expired'].includes(errorCode ?? '');
  }

  function canRetryPendingPairing(configuration = workerConfig): boolean {
    return Boolean(
      configuration?.pairingPending &&
      configuration.pairingId &&
      !configuration.pairingExpired &&
      !['expired', 'confirming', 'confirmed'].includes(configuration.pairingState ?? '') &&
      !['canceling-pair', 'pending-revoking'].includes(configuration.pairingLifecycleState ?? '')
    );
  }

  function rememberUnconfirmedWorkerRevocation(message?: string): void {
    localForgetWarning = true;
    localForgetWarningMessage = message || LOCAL_FORGET_WARNING_FALLBACK;
    try {
      localStorage.setItem(LOCAL_FORGET_WARNING_KEY, 'unconfirmed');
    } catch {
      /* the plugin's persistent status remains the source of truth when browser storage is unavailable */
    }
  }

  function reconcileWorkerConfiguration(configuration: SceneIlluminationWorkerConfig): void {
    workerConfig = configuration;
    if (
      configuration.localPairingForgotten === true ||
      configuration.workerRevocationUnconfirmed === true ||
      configuration.errorCode === 'worker_revocation_unconfirmed'
    )
      rememberUnconfirmedWorkerRevocation(
        configuration.workerRevocationWarning || configuration.message
      );
    if (pairingCancelNeedsCurrentCode(configuration)) {
      pairingCancelCodeRequired = true;
      pairingCancelBootstrapCode = '';
    }
    const challenge = pairingChallenge;
    if (!configuration.pairingPending && !pairingCanceling) {
      pairingCancelCodeRequired = false;
      pairingCancelBootstrapCode = '';
    }
    if (configuration.pairingPending) {
      if (!configuration.pairingId || !configuration.expiresAt || !configuration.worker) {
        pairingBaseUrl = configuration.baseUrl || pairingBaseUrl;
        pairingError = canRetryPendingPairing(configuration)
          ? 'The plugin retained a durable pairing reservation before recording a worker identity. Enter the current short-lived bootstrap code from this same worker; if the prior code expired, request a fresh one from this worker. The plugin reuses its reservation. Do not start a different pairing.'
          : 'The plugin reports a pending or reconciling pairing without a confirmable worker identity. Do not confirm it; cancel or reconcile this state first.';
        if (configuration.pairingLifecycleState === 'canceling-pair')
          pairingMessage =
            configuration.message ||
            'Cancellation reconciliation is pending; retry cancel with the current worker code if requested.';
        return;
      }
      const restored = {
        pairingId: configuration.pairingId,
        workerId: configuration.worker.workerId,
        workerFingerprint: configuration.worker.workerFingerprint,
        expiresAt: configuration.expiresAt,
      };
      if (
        !challenge ||
        challenge.pairingId !== restored.pairingId ||
        challenge.workerFingerprint !== restored.workerFingerprint
      )
        pairingChallenge = restored;
      storePairingChallenge(restored);
      if (configuration.pairingExpired || configuration.pairingState === 'expired')
        pairingMessage =
          configuration.message ||
          'This pending worker pairing expired; cancel or reconcile it before starting another.';
      else if (['confirming', 'confirmed'].includes(configuration.pairingState ?? ''))
        pairingMessage =
          configuration.message ||
          'Worker confirmation is being reconciled. Retry confirmation only after checking the displayed identity.';
      else if (configuration.message) pairingMessage = configuration.message;
      return;
    }
    if (configuration.paired && configuration.worker) {
      if (
        challenge &&
        (challenge.workerId !== configuration.worker.workerId ||
          challenge.workerFingerprint !== configuration.worker.workerFingerprint)
      ) {
        clearPairingChallenge();
        confirmedWorker = null;
        pairingError =
          'The plugin is paired to a different worker identity than the saved challenge. The old challenge was not confirmed.';
        return;
      }
      confirmedWorker = {
        workerId: configuration.worker.workerId,
        workerFingerprint: configuration.worker.workerFingerprint,
      };
      if (challenge) clearPairingChallenge();
      pairingMessage =
        configuration.message ||
        `The plugin reports the previously confirmed worker ${configuration.worker.workerId}.`;
      return;
    }
    if (challenge) {
      clearPairingChallenge();
      pairingMessage =
        configuration.message ||
        'The plugin no longer has this pending pairing. Start again only with a fresh worker code.';
    } else if (configuration.message) {
      pairingMessage = configuration.message;
    }
  }

  async function beginPairing(reuseDurableReservation = false): Promise<void> {
    if (pairingSubmitting || pairingChallenge) return;
    pairingSubmitting = true;
    pairingError = '';
    pairingMessage = '';
    try {
      const challenge = await startSceneIlluminationPairing(
        pairingBaseUrl.trim(),
        bootstrapCode.trim(),
        reuseDurableReservation
      );
      pairingChallenge = challenge;
      storePairingChallenge(challenge);
      pairingMessage =
        'Challenge received. Compare the worker identity below, then confirm only if it matches the intended local worker.';
    } catch (cause) {
      const failure =
        cause instanceof Error ? cause.message : 'Worker pairing could not be started.';
      pairingError = failure;
      if (
        failure.startsWith('Enter the local worker address') ||
        failure.startsWith('Enter the short-lived worker pairing code') ||
        failure.includes('loopback worker URL')
      )
        return;
      try {
        const configuration = await fetchSceneIlluminationWorkerConfig();
        reconcileWorkerConfiguration(configuration);
        if (configuration.pairingPending && pairingChallenge)
          pairingError = `${failure} The plugin retained a durable pending identity; verify it below before confirming or canceling.`;
        else if (canRetryPendingPairing(configuration))
          pairingError = `${failure} The plugin retained the same durable reservation. Re-enter its same unexpired short-lived bootstrap code to retry, or cancel it.`;
        else if (configuration.paired && confirmedWorker)
          pairingError = `${failure} The plugin reports a previously confirmed worker; verify its displayed identity before using it.`;
        else if (configuration.paired) {
          if (!pairingError.includes('different worker identity'))
            pairingError = `${failure} The plugin reports a paired worker but its identity could not be reconciled.`;
        } else if (configuration.message) pairingError = `${failure} ${configuration.message}`;
        else
          pairingError = `${failure} No pending pairing was found; obtain a fresh short-lived code before retrying.`;
      } catch (statusError) {
        pairingError = `${failure} Pairing status could not be reconciled: ${statusError instanceof Error ? statusError.message : 'worker status unavailable'}`;
      }
    } finally {
      bootstrapCode = '';
      pairingSubmitting = false;
    }
  }

  async function confirmPairing(): Promise<void> {
    const challenge = pairingChallenge;
    if (!challenge || pairingExpired || pairingConfirming) return;
    pairingConfirming = true;
    pairingError = '';
    try {
      const confirmation = await confirmSceneIlluminationPairing(
        challenge.pairingId,
        challenge.workerId,
        challenge.workerFingerprint
      );
      if (
        !confirmation.paired ||
        confirmation.workerId !== challenge.workerId ||
        confirmation.workerFingerprint !== challenge.workerFingerprint
      )
        throw new Error(
          'The confirmed worker identity did not match the displayed challenge. Pairing is not trusted.'
        );
      confirmedWorker = {
        workerId: confirmation.workerId,
        workerFingerprint: confirmation.workerFingerprint,
      };
      workerConfig = {
        configured: true,
        endpointConfigured: true,
        paired: true,
        pairingPending: false,
        worker: {
          workerId: confirmation.workerId,
          workerFingerprint: confirmation.workerFingerprint,
          protocolVersion: '1',
        },
      };
      clearPairingChallenge();
      try {
        const config = await fetchSceneIlluminationWorkerConfig();
        workerConfig = config;
        if (
          !config.paired ||
          config.worker?.workerId !== confirmation.workerId ||
          config.worker.workerFingerprint !== confirmation.workerFingerprint
        ) {
          confirmedWorker = null;
          pairingMessage = '';
          pairingError =
            'The plugin confirmation and current worker registration do not identify the same worker. Setup is not considered complete.';
          return;
        }
        try {
          const capabilities = await fetchSceneIlluminationCapabilities();
          illuminationCapability = capabilities.engineState;
          capabilitiesWorkerId = capabilities.worker?.id ?? '';
          illuminationCanSubmit = capabilities.canSubmit ?? capabilities.engineState === 'ready';
          illuminationReason =
            capabilities.reason ||
            (capabilities.engineState === 'ready'
              ? 'Worker is ready.'
              : `Worker state: ${capabilities.engineState}.`);
        } catch (cause) {
          illuminationCapability = 'offline';
          illuminationCanSubmit = false;
          illuminationReason =
            cause instanceof Error ? cause.message : 'Worker status unavailable.';
        }
        pairingMessage = `Worker identity ${confirmation.workerId} was confirmed by the plugin. Its UUID-derived fingerprint is only a misconfiguration hint, not cryptographic protection. ${illuminationReason}`;
      } catch (cause) {
        pairingMessage = `The plugin confirmed worker ${confirmation.workerId}, but registration could not be reconciled: ${cause instanceof Error ? cause.message : 'worker status unavailable'}`;
      }
    } catch (cause) {
      const failure =
        cause instanceof Error ? cause.message : 'Worker identity confirmation failed.';
      pairingError = failure;
      try {
        const configuration = await fetchSceneIlluminationWorkerConfig();
        reconcileWorkerConfiguration(configuration);
        if (
          configuration.paired &&
          configuration.worker?.workerId === challenge.workerId &&
          configuration.worker.workerFingerprint === challenge.workerFingerprint
        ) {
          pairingError = '';
          pairingMessage = `The plugin confirms that worker ${challenge.workerId} was paired; the lost confirmation response was reconciled by exact identity. Verify readiness before submitting work.`;
          try {
            const capabilities = await fetchSceneIlluminationCapabilities();
            illuminationCapability = capabilities.engineState;
            capabilitiesWorkerId = capabilities.worker?.id ?? '';
            illuminationCanSubmit = capabilities.canSubmit ?? capabilities.engineState === 'ready';
            illuminationReason =
              capabilities.reason || `Worker state: ${capabilities.engineState}.`;
          } catch {
            illuminationCapability = 'offline';
            illuminationCanSubmit = false;
            illuminationReason = 'Worker readiness could not be reconciled.';
          }
        } else if (configuration.pairingPending) {
          pairingError = `${failure} The plugin still reports a pending challenge; compare the exact identity below, then retry confirmation or cancel.`;
        } else if (!configuration.paired) {
          pairingError = `${failure} The plugin no longer reports a confirmed pairing; no success is claimed.`;
        }
      } catch (statusError) {
        pairingError = `${failure} Confirmation status could not be reconciled: ${statusError instanceof Error ? statusError.message : 'worker status unavailable'}`;
      }
    } finally {
      pairingConfirming = false;
    }
  }

  async function cancelPairing(withBootstrapCode = false): Promise<void> {
    const challenge = pairingChallenge;
    if (!challenge || pairingCanceling) return;
    const bootstrapCode = withBootstrapCode ? pairingCancelBootstrapCode : undefined;
    pairingCanceling = true;
    pairingError = '';
    try {
      const cancellation = await cancelSceneIlluminationPairing(challenge.pairingId, bootstrapCode);
      if (pairingCancelNeedsCurrentCode(cancellation)) {
        localForgetAvailable = true;
        pairingCancelCodeRequired = true;
        pairingCancelBootstrapCode = '';
        pairingError = `${cancellation.message} Enter the current short-lived code shown by this worker to retry cancellation. Pending state remains until the plugin confirms cancellation.`;
        return;
      }
      if (!cancellation.canceled) {
        localForgetAvailable = true;
        pairingError = `${cancellation.message} The pending identity remains visible so cancellation can be retried after worker connectivity returns.`;
        return;
      }
      clearPairingChallenge();
      workerConfig = {
        configured: false,
        endpointConfigured: workerConfig?.endpointConfigured ?? true,
        paired: false,
        pairingPending: false,
        pairingState: 'none',
        workerRevoked: cancellation.workerRevoked,
        message: cancellation.message,
      };
      pairingMessage =
        cancellation.message ||
        (cancellation.workerRevoked
          ? 'Pending pairing was canceled and its worker credential revoked.'
          : 'Pending pairing was canceled locally; worker-side revocation was not confirmed.');
      void fetchSceneIlluminationWorkerConfig()
        .then(reconcileWorkerConfiguration)
        .catch(() => {
          /* confirmed local cancellation remains truthful if status refresh is temporarily unavailable */
        });
    } catch (cause) {
      localForgetAvailable = true;
      const failure =
        cause instanceof Error ? cause.message : 'The pending pairing could not be canceled.';
      if (pairingCancelNeedsCurrentCode(cause)) {
        pairingCancelCodeRequired = true;
        pairingCancelBootstrapCode = '';
        let pendingAfterError = true;
        try {
          const configuration = await fetchSceneIlluminationWorkerConfig();
          reconcileWorkerConfiguration(configuration);
          pendingAfterError = configuration.pairingPending === true;
        } catch {
          /* keep the pending identity visible even if status refresh is temporarily unavailable */
        }
        pairingCancelCodeRequired = pendingAfterError;
        pairingError = pendingAfterError
          ? `${failure} Enter the current short-lived code shown by this worker to retry cancellation. Pending state remains until the plugin confirms cancellation.`
          : `${failure} The plugin no longer reports a pending reservation; refresh its status before continuing.`;
        return;
      }
      pairingError = failure;
      try {
        const configuration = await fetchSceneIlluminationWorkerConfig();
        reconcileWorkerConfiguration(configuration);
        if (configuration.pairingPending)
          pairingError = `${failure} The plugin still retains the pending credential; retry cancellation after reconciling worker connectivity.`;
        else if (configuration.paired)
          pairingError = `${failure} The plugin reports a paired worker rather than a pending challenge; verify its identity before proceeding.`;
        else if (configuration.message) {
          pairingError = '';
          pairingMessage = configuration.message;
        } else {
          pairingError = `${failure} The plugin no longer reports this pending pairing; refresh status before starting over.`;
        }
      } catch (statusError) {
        pairingError = `${failure} Cancellation status could not be reconciled: ${statusError instanceof Error ? statusError.message : 'worker status unavailable'}`;
      }
    } finally {
      if (withBootstrapCode) pairingCancelBootstrapCode = '';
      pairingCanceling = false;
    }
  }

  async function reconcilePendingPairing(withBootstrapCode = false): Promise<void> {
    const pairingId = workerConfig?.pairingId;
    if (!pairingId || pairingCanceling) return;
    const bootstrapCode = withBootstrapCode ? pairingCancelBootstrapCode : undefined;
    pairingCanceling = true;
    pairingError = '';
    try {
      const cancellation = await cancelSceneIlluminationPairing(pairingId, bootstrapCode);
      if (pairingCancelNeedsCurrentCode(cancellation)) {
        localForgetAvailable = true;
        pairingCancelCodeRequired = true;
        pairingCancelBootstrapCode = '';
        pairingError = `${cancellation.message} Enter the current short-lived code shown by this worker to retry cancellation. Pending state remains until the plugin confirms cancellation.`;
        return;
      }
      if (!cancellation.canceled) {
        localForgetAvailable = true;
        pairingError = `${cancellation.message} The plugin still retains this pending pairing; retry after connectivity is restored.`;
        return;
      }
      workerConfig = await fetchSceneIlluminationWorkerConfig();
      pairingMessage = cancellation.message || 'The plugin canceled the pending pairing.';
    } catch (cause) {
      localForgetAvailable = true;
      const failure =
        cause instanceof Error ? cause.message : 'Pending pairing reconciliation failed.';
      if (pairingCancelNeedsCurrentCode(cause)) {
        pairingCancelCodeRequired = true;
        pairingCancelBootstrapCode = '';
        try {
          const configuration = await fetchSceneIlluminationWorkerConfig();
          reconcileWorkerConfiguration(configuration);
        } catch {
          /* keep retry state visible */
        }
        pairingCancelCodeRequired = true;
        pairingError = `${failure} Enter the current short-lived code shown by this worker to retry cancellation. Pending state remains until the plugin confirms cancellation.`;
        return;
      }
      try {
        const configuration = await fetchSceneIlluminationWorkerConfig();
        reconcileWorkerConfiguration(configuration);
        pairingError = configuration.pairingPending
          ? `${failure} Pending credential state remains on the plugin; retry reconciliation after connectivity is restored.`
          : `${failure} Plugin status was refreshed; do not assume worker-side revocation unless the response confirms it.`;
      } catch (statusError) {
        pairingError = `${failure} Status refresh failed: ${statusError instanceof Error ? statusError.message : 'worker status unavailable'}`;
      }
    } finally {
      if (withBootstrapCode) pairingCancelBootstrapCode = '';
      pairingCanceling = false;
    }
  }

  async function revokeWorker(): Promise<void> {
    if (!revokeConfirmation || pairingRevoking) return;
    pairingRevoking = true;
    pairingError = '';
    try {
      await revokeSceneIlluminationWorker();
    } catch (cause) {
      localForgetAvailable = true;
      pairingError =
        cause instanceof Error ? cause.message : 'Worker revocation could not be verified.';
      pairingRevoking = false;
      return;
    }
    workerConfig = { configured: false, paired: false, pairingPending: false, workerRevoked: true };
    confirmedWorker = null;
    capabilitiesWorkerId = '';
    localForgetAvailable = false;
    forgetConfirmation = false;
    revokeConfirmation = false;
    try {
      const capabilities = await fetchSceneIlluminationCapabilities();
      illuminationCapability = capabilities.engineState;
      illuminationCanSubmit = capabilities.canSubmit ?? capabilities.engineState === 'ready';
      illuminationReason = capabilities.reason || `Worker state: ${capabilities.engineState}.`;
      if (capabilities.engineState === 'unpaired')
        pairingMessage = 'The plugin reports that the worker pairing was revoked.';
      else
        pairingError = `Revocation was sent, but the plugin still reports ${capabilities.engineState}.`;
    } catch (cause) {
      illuminationCapability = 'unavailable';
      illuminationCanSubmit = false;
      illuminationReason = cause instanceof Error ? cause.message : 'Worker status unavailable.';
      pairingMessage =
        'The plugin confirmed worker-side revocation; readiness could not be checked.';
    } finally {
      pairingRevoking = false;
    }
  }

  async function forgetWorkerLocally(): Promise<void> {
    if (!forgetConfirmation || forgettingWorker) return;
    forgettingWorker = true;
    pairingError = '';
    try {
      const forgotten = await forgetSceneIlluminationWorkerLocally();
      workerConfig = forgotten;
      if (!forgotten.localPairingForgotten || forgotten.workerRevoked !== false)
        throw new Error(
          'The plugin did not confirm local-only forget with worker revocation explicitly unconfirmed.'
        );
      rememberUnconfirmedWorkerRevocation(forgotten.workerRevocationWarning || forgotten.message);
      clearPairingChallenge();
      confirmedWorker = null;
      capabilitiesWorkerId = '';
      localForgetAvailable = false;
      revokeConfirmation = false;
      forgetConfirmation = false;
      illuminationCapability = 'unpaired';
      illuminationCanSubmit = false;
      illuminationReason = 'No worker is paired in this plugin configuration.';
      pairingMessage =
        forgotten.message ||
        'Local pairing data was forgotten. Worker-side revocation is unconfirmed; the former worker may still accept its old credential.';
    } catch (cause) {
      pairingError =
        cause instanceof Error ? cause.message : 'Local pairing data could not be forgotten.';
    } finally {
      forgettingWorker = false;
    }
  }

  function illuminationScenes(): SceneIlluminationSelection[] {
    if (!sceneCuts || sceneCuts.status === 'running') return [];
    const duration = Math.round(sceneCuts.durationSeconds * 1000);
    if (!Number.isSafeInteger(duration) || duration <= 0) return [];
    const rawCuts = sceneCuts.cuts.map((seconds) => Math.round(seconds * 1000));
    if (rawCuts.some((time) => !Number.isSafeInteger(time) || time < 0 || time > duration))
      return [];
    const cuts = [...new Set(rawCuts)]
      .filter((time) => time > 0 && time < duration)
      .sort((a, b) => a - b);
    const boundaries = [0, ...cuts, duration];
    return boundaries
      .slice(0, -1)
      .map((startMs, index) => ({ startMs, endMs: boundaries[index + 1] }));
  }

  function sceneKey(scene: SceneIlluminationSelection): string {
    return `${scene.startMs}:${scene.endMs}`;
  }

  function remainingPairingTime(): string {
    if (!pairingChallenge) return '';
    return `${Math.max(0, Math.ceil((Date.parse(pairingChallenge.expiresAt) - pairingNow) / 1000))} seconds`;
  }

  function sceneRevisionKey(id: string): string {
    return `openlightfx.scene-illumination.job.v1:${id}`;
  }
  function pendingRequestKey(id: string): string {
    return `openlightfx.scene-illumination.pending.v1:${id}`;
  }
  function savedJobKey(id: string): string {
    return sceneRevisionKey(id);
  }

  type SavedIlluminationJob = {
    jobId: string;
    trackId: string;
    trackRevision: string;
    localTrackRevision: string;
  };

  function parseSavedJob(raw: string): SavedIlluminationJob | null {
    try {
      if (!raw.startsWith('{'))
        return { jobId: raw, trackId: '', trackRevision: '', localTrackRevision: '' };
      const parsed = JSON.parse(raw) as SavedIlluminationJob;
      return parsed && typeof parsed.jobId === 'string'
        ? {
            jobId: parsed.jobId,
            trackId: parsed.trackId ?? '',
            trackRevision: parsed.trackRevision ?? '',
            localTrackRevision: parsed.localTrackRevision ?? '',
          }
        : null;
    } catch {
      return null;
    }
  }

  function parseSavedPairing(raw: string): SceneIlluminationPairing | null {
    try {
      const value = JSON.parse(raw) as SceneIlluminationPairing;
      if (
        !value ||
        typeof value.pairingId !== 'string' ||
        typeof value.workerId !== 'string' ||
        typeof value.workerFingerprint !== 'string' ||
        typeof value.expiresAt !== 'string' ||
        !Number.isFinite(Date.parse(value.expiresAt))
      )
        return null;
      return value;
    } catch {
      return null;
    }
  }

  function parsePendingRequest(raw: string): PendingIlluminationRequest | null {
    try {
      const value = JSON.parse(raw) as PendingIlluminationRequest;
      if (
        !value ||
        typeof value.itemId !== 'string' ||
        typeof value.idempotencyKey !== 'string' ||
        typeof value.expectedSourceRevision !== 'string' ||
        typeof value.expectedBoundaryRevision !== 'string' ||
        typeof value.layout !== 'string' ||
        typeof value.trackId !== 'string' ||
        typeof value.trackRevision !== 'string' ||
        typeof value.localTrackRevision !== 'string' ||
        value.intent !== 'private' ||
        !Array.isArray(value.selectedScenes) ||
        !value.selectedScenes.length ||
        !value.selectedScenes.every(
          (scene) =>
            Number.isSafeInteger(scene.startMs) &&
            Number.isSafeInteger(scene.endMs) &&
            scene.startMs >= 0 &&
            scene.endMs > scene.startMs
        )
      )
        return null;
      return value;
    } catch {
      return null;
    }
  }

  function rememberPending(request: PendingIlluminationRequest): void {
    // Persist before POST: any retry must reuse this key and exact request body.
    localStorage.setItem(pendingRequestKey(request.itemId), JSON.stringify(request));
    pendingRequest = request;
  }

  function clearPending(request: PendingIlluminationRequest): boolean {
    try {
      localStorage.removeItem(pendingRequestKey(request.itemId));
    } catch {
      illuminationError =
        'The server response arrived, but the saved retry key could not be cleared. Retry the same request to recover safely.';
      return false;
    }
    if (pendingRequest?.idempotencyKey === request.idempotencyKey) pendingRequest = null;
    return true;
  }

  function rememberJob(
    job: SceneIlluminationJob,
    localRevision = submittedLocalTrackRevision
  ): void {
    try {
      localStorage.setItem(
        savedJobKey(job.itemId),
        JSON.stringify({
          jobId: job.id,
          trackId: job.trackId,
          trackRevision: job.trackRevision,
          localTrackRevision: localRevision,
        } satisfies SavedIlluminationJob)
      );
      if (job.itemId === itemId) {
        savedJobId = job.id;
        submittedLocalTrackRevision = localRevision;
        submittedServerTrackRevision = job.trackRevision;
      }
    } catch {
      /* server job remains durable */
    }
  }

  function terminalJob(job: SceneIlluminationJob): boolean {
    return ['completed', 'failed', 'canceled', 'cancelled'].includes(
      (job.state || job.status).toLowerCase()
    );
  }

  function activeJob(job: SceneIlluminationJob): boolean {
    return !terminalJob(job);
  }

  async function loadJobResult(job: SceneIlluminationJob): Promise<void> {
    if (!job.resultAvailable || resultLoadJobId === job.id || illuminationResult?.jobId === job.id)
      return;
    resultLoadJobId = job.id;
    try {
      const result = await fetchSceneIlluminationResult(job.id);
      if (illuminationJob?.id === job.id) {
        illuminationResult = result;
        reviewError = '';
      }
    } catch (cause) {
      if (illuminationJob?.id === job.id)
        illuminationError =
          cause instanceof Error ? cause.message : 'Could not load the review result.';
    } finally {
      if (resultLoadJobId === job.id) resultLoadJobId = '';
    }
  }

  async function refreshJob(jobId: string): Promise<void> {
    const job = await fetchSceneIllumination(jobId);
    if (job.itemId !== itemId) throw new Error('The saved job belongs to another movie.');
    illuminationJob = job;
    rememberJob(job);
    if (job.resultAvailable) void loadJobResult(job);
    else if (activeJob(job)) startPolling(job.id);
  }

  function startPolling(jobId: string): void {
    if (pollingJobId === jobId) return;
    pollingJobId = jobId;
    const epoch = ++illuminationPollEpoch;
    void pollIllumination(jobId, epoch);
  }

  async function pollIllumination(jobId: string, epoch: number): Promise<void> {
    let delayMs = 900;
    while (
      epoch === illuminationPollEpoch &&
      illuminationJob?.id === jobId &&
      activeJob(illuminationJob)
    ) {
      await new Promise((resolve) => window.setTimeout(resolve, delayMs));
      if (epoch !== illuminationPollEpoch || illuminationJob?.id !== jobId) return;
      try {
        const update = await fetchSceneIllumination(jobId);
        if (epoch !== illuminationPollEpoch || illuminationJob?.id !== jobId) return;
        illuminationJob = update;
        rememberJob(update);
        illuminationError = '';
        delayMs = 900;
        if (update.resultAvailable) await loadJobResult(update);
      } catch (cause) {
        if (epoch !== illuminationPollEpoch || illuminationJob?.id !== jobId) return;
        illuminationError =
          cause instanceof Error
            ? cause.message
            : 'Job status is temporarily unavailable; retrying.';
        delayMs = Math.min(15_000, delayMs * 2);
      }
    }
    if (pollingJobId === jobId) pollingJobId = '';
  }

  async function submitIllumination(): Promise<void> {
    if (
      illuminationSubmitting ||
      illuminationRestoring ||
      (illuminationJob && activeJob(illuminationJob) && !pendingRequest)
    )
      return;
    illuminationSubmitting = true;
    illuminationError = '';
    appliedResultId = '';
    appliedSummary = null;
    if (!pendingRequest) allowPartial = false;
    let request = pendingRequest;
    const requestEpoch = ++submissionEpoch;
    const initialItemId = itemId;
    try {
      if (!request) {
        const scenes = illuminationScenes();
        if (
          !itemId ||
          !track ||
          !scenes.length ||
          !sceneCuts?.sourceRevision ||
          !sceneCuts.boundaryRevision
        )
          throw new Error('Current proxy and authoritative scene revisions are required.');
        if (!trackUpdatedAt || trackDirty)
          throw new Error(
            'Save this track first. LiMo jobs are bound to its server UpdatedAt revision.'
          );
        if (!proxyReady)
          throw new Error('Wait for the edit proxy to finish before submitting scene work.');
        const localRevision = await trackRevision(track);
        if (itemId !== initialItemId || requestEpoch !== submissionEpoch) return;
        request = {
          itemId,
          idempotencyKey: createSceneIlluminationIdempotencyKey(),
          selectedScenes: scenes,
          expectedSourceRevision: sceneCuts.sourceRevision,
          expectedBoundaryRevision: sceneCuts.boundaryRevision,
          layout: track.metadata.channelLayout ?? '',
          trackId,
          trackRevision: trackUpdatedAt,
          localTrackRevision: localRevision,
          intent: 'private',
        };
        rememberPending(request);
      }
      if (request.itemId !== itemId)
        throw new Error('This pending request belongs to a different movie.');
      submittedLocalTrackRevision = request.localTrackRevision;
      submittedServerTrackRevision = request.trackRevision;
      const job = await startSceneIllumination(
        request.itemId,
        request.idempotencyKey,
        request.selectedScenes,
        request
      );
      clearPending(request);
      rememberJob(job, request.localTrackRevision);
      if (itemId !== request.itemId || requestEpoch !== submissionEpoch) return;
      illuminationJob = job;
      illuminationResult = null;
      if (job.resultAvailable) void loadJobResult(job);
      else if (activeJob(job)) startPolling(job.id);
    } catch (cause) {
      const definitive =
        cause instanceof SceneIlluminationApiError &&
        cause.status >= 400 &&
        cause.status < 500 &&
        ![401, 403, 408, 425, 429].includes(cause.status);
      const cleared = request && definitive ? clearPending(request) : false;
      if (requestEpoch === submissionEpoch && itemId === (request?.itemId ?? initialItemId)) {
        if (definitive && cleared) {
          onRefreshScenes();
          illuminationError = `${(cause as Error).message} Movie information is being refreshed before retrying.`;
        } else if (definitive) {
          illuminationError = `${(cause as Error).message} The server rejected the request, but its retry identity could not be cleared; retry it before choosing different scenes.`;
        } else {
          illuminationError =
            cause instanceof Error ? cause.message : 'Could not submit the selected scenes.';
        }
      }
    } finally {
      if (requestEpoch === submissionEpoch) illuminationSubmitting = false;
    }
  }

  async function cancelIllumination(): Promise<void> {
    const jobId = illuminationJob?.id ?? savedJobId;
    const requestItemId = itemId;
    if (!jobId || (illuminationJob && !activeJob(illuminationJob)) || illuminationCanceling) return;
    const cancelEpoch = ++illuminationCancelEpoch;
    const pollEpoch = ++illuminationPollEpoch;
    const stillCurrent = () =>
      cancelEpoch === illuminationCancelEpoch &&
      pollEpoch === illuminationPollEpoch &&
      itemId === requestItemId &&
      (illuminationJob?.id === jobId || (!illuminationJob && savedJobId === jobId));
    pollingJobId = '';
    illuminationCanceling = true;
    illuminationError = '';
    try {
      const updated = await cancelSceneIllumination(jobId);
      if (!stillCurrent()) return;
      if (updated.id !== jobId)
        throw new Error('The server returned a different cancellation job.');
      illuminationJob = updated;
      rememberJob(updated);
      if (activeJob(updated)) startPolling(updated.id);
    } catch (cause) {
      if (!stillCurrent()) return;
      illuminationError =
        cause instanceof Error
          ? cause.message
          : 'Cancellation is unconfirmed; job status polling will resume.';
      if (illuminationJob && activeJob(illuminationJob)) startPolling(illuminationJob.id);
      else if (savedJobId) void refreshJob(savedJobId).catch(() => {});
    } finally {
      if (cancelEpoch === illuminationCancelEpoch) illuminationCanceling = false;
    }
  }

  async function validateReview(allowPartial: boolean): Promise<string | null> {
    const job = illuminationJob;
    const response = illuminationResult;
    const result = response?.result;
    if (!job || !response?.available || !result || !track || !sceneCuts)
      return 'No completed merged result is available to review.';
    if (
      response.applyContractVersion !== 1 ||
      response.applyEligible !== true ||
      !result.applyAllowed ||
      !result.applyEligible ||
      !['ready', 'ready_partial'].includes(result.reviewState) ||
      (result.reviewState === 'ready_partial') !== result.partialOptInRequired
    )
      return 'The server has not authorized a versioned merged track-ready result; nothing can be applied.';
    if (response.jobId !== job.id || job.itemId !== itemId)
      return 'The result belongs to a different or expired job.';
    if (job.trackId !== trackId || job.layout !== track.metadata.channelLayout)
      return 'The open track identity or layout changed during analysis.';
    if (
      !trackUpdatedAt ||
      job.trackRevision !== trackUpdatedAt ||
      submittedServerTrackRevision !== job.trackRevision
    )
      return 'The server-saved track UpdatedAt revision changed during analysis.';
    if (
      job.sourceRevision !== sceneCuts.sourceRevision ||
      job.boundaryRevision !== sceneCuts.boundaryRevision
    )
      return 'The submitted job source or boundary revision is stale; refresh before applying.';
    const currentRevision = await trackRevision(track);
    if (!submittedLocalTrackRevision || currentRevision !== submittedLocalTrackRevision)
      return 'Local track edits changed after this job was submitted.';
    const context = {
      jobId: job.id,
      itemId,
      trackId,
      layout: track.metadata.channelLayout ?? '',
      channelIds: track.channels.map((channel) => channel.id),
      sourceRevision: sceneCuts.sourceRevision ?? '',
      boundaryRevision: sceneCuts.boundaryRevision ?? '',
      trackRevision: job.trackRevision,
      localTrackRevision: submittedLocalTrackRevision,
      selectedScenes: job.selectedScenes,
      movieDurationMs: Math.round(sceneCuts.durationSeconds * 1000),
      trackDurationMs: track.metadata.durationMs,
    };
    return validateSceneIlluminationReviewResult(result, context, allowPartial);
  }

  async function applyReviewedResult(): Promise<void> {
    const job = illuminationJob;
    const result = illuminationResult;
    if (!result?.available || applyingResult || !job) return;
    applyingResult = true;
    reviewError = '';
    try {
      const validationError = await validateReview(allowPartial);
      if (validationError) {
        reviewError = validationError;
        return;
      }
      const mergePlan =
        track && result.result
          ? planSceneIlluminationMerge(track, result.result, minSpacingMs)
          : null;
      const message = await onapply(
        result,
        allowPartial,
        job.selectedScenes,
        submittedLocalTrackRevision,
        job.trackRevision
      );
      if (message) reviewError = message;
      else {
        appliedResultId = job.id;
        appliedSummary = {
          jobId: job.id,
          added: mergePlan?.keyframes.length ?? 0,
          skipped: mergePlan?.skippedCollisions ?? 0,
          unsafe: mergePlan?.skippedUnsafeRanges ?? 0,
        };
      }
    } catch (cause) {
      reviewError =
        cause instanceof Error ? cause.message : 'The reviewed result could not be applied.';
    } finally {
      applyingResult = false;
    }
  }

  function sceneLabel(scene: SceneIlluminationSelection, index: number): string {
    return `Scene ${index + 1}: ${clockPrecise(scene.startMs)} – ${clockPrecise(scene.endMs)}`;
  }

  function clockPrecise(ms: number): string {
    const seconds = Math.floor(Math.max(0, ms) / 1000);
    return `${clock(ms)}.${String(Math.round(ms) % 1000).padStart(3, '0')}`;
  }

  function clock(ms: number): string {
    const seconds = Math.floor(Math.max(0, ms) / 1000);
    return `${Math.floor(seconds / 3600)}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }
</script>

<Modal
  {open}
  title={busy ? 'Generating track keyframes' : 'Pre-fill track'}
  size="lg"
  dismissible={!busy}
  {onclose}
>
  {#if busy}
    <div class="progress-state" role="status" aria-live="polite">
      <p>
        Analyzing the movie as quickly as the server can process it. This job cannot be canceled.
      </p>
      <progress max="1" value={progress}></progress>
      <div class="progress-label">
        <span>{Math.round(progress * 100)}%</span><span
          >{clock(throughMs)} / {clock(durationMs)}</span
        >
      </div>
      <p>
        Each scene is filled with its dominant color as the scene finishes. Scene transitions are
        marked on the timeline.
      </p>
    </div>
  {:else}
    <div class="method-tabs" role="group" aria-label="Pre-fill method">
      <button
        type="button"
        aria-pressed={selectedMethod === 'zones'}
        onclick={() => (selectedMethod = 'zones')}>Screen zones</button
      >
      <button
        type="button"
        aria-pressed={selectedMethod === 'illumination'}
        onclick={() => (selectedMethod = 'illumination')}>Scene illumination (optional)</button
      >
    </div>
    {#if selectedMethod === 'illumination'}
      <section class="illumination-panel" aria-labelledby="illumination-title">
        <h3 id="illumination-title">Optional LiMo scene illumination</h3>
        <p>
          Analyze the whole movie, using existing scene markers when available. This estimates
          directional light and plausible off-screen illumination, but cannot guarantee hidden-light
          accuracy. Jobs are server-owned and remain available if Studio closes.
        </p>
        <p class="worker-state" role="status" aria-live="polite">Worker: {illuminationReason}</p>
        <section class="worker-setup" aria-labelledby="worker-setup-title">
          <h4 id="worker-setup-title">Optional worker setup</h4>
          <p>
            Pair with a short-lived code from the worker. Studio never asks for a long-lived token,
            Emby key, JSON, or Conda configuration.
          </p>
          <p>{PAIRING_CODE_STORAGE_NOTE}</p>
          <p>
            The fingerprint is derived from the worker UUID and only helps spot misconfiguration; it
            is not cryptographic proof or transport protection. This plugin's pairing is
            loopback-only. Remote workers require an already authenticated TLS/VPN route and are not
            supported by this plugin yet.
          </p>
          {#if localForgetWarning}
            <p class="worker-error notice" role="alert">
              <strong>Warning: worker revocation is unconfirmed.</strong>
              {localForgetWarningMessage || LOCAL_FORGET_WARNING_FALLBACK}
            </p>
          {/if}
          {#if pairingError}<p class="worker-error" role="alert">{pairingError}</p>{/if}
          {#if pairingMessage}<p role="status">{pairingMessage}</p>{/if}
          {#if pairingChallenge}
            <div class="pairing-identity" aria-live="polite">
              <strong>Confirm the intended worker before pairing</strong>
              <span>Worker ID: {pairingChallenge.workerId}</span>
              <code>Fingerprint hint: {pairingChallenge.workerFingerprint}</code>
              <span
                >Challenge expires in {remainingPairingTime()} ({pairingChallenge.expiresAt})</span
              >
              {#if pairingExpired}<p class="worker-error">
                  This challenge has expired. Start a new pairing request; do not confirm it.
                </p>{/if}
            </div>
            {#if pairingCancelCodeRequired}
              <label>
                Current short-lived worker bootstrap code
                <input
                  type="password"
                  autocomplete="one-time-code"
                  bind:value={pairingCancelBootstrapCode}
                />
              </label>
              <Button
                variant="secondary"
                disabled={pairingCanceling || !pairingCancelBootstrapCode.trim()}
                onclick={() => void cancelPairing(true)}
                >{pairingCanceling
                  ? 'Retrying cancellation…'
                  : 'Retry cancellation with current code'}</Button
              >
            {/if}
            <div class="pairing-actions">
              <Button
                disabled={pairingConfirming || pairingExpired}
                onclick={() => void confirmPairing()}
                >{pairingConfirming ? 'Confirming…' : 'Confirm this worker'}</Button
              >
              <Button
                variant="secondary"
                disabled={pairingCanceling}
                onclick={() => void cancelPairing()}
                >{pairingCanceling ? 'Canceling…' : 'Cancel pairing'}</Button
              >
            </div>
            {#if localForgetAvailable}
              {#if forgetConfirmation}
                <p class="worker-error" role="alert">
                  Local forget clears this pending pairing only. It does NOT revoke the credential
                  at the worker; delayed confirmation or already-submitted work may still continue.
                </p>
                <div class="pairing-actions">
                  <Button
                    variant="secondary"
                    disabled={forgettingWorker}
                    onclick={() => (forgetConfirmation = false)}
                  >
                    Keep pending pairing
                  </Button>
                  <Button
                    variant="danger"
                    disabled={forgettingWorker}
                    onclick={() => void forgetWorkerLocally()}
                  >
                    Forget locally (no remote revoke)
                  </Button>
                </div>
              {:else}
                <Button variant="secondary" onclick={() => (forgetConfirmation = true)}>
                  Forget local pairing…
                </Button>
              {/if}
            {/if}
          {:else if workerConfig?.configured}
            <p role="status">
              Worker registered at {workerConfig.baseUrl ||
                'the configured local address'}{#if confirmedWorker}
                · confirmed worker {confirmedWorker.workerId}{:else if illuminationCapability === 'ready' && capabilitiesWorkerId}
                · server reports worker {capabilitiesWorkerId}{/if}
            </p>
            {#if forgetConfirmation}
              <p class="worker-error" role="alert">
                This only forgets the pairing stored by Studio/plugin. It does NOT revoke the
                credential at the worker; the old worker may still accept it. Use this only after
                replacing or permanently losing the worker, then pair the intended worker again.
              </p>
              <div class="pairing-actions">
                <Button
                  variant="secondary"
                  disabled={forgettingWorker}
                  onclick={() => (forgetConfirmation = false)}>Keep local pairing</Button
                >
                <Button
                  variant="danger"
                  disabled={forgettingWorker}
                  onclick={() => void forgetWorkerLocally()}
                  >{forgettingWorker
                    ? 'Forgetting locally…'
                    : 'Forget locally (no remote revoke)'}</Button
                >
              </div>
            {:else if revokeConfirmation}
              <p>
                Revocation asks the worker to invalidate its credential. Existing tracks remain
                available; if the worker has been replaced, local-forget recovery will be offered
                only after remote revocation fails.
              </p>
              <div class="pairing-actions">
                <Button
                  variant="secondary"
                  disabled={pairingRevoking}
                  onclick={() => (revokeConfirmation = false)}>Keep worker</Button
                >
                <Button
                  variant="danger"
                  disabled={pairingRevoking}
                  onclick={() => void revokeWorker()}
                  >{pairingRevoking ? 'Revoking…' : 'Yes, revoke worker'}</Button
                >
              </div>
              {#if localForgetAvailable}
                <Button variant="secondary" onclick={() => (forgetConfirmation = true)}
                  >Forget local pairing…</Button
                >
              {/if}
            {:else}
              <Button variant="secondary" onclick={() => (revokeConfirmation = true)}
                >Revoke worker connection…</Button
              >
              {#if localForgetAvailable}
                <Button variant="secondary" onclick={() => (forgetConfirmation = true)}
                  >Forget local pairing…</Button
                >
              {/if}
            {/if}
          {:else if workerConfig?.pairingPending}
            {#if canRetryPendingPairing(workerConfig)}
              <p class="worker-state" role="status">
                The plugin has a durable pairing reservation but no worker identity was saved yet.
                Enter this same worker's current short-lived code (request a fresh code from this
                worker if the old one expired); the plugin reuses its request ID and protected
                credential. Do not use a different worker or start another pairing.
              </p>
              <label
                >Local worker address
                <input
                  type="url"
                  autocomplete="url"
                  value={pairingBaseUrl || workerConfig.baseUrl || ''}
                  oninput={(event) => (pairingBaseUrl = event.currentTarget.value)}
                />
              </label>
              {#if workerConfig.bootstrapCodeAvailable}
                <p class="worker-state" role="status">
                  The plugin has a protected copy of the pending bootstrap code. Studio will reuse
                  the same durable reservation without reading or displaying that secret.
                </p>
                <Button
                  disabled={pairingSubmitting || !pairingBaseUrl.trim()}
                  onclick={() => void beginPairing(true)}
                  >{pairingSubmitting
                    ? 'Retrying reservation…'
                    : 'Retry same pairing reservation'}</Button
                >
              {:else}
                <label
                  >Current short-lived bootstrap code from this same worker
                  <input type="password" autocomplete="one-time-code" bind:value={bootstrapCode} />
                </label>
                <Button
                  disabled={pairingSubmitting || !pairingBaseUrl.trim() || !bootstrapCode.trim()}
                  onclick={() => void beginPairing(true)}
                  >{pairingSubmitting
                    ? 'Retrying reservation…'
                    : 'Retry same pairing reservation'}</Button
                >
              {/if}
            {:else}
              <p class="worker-error" role="alert">
                The plugin reports a pending or reconciling pairing without a confirmable worker
                identity. Do not confirm or start a different pairing; cancel or reconcile this
                state first.
              </p>
            {/if}
            {#if pairingCancelCodeRequired}
              <label>
                Current short-lived worker bootstrap code
                <input
                  type="password"
                  autocomplete="one-time-code"
                  bind:value={pairingCancelBootstrapCode}
                />
              </label>
              <Button
                variant="secondary"
                disabled={pairingCanceling || !pairingCancelBootstrapCode.trim()}
                onclick={() => void reconcilePendingPairing(true)}
                >{pairingCanceling
                  ? 'Retrying cancellation…'
                  : 'Retry cancellation with current code'}</Button
              >
            {/if}
            <Button
              variant="secondary"
              disabled={pairingCanceling || !workerConfig.pairingId}
              onclick={() => void reconcilePendingPairing()}
              >{pairingCanceling ? 'Reconciling…' : 'Cancel pending pairing'}</Button
            >
            {#if localForgetAvailable}
              {#if forgetConfirmation}
                <p class="worker-error" role="alert">
                  Local forget clears this pending reservation only. It does NOT revoke the
                  credential at the worker; delayed confirmation or already-submitted work may still
                  continue.
                </p>
                <div class="pairing-actions">
                  <Button
                    variant="secondary"
                    disabled={forgettingWorker}
                    onclick={() => (forgetConfirmation = false)}
                  >
                    Keep pending pairing
                  </Button>
                  <Button
                    variant="danger"
                    disabled={forgettingWorker}
                    onclick={() => void forgetWorkerLocally()}
                  >
                    Forget locally (no remote revoke)
                  </Button>
                </div>
              {:else}
                <Button variant="secondary" onclick={() => (forgetConfirmation = true)}>
                  Forget local pairing…
                </Button>
              {/if}
            {/if}
          {:else}
            <label
              >Local worker address
              <input
                type="url"
                autocomplete="url"
                placeholder="http://127.0.0.1:9201"
                bind:value={pairingBaseUrl}
              />
            </label>
            <label
              >Short-lived bootstrap code
              <input type="password" autocomplete="one-time-code" bind:value={bootstrapCode} />
            </label>
            <Button
              disabled={pairingSubmitting || !pairingBaseUrl.trim() || !bootstrapCode.trim()}
              onclick={() => void beginPairing()}
              >{pairingSubmitting ? 'Requesting challenge…' : 'Pair optional worker'}</Button
            >
          {/if}
        </section>
        {#if !trackUpdatedAt || trackDirty}
          <div class="job-card" role="status">
            <strong>Save the track before analysis</strong>
            <span
              >LiMo jobs are bound to the plugin's saved track UpdatedAt revision. Save any local
              edits first; applying is disabled if the track later changes.</span
            >
            <Button
              variant="secondary"
              disabled={savingTrackForAnalysis || !track}
              onclick={() => void saveTrackForAnalysis()}
              >{savingTrackForAnalysis ? 'Saving…' : 'Save track first'}</Button
            >
          </div>
        {/if}
        {#if pendingRequest}
          <div class="job-card" role="status">
            <strong>Submission response not confirmed</strong>
            <span
              >Retry uses the same saved request key and exact scene/source/track identity to
              recover rather than duplicate work.</span
            >
            <Button
              disabled={illuminationSubmitting || illuminationRestoring}
              onclick={() => void submitIllumination()}
              >{illuminationSubmitting ? 'Retrying…' : 'Retry / recover submission'}</Button
            >
          </div>
        {/if}
        {#if sceneCuts?.status === 'running'}
          <p class="worker-state" role="status">
            Wait for scene detection to finish, then analyze the whole movie.
          </p>
        {:else if !sceneCuts?.sourceRevision || !sceneCuts?.boundaryRevision || illuminationScenes().length === 0}
          <p class="worker-state" role="status">
            Movie timing is not ready yet. Wait for the edit proxy or refresh movie information.
          </p>
        {:else}
          <p class="hint" role="status">
            {illuminationScenes().length > 1
              ? `The whole movie will be analyzed using ${illuminationScenes().length} existing scenes.`
              : 'No scene boundaries are available; the whole movie will be analyzed.'}
          </p>
        {/if}
        {#if illuminationError}<p class="worker-error" role="alert">{illuminationError}</p>{/if}
        {#if illuminationJob}
          <div class="job-card" aria-live="polite">
            <strong>Job {illuminationJob.state || illuminationJob.status}</strong>
            <span
              >{illuminationJob.message ||
                illuminationJob.error ||
                illuminationJob.errorCode ||
                'Waiting for server status.'}</span
            >
            <span
              >{illuminationJob.scenes.resolved} of {illuminationJob.scenes.total} scenes resolved · {illuminationJob
                .scenes.unresolved} unresolved · worker: {illuminationJob.workerStatus}</span
            >
            {#if illuminationJob.errorCode}<p class="worker-error">
                {illuminationJob.errorCode}: {illuminationJob.error || illuminationJob.message}
              </p>{/if}
            {#if illuminationJob.state === 'canceling'}
              <p role="status">
                Cancellation requested; waiting for the worker's safe-boundary acknowledgment.
              </p>
            {:else if activeJob(illuminationJob)}
              <Button
                variant="secondary"
                disabled={illuminationCanceling}
                onclick={() => void cancelIllumination()}
                >{illuminationCanceling ? 'Canceling…' : 'Cancel job'}</Button
              >
            {/if}
          </div>
        {:else if savedJobId}
          <div class="job-card" aria-live="polite">
            <strong>Saved server job status is not loaded</strong>
            <Button
              variant="secondary"
              disabled={illuminationRestoring}
              onclick={() => void refreshJob(savedJobId)}
              >{illuminationRestoring ? 'Refreshing…' : 'Refresh job status'}</Button
            >
            <Button
              variant="secondary"
              disabled={illuminationCanceling}
              onclick={() => void cancelIllumination()}
              >{illuminationCanceling ? 'Canceling…' : 'Cancel saved job'}</Button
            >
          </div>
        {/if}
        {#if illuminationJob?.state === 'completed' && !illuminationResult?.available}
          <p class="worker-state" role="status">
            The server completed the job but has no available review result. No track changes were
            made.
          </p>
          <Button variant="secondary" onclick={() => void loadJobResult(illuminationJob!)}
            >Refresh review result</Button
          >
        {/if}
        {#if illuminationResult?.available && illuminationJob}
          {@const mergedResult = illuminationResult.result}
          {@const details = mergedResult?.sceneDetails ?? []}
          {@const partial =
            !!mergedResult &&
            (mergedResult.partialOptInRequired ||
              relevantUnresolvedRanges(mergedResult).length > 0)}
          {@const trackDurationMs = track?.metadata.durationMs ?? 0}
          {@const trackDurationValid = Number.isSafeInteger(trackDurationMs) && trackDurationMs > 0}
          {@const trackDurationClipsScope =
            !!mergedResult &&
            trackDurationValid &&
            mergedResult.selectedScenes.some((scene) => scene.endMs > trackDurationMs)}
          {@const serverAuthorized =
            illuminationResult.applyContractVersion === 1 &&
            illuminationResult.applyEligible === true &&
            mergedResult?.applyAllowed === true &&
            mergedResult.applyEligible === true &&
            ['ready', 'ready_partial'].includes(mergedResult.reviewState) &&
            (mergedResult.reviewState === 'ready_partial') === mergedResult.partialOptInRequired}
          {@const mergePlan =
            appliedSummary?.jobId === illuminationJob.id
              ? null
              : track && mergedResult && trackDurationValid
                ? planSceneIlluminationMerge(track, mergedResult, minSpacingMs)
                : null}
          {@const approved =
            serverAuthorized &&
            trackDurationValid &&
            (appliedSummary?.jobId === illuminationJob.id || !!mergePlan?.keyframes.length)}
          <section class="job-card review-card" aria-labelledby="illumination-review-title">
            <h4 id="illumination-review-title">Review movie result</h4>
            <p>{illuminationResult.message}</p>
            {#if mergedResult}
              <p>{mergedResult.warning}</p>
              {#if !trackDurationValid}
                <p class="worker-error" role="alert">
                  The open track has no valid duration. No generated cue or restore can be safely
                  applied until a valid track is loaded.
                </p>
              {:else if trackDurationClipsScope}
                <p class="worker-state" role="status">
                  This track ends at {clockPrecise(trackDurationMs)} before the selected movie scope.
                  Studio clips application at the saved track duration; no generated cue or restore will
                  be written beyond it.
                </p>
              {/if}
              {#each mergedResult.selectedScenes as scene, index (sceneKey(scene))}
                <article class="review-scene">
                  <strong
                    >{mergedResult.layout} · {mergedResult.profileId} · {mergedResult.reviewState}</strong
                  >
                  <span
                    >Scene {index + 1}: {clockPrecise(scene.startMs)}–{clockPrecise(
                      scene.endMs
                    )}</span
                  >
                  <span
                    >{mergedResult.generatedKeyframes.filter(
                      (frame) =>
                        frame.timestampMs >= scene.startMs && frame.timestampMs < scene.endMs
                    ).length} merged keyframes · {supportedRangesInSelection(mergedResult).filter(
                      (range) => range.startMs < scene.endMs && range.endMs > scene.startMs
                    ).length} supported interval(s)</span
                  >
                  {#each mergedResult.coverage.filter((coverage) => coverage.startMs < scene.endMs && coverage.endMs > scene.startMs) as coverage}
                    <span
                      >Coverage {coverage.status}: {clockPrecise(coverage.startMs)}–{clockPrecise(
                        coverage.endMs
                      )} — {coverage.reason}</span
                    >
                  {/each}
                  {#each relevantUnresolvedRanges(mergedResult).filter((range) => range.startMs < scene.endMs && range.endMs > scene.startMs) as range}
                    <p class="worker-error">
                      Unresolved {clockPrecise(range.startMs)}–{clockPrecise(range.endMs)}: {range.reason}
                    </p>
                  {/each}
                </article>
              {/each}
              <details class="evidence-details">
                <summary
                  >{details.length} validated evidence window(s); task drafts are not applied independently</summary
                >
                {#each details as detail (detail.resultRevision)}
                  <p>
                    Evidence window {detail.supportedRangesMs
                      .map((range) => `${clockPrecise(range.startMs)}–${clockPrecise(range.endMs)}`)
                      .join(', ') || 'without supported ranges'} · {detail.generatedKeyframes
                      .length} draft cue(s)
                  </p>
                {/each}
              </details>
            {/if}
            {#if partial}
              <label class="partial-opt-in"
                ><input type="checkbox" bind:checked={allowPartial} /> I reviewed the unresolved ranges
                and explicitly allow applying only worker-supported intervals.</label
              >
              {#if !serverAuthorized}
                <p class="worker-state" role="status">
                  The server has not authorized this partial result. Your opt-in records consent but
                  cannot override the server's apply decision.
                </p>
              {/if}
            {/if}
            {#if mergePlan && mergePlan.keyframes.length === 0 && !appliedSummary}
              <p class="worker-state">
                No supported interval can be applied without changing playback outside its support,
                colliding with existing cues, or violating keyframe spacing. Nothing can be applied
                safely.
              </p>
            {/if}
            {#if appliedSummary?.jobId === illuminationJob.id}
              <p>
                Applied {appliedSummary.added} bounded keyframe(s) as one undoable edit; kept existing/manual
                cues, skipped {appliedSummary.skipped} collision(s) and {appliedSummary.unsafe} unsafe
                interval(s).
              </p>
            {:else if mergePlan}
              <p>
                Collision policy: keep every existing/manual keyframe; skip incoming same-channel
                cues within {minSpacingMs} ms. {mergePlan.keyframes.length} bounded cue/restore keyframe(s)
                would be added; {mergePlan.skippedCollisions} collision(s) and {mergePlan.skippedUnsafeRanges}
                unsafe interval(s) skipped.
              </p>
            {/if}
            {#if reviewError}<p class="worker-error" role="alert">{reviewError}</p>{/if}
            {#if !serverAuthorized}
              <p class="worker-state">
                The plugin has not authorized this merged result under the versioned
                track-application contract. This result is review-only; nothing was changed.
              </p>
            {:else if !approved && !trackDurationValid}
              <p class="worker-state">
                The merged result is authorized, but this track has no valid duration boundary for a
                safe bounded merge.
              </p>
            {:else if !approved && trackDurationClipsScope && !mergePlan?.keyframes.length}
              <p class="worker-state">
                All supported output is at or beyond this track's saved duration. No cue or restore
                can be added safely.
              </p>
            {:else if !approved}
              <p class="worker-state">
                The merged result is authorized, but no supported interval can be applied without
                changing playback outside its support, colliding with existing cues, or violating
                keyframe spacing. Nothing was marked applicable.
              </p>
            {:else}
              <Button
                disabled={applyingResult || !!appliedResultId || (partial && !allowPartial)}
                onclick={() => void applyReviewedResult()}
                >{applyingResult
                  ? 'Applying…'
                  : appliedResultId
                    ? 'Applied · Undo is available'
                    : 'Apply as one undoable edit'}</Button
              >
            {/if}
          </section>
        {/if}
      </section>
    {:else}
      <div class="setup">
        <p class="intro">
          The preview is taken around 2:10 into the movie (near the end for shorter movies). Choose
          the part of the picture that should drive each track channel. On each scene transition,
          the track is prefilled with the dominant color in that zone. Lightning and sirens are
          written on the channels you pick. Drag a box on the frame; suggested zones are shown for
          the current layout.
        </p>
        {#if !proxyReady}
          <p class="worker-state" role="status">
            Screen-zone pre-fill is unavailable until the edit proxy is ready. Save and edit this
            track normally while the proxy is prepared.
          </p>
        {:else if sceneCuts?.status !== 'ready'}
          <p class="worker-state" role="status">
            Screen-zone pre-fill needs current scene detection. Refresh or run scene detection;
            normal editing remains available.
          </p>
        {/if}
        <div class="channel-list" role="group" aria-label="Track channels">
          {#each channels as channel (channel.id)}
            <button
              type="button"
              class:active={activeChannelId === channel.id}
              aria-pressed={activeChannelId === channel.id}
              onclick={() => (activeChannelId = channel.id)}
            >
              <span>{channel.displayName}</span>
              <span class="zone-status">{zones[channel.id] ? 'Zone selected' : 'Draw a zone'}</span>
            </button>
          {/each}
        </div>
        <button
          type="button"
          bind:this={frame}
          class="frame-select"
          class:disabled={!imageUrl || busy}
          style={`aspect-ratio:${imageAspect}`}
          aria-label="Sampling zone editor. Drag to draw a box; use arrow keys to move it and Shift with arrow keys to resize it."
          onkeydown={adjustZoneWithKeyboard}
          onpointerdown={pointerDown}
          onpointermove={pointerMove}
          onpointerup={pointerUp}
          onpointercancel={pointerUp}
        >
          {#if imageUrl}
            <img
              src={imageUrl}
              alt=""
              draggable="false"
              onload={(event) => {
                const target = event.currentTarget as HTMLImageElement;
                if (target.naturalWidth && target.naturalHeight)
                  imageAspect = `${target.naturalWidth} / ${target.naturalHeight}`;
              }}
            />
            {#each channels as channel (channel.id)}
              {@const zone =
                channel.id === activeChannelId && draftZone ? draftZone : zones[channel.id]}
              {#if zone}
                <span
                  class="zone"
                  class:selected={activeChannelId === channel.id}
                  style={`left:${zone.x * 100}%;top:${zone.y * 100}%;width:${zone.width * 100}%;height:${zone.height * 100}%`}
                  aria-hidden="true"
                >
                  <span>{channel.displayName}</span>
                </span>
              {/if}
            {/each}
          {/if}
        </button>
        <p class="hint">
          Selected channel: {channels.find((channel) => channel.id === activeChannelId)
            ?.displayName ?? 'none'}. Drag to replace its suggested zone, or focus the frame and use
          arrow keys to move/resize it.
        </p>
        <div class="settings">
          <label
            >Ignore center of each zone (%)
            <input
              aria-label="Center exclusion"
              type="number"
              min="0"
              max="90"
              step="5"
              bind:value={centerExclusionPercent}
            />
            <small>Useful when foreground subjects dominate the selected region.</small>
          </label>
        </div>
        <fieldset class="effects">
          <legend>Effects</legend>
          <p class="hint">
            A track names channels. Bulbs follow the room mapping at playback, so pick channels
            here. An effect type with no channel is skipped. Two siren channels swap red and blue;
            one channel alternates on its own; more than two split across the two colors.
          </p>
          <label class="check">
            <input type="checkbox" bind:checked={fades} />
            Fade scene color in and out
          </label>
          <div class="effect-targets">
            <div>
              <h3>Lightning</h3>
              {#each channels as channel (channel.id)}
                <label class="check">
                  <input
                    type="checkbox"
                    checked={lightningIds.includes(channel.id)}
                    onchange={() =>
                      toggleChannel(lightningIds, channel.id, (next) => (lightningIds = next))}
                  />
                  {channel.displayName}
                </label>
              {/each}
            </div>
            <div>
              <h3>Siren</h3>
              {#each channels as channel (channel.id)}
                <label class="check">
                  <input
                    type="checkbox"
                    checked={sirenIds.includes(channel.id)}
                    onchange={() =>
                      toggleChannel(sirenIds, channel.id, (next) => (sirenIds = next))}
                  />
                  {channel.displayName}
                </label>
              {/each}
            </div>
          </div>
        </fieldset>
      </div>
    {/if}
  {/if}
  {#snippet footer()}
    {#if busy}
      <span class="footer-note">Keep Studio open to see the generated keyframes.</span>
    {:else}
      <Button variant="secondary" onclick={onclose}>Back</Button>
      {#if selectedMethod === 'zones'}
        <Button
          disabled={!imageUrl || !channels.length || !proxyReady || sceneCuts?.status !== 'ready'}
          onclick={start}>Start generation</Button
        >
      {:else if pendingRequest}
        <Button
          disabled={illuminationSubmitting || illuminationRestoring}
          onclick={() => void submitIllumination()}
          >{illuminationSubmitting ? 'Retrying…' : 'Retry / recover submission'}</Button
        >
      {:else if !trackUpdatedAt || trackDirty}
        <Button
          disabled={savingTrackForAnalysis || !track}
          onclick={() => void saveTrackForAnalysis()}
          >{savingTrackForAnalysis ? 'Saving…' : 'Save track first'}</Button
        >
      {:else}
        <Button
          disabled={!illuminationCanSubmit ||
            illuminationSubmitting ||
            !trackUpdatedAt ||
            trackDirty ||
            illuminationRestoring ||
            (!!savedJobId && !illuminationJob) ||
            !proxyReady ||
            sceneCuts?.status === 'running' ||
            !sceneCuts?.sourceRevision ||
            !sceneCuts?.boundaryRevision ||
            !trackId ||
            !track?.metadata.channelLayout ||
            illuminationScenes().length === 0 ||
            (!!illuminationJob && activeJob(illuminationJob))}
          onclick={() => void submitIllumination()}
          >{illuminationSubmitting ? 'Submitting…' : 'Analyze whole movie'}</Button
        >
      {/if}
    {/if}
  {/snippet}
</Modal>

<style>
  .setup {
    display: grid;
    gap: 12px;
  }
  .method-tabs {
    display: flex;
    gap: 8px;
    margin-bottom: 12px;
  }
  .method-tabs button {
    padding: 8px 12px;
    color: var(--text);
    background: var(--surface2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .method-tabs button[aria-pressed='true'] {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .illumination-panel {
    display: grid;
    gap: 12px;
    line-height: 1.45;
  }
  .illumination-panel h3,
  .illumination-panel p {
    margin: 0;
  }
  .illumination-panel h3 {
    color: var(--text);
    font-size: 15px;
  }
  .illumination-panel p {
    color: var(--text-muted);
  }
  .worker-state,
  .job-card,
  .worker-setup {
    padding: 10px;
    background: var(--surface2);
    border-radius: var(--radius-sm);
  }
  .worker-setup {
    display: grid;
    gap: 10px;
  }
  .worker-setup h4,
  .worker-setup p {
    margin: 0;
  }
  .worker-setup h4 {
    color: var(--text);
    font-size: 13px;
  }
  .worker-setup p {
    color: var(--text-muted);
    line-height: 1.4;
  }
  .worker-setup label {
    display: grid;
    gap: 4px;
    color: var(--text);
    font-weight: 600;
  }
  .worker-setup input[type='url'],
  .worker-setup input[type='password'] {
    width: 100%;
    padding: 7px 9px;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  .pairing-identity {
    display: grid;
    gap: 4px;
    overflow-wrap: anywhere;
    color: var(--text);
  }
  .pairing-identity code {
    color: var(--text-muted);
    font-size: 11px;
  }
  .pairing-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .job-card {
    display: grid;
    gap: 8px;
    color: var(--text);
  }
  .illumination-panel p.worker-error,
  .worker-setup p.worker-error {
    color: var(--danger);
    border-left-color: var(--danger);
  }
  .worker-error strong {
    display: block;
    margin-bottom: 4px;
  }
  .intro,
  .hint,
  .progress-state p {
    margin: 0;
    color: var(--text-muted);
    line-height: 1.45;
  }
  .channel-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .channel-list button {
    display: grid;
    gap: 2px;
    min-width: 112px;
    padding: 7px 10px;
    text-align: left;
    color: var(--text);
    background: var(--surface2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  .channel-list button.active {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .zone-status {
    color: var(--text-muted);
    font-size: 11px;
  }
  .frame-select {
    position: relative;
    display: block;
    width: 100%;
    padding: 0;
    overflow: hidden;
    background: var(--video-bg);
    border: 1px solid var(--border);
    touch-action: none;
    cursor: crosshair;
    text-align: left;
  }
  .frame-select.disabled {
    cursor: wait;
  }
  .frame-select img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: fill;
    pointer-events: none;
    user-select: none;
  }
  .zone {
    position: absolute;
    box-sizing: border-box;
    border: 2px solid var(--text-muted);
    background: color-mix(in srgb, var(--text-muted) 10%, transparent);
    pointer-events: none;
  }
  .zone.selected {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 15%, transparent);
  }
  .zone span {
    position: absolute;
    left: 0;
    top: 0;
    max-width: 100%;
    padding: 2px 5px;
    overflow: hidden;
    color: var(--text);
    background: var(--surface);
    font-size: 10px;
    white-space: nowrap;
  }
  .effects {
    margin: 0;
    padding: 12px;
    border: 1px solid var(--border);
    display: grid;
    gap: 8px;
  }
  .effects legend,
  .effects h3 {
    color: var(--text);
    font-size: 12px;
    font-weight: 600;
  }
  .effects h3 {
    margin: 0 0 4px;
  }
  .effect-targets {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text);
    font-size: 12px;
    font-weight: 500;
  }
  .settings {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  .settings label {
    display: grid;
    gap: 4px;
    color: var(--text);
    font-size: 12px;
    font-weight: 600;
  }
  .settings input {
    width: 100%;
    box-sizing: border-box;
    color: var(--text);
    background: var(--surface2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  .settings small {
    color: var(--text-muted);
    font-weight: 400;
    line-height: 1.35;
  }
  .progress-state {
    display: grid;
    gap: 12px;
    min-height: 150px;
    align-content: center;
  }
  .progress-state progress {
    width: 100%;
    accent-color: var(--accent);
  }
  .progress-label {
    display: flex;
    justify-content: space-between;
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }
  .footer-note {
    margin-right: auto;
    color: var(--text-muted);
    font-size: 12px;
  }
  @media (max-width: 600px) {
    .settings {
      grid-template-columns: 1fr;
    }
  }
</style>
