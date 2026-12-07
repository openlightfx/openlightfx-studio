<script lang="ts">
  import TimelineLane from '../TimelineLane.svelte';
  import EffectStrip from './EffectStrip.svelte';
  import EditorMarkers from './EditorMarkers.svelte';
  import EditorAuditionRange from './EditorAuditionRange.svelte';
  import ContextMenuComponent from '$lib/components/shared/ContextMenu.svelte';
  import type { ContextMenu } from '$lib/types/ui';
  import { onDestroy, onMount, untrack } from 'svelte';
  import {
    clientXToTimelineTime,
    displayedRgb,
    generateTimelineTicks,
    sampleChannel,
    timeToContentX,
    indexKeyframesForMove,
    planSharedKeyframeMove,
    applyKeyframeMovePlan,
    quantizeProxyFrameTime,
    sceneTransitionTimesMs,
    SCENE_TRANSITION_MERGE_TOLERANCE_MS,
    snapEffectStart,
    presentSceneMarks,
  } from '$lib/domain';
  import type { EffectType } from '$lib/domain';
  import type {
    Channel,
    SceneMarker,
    EffectKeyframe,
    Keyframe,
    Track,
    EditorSelection,
    KeyframeMoveIndex,
  } from '$lib/domain';
  import { magneticSnap, type SnapTarget } from '$lib/domain/magnetic-snap';
  import { createEdgeAutoscrollController } from '$lib/studio/edge-autoscroll';
  import type { MediaChapter } from '$lib/api/types';
  import type { StudioSession } from '$lib/studio/session.svelte';
  import { commandForId, commandEnabledReason } from '$lib/studio/editor-commands';

  let {
    session,
    laneDescription,
    format,
    onLayout,
    onEffectSelected,
    onCloseMenus,
    onGestureChange,
  } = $props<{
    session: StudioSession;
    laneDescription: (channel: Channel) => string;
    format: (ms: number) => string;
    onLayout: (event: Event) => void;
    onEffectSelected: (id: string) => void;
    onCloseMenus: () => void;
    onGestureChange: (active: boolean) => void;
  }>();
  let timelineContainer = $state<HTMLDivElement>();
  let ruler: HTMLDivElement;
  let headerWidth = $state(240);
  let visibleWidth = $state(0);
  let labelWidth = $state(96);
  interface LaneGesture {
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    startScroll: number;
    x0: number;
    y0: number;
    channelId: string;
    keyframeId: string | null;
    initial: EditorSelection;
    activeChannelId: string | null;
    mode: 'replace' | 'union' | 'toggle';
    started: boolean;
    track: Track;
    index: KeyframeMoveIndex | null;
    ids: string[];
    altKey: boolean;
  }
  let fadeGesture: { pointerId: number; key: Keyframe; track: Track } | null = null;
  let laneGesture: LaneGesture | null = null;
  let snapGuide = $state<SnapTarget | null>(null);
  let marqueeRect = $state<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const renderedTrack = $derived(session.draftTrack ?? session.track);
  const edgeScroll = createEdgeAutoscrollController({
    getViewport: () => ({
      left: (timelineContainer?.getBoundingClientRect().left ?? 0) + headerWidth,
      width: session.laneWidth,
    }),
    getScroll: () => session.scrollX,
    getMaxScroll: () => Math.max(0, timelineWidth - session.laneWidth),
    setScroll: (value) => {
      session.scrollX = value;
      if (timelineContainer) timelineContainer.scrollLeft = value;
      updateLaneGesture();
    },
  });
  let pan: { pointerId: number; startX: number; scrollX: number; target: HTMLElement } | null =
    null;
  const activePointers = new Set<number>();
  const pointerTargets = new Map<number, HTMLElement>();
  const duration = $derived(Math.max(session.durationMs(), 1));
  const chapterMarkers = $derived(
    (session.media?.chapters ?? []).filter(
      (chapter: MediaChapter) =>
        Number.isSafeInteger(chapter.timeMs) && chapter.timeMs > 0 && chapter.timeMs < duration
    )
  );
  const sceneTransitionTimes = $derived(
    sceneTransitionTimesMs(
      session.sceneCuts?.cuts ?? [],
      chapterMarkers.map((chapter: MediaChapter) => chapter.timeMs),
      duration
    )
  );
  /** One draggable scene marker handle. Every scene marker comes from the plugin's store. */
  interface SceneHandle {
    key: string;
    timeMs: number;
    source: 'cut' | 'marker';
    id: string;
    label: string;
  }
  const sceneHandles = $derived<SceneHandle[]>(
    session.sceneMarkers
      // A chapter boundary already draws its own line at a detected cut.
      .filter(
        (marker: SceneMarker) =>
          marker.kind !== 'detected' ||
          (marker.timeMs > 0 &&
            marker.timeMs <= duration &&
            !chapterMarkers.some(
              (chapter: MediaChapter) =>
                Math.abs(chapter.timeMs - marker.timeMs) <= SCENE_TRANSITION_MERGE_TOLERANCE_MS
            ))
      )
      .map(
        (marker: SceneMarker): SceneHandle => ({
          key: marker.id,
          timeMs: marker.timeMs,
          source: marker.kind === 'detected' ? 'cut' : 'marker',
          id: marker.id,
          label: marker.label || (marker.kind === 'detected' ? 'Scene transition' : 'Scene marker'),
        })
      )
  );
  interface MarkerDrag {
    pointerId: number;
    handle: SceneHandle;
    startX: number;
    startScroll: number;
    started: boolean;
    altKey: boolean;
    timeMs: number;
  }
  let markerDrag: MarkerDrag | null = null;
  let markerDragPreview = $state<{ key: string; timeMs: number } | null>(null);
  let suppressMarkerClick = false;
  let markerMenu = $state<ContextMenu | null>(null);
  function handleTime(handle: SceneHandle): number {
    return markerDragPreview?.key === handle.key ? markerDragPreview.timeMs : handle.timeMs;
  }
  const presentedScenes = $derived.by(() => {
    const left = timelineContainer?.scrollLeft ?? session.scrollX;
    const width = visibleWidth || session.laneWidth || 1;
    const start = (left - headerWidth) / session.pxPerMs;
    const end = (left + width - headerWidth) / session.pxPerMs;
    return presentSceneMarks(sceneHandles, session.pxPerMs, start, end, {
      selectedId: session.selectedMarkerId,
      draggingKey: markerDragPreview?.key ?? null,
    });
  });
  const timelineWidth = $derived(duration * session.pxPerMs);
  const proxyProcessedMs = $derived(
    session.media?.proxy.state === 'ready'
      ? duration
      : Math.min(duration, Math.max(0, session.media?.proxy.encodedThroughMs ?? 0))
  );
  // Lighting data remains editable even when there is no playable proxy.
  const laneProcessedMs = $derived(
    session.media?.proxy.state === 'building' ? proxyProcessedMs : duration
  );
  const proxyProcessedWidth = $derived(proxyProcessedMs * session.pxPerMs);
  $effect(() => {
    const container = timelineContainer;
    if (!container) return;
    const wheel = (event: WheelEvent) => timelineWheel(event);
    container.addEventListener('wheel', wheel, { passive: false });
    const observer = new ResizeObserver(() => {
      visibleWidth = container.clientWidth;
      session.laneWidth = Math.max(1, container.clientWidth - headerWidth);
      if (session.fit && container.clientWidth) fitTimeline();
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
      container.removeEventListener('wheel', wheel);
    };
  });
  $effect(() => {
    if (session.fit && duration && timelineContainer) untrack(fitTimeline);
  });
  $effect(() => {
    if (!timelineContainer) return;
    timelineContainer.scrollLeft = session.scrollX;
    visibleWidth = timelineContainer.clientWidth;
  });
  $effect(() => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return;
    context.font = `11px ${getComputedStyle(document.documentElement).getPropertyValue('--font-mono')}`;
    const longest =
      [0, duration / 2, duration]
        .map((time) => format(time))
        .sort((a, b) => b.length - a.length)[0] ?? '';
    labelWidth = context.measureText(longest).width;
  });
  const ticks = $derived.by(() => {
    // Read the reactive scroll state rather than a DOM property so viewport
    // tick generation updates reliably on every pan.
    const left = session.scrollX;
    const start = (left - headerWidth) / session.pxPerMs;
    const end = (left + visibleWidth - headerWidth) / session.pxPerMs;
    return generateTimelineTicks(start, end, duration, session.pxPerMs, labelWidth);
  });
  $effect(() => {
    const labels = session.channels.map((channel: Channel) => laneDescription(channel));
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return;
    context.font = getComputedStyle(document.body).font || '14px sans-serif';
    const widest = labels.reduce(
      (max: number, label: string) => Math.max(max, context.measureText(label).width),
      0
    );
    const next = Math.round(Math.max(220, Math.min(380, widest + 96)));
    if (next === headerWidth) return;
    headerWidth = next;
    if (timelineContainer) session.laneWidth = Math.max(1, timelineContainer.clientWidth - next);
  });
  function scrub(event: PointerEvent) {
    if (!ruler) return;
    const bounds = ruler.getBoundingClientRect();
    const time = clientXToTimelineTime(event.clientX, {
      originClientX: bounds.left,
      scrollX: 0,
      pxPerMs: session.pxPerMs,
      durationMs: duration,
    });
    if (time !== null) session.scrub(time);
  }
  function lanePoint(clientX: number, clientY: number) {
    const bounds = timelineContainer!.getBoundingClientRect();
    const firstLane = timelineContainer!.querySelector('.lane')!.getBoundingClientRect();
    return { x: clientX - bounds.left - headerWidth + session.scrollX, y: clientY - firstLane.top };
  }
  function beginLane(event: PointerEvent, channelId: string, keyframeId: string | null = null) {
    if (event.button !== 0 || !session.track || laneGesture) return;
    event.preventDefault();
    event.stopPropagation();
    const point = lanePoint(event.clientX, event.clientY);
    const initial = session.selectionState;
    const activeChannelId = session.activeChannelId;
    beginPointerGesture(event.currentTarget as HTMLElement, event);
    (event.currentTarget as HTMLElement).focus({ preventScroll: true });
    if (keyframeId) chooseKeyframe(event, keyframeId);
    laneGesture = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      startScroll: session.scrollX,
      x0: point.x,
      y0: point.y,
      channelId,
      keyframeId,
      initial,
      activeChannelId,
      mode: event.ctrlKey || event.metaKey ? 'toggle' : event.shiftKey ? 'union' : 'replace',
      started: false,
      track: session.track,
      index: null,
      ids: [],
      altKey: event.altKey,
    };
    onEffectSelected('');
  }
  function updateLaneGesture() {
    const gesture = laneGesture;
    if (!gesture || !timelineContainer) return;
    if (!gesture.started) {
      if (Math.hypot(gesture.lastX - gesture.startX, gesture.lastY - gesture.startY) <= 4) return;
      gesture.started = true;
      if (gesture.keyframeId) {
        session.resolvePendingPointerSelection(gesture.keyframeId, true);
        // A toggled-off key must not move a different, still-selected group.
        if (!session.selection.includes(gesture.keyframeId)) return;
        gesture.ids = [...session.selection];
        gesture.index = indexKeyframesForMove(gesture.track.keyframes);
        session.beginEdit('Move keyframes');
      }
    }
    if (gesture.keyframeId) {
      if (!gesture.index) return;
      const rawDeltaMs = Math.round(
        (gesture.lastX - gesture.startX + session.scrollX - gesture.startScroll) / session.pxPerMs
      );
      const anchor = gesture.track.keyframes.find((key) => key.id === gesture.keyframeId);
      const targets: SnapTarget[] = [
        ...[session.auditionRange.startMs, session.auditionRange.endMs].flatMap(
          (timeMs): SnapTarget[] =>
            timeMs == null ? [] : [{ timeMs, kind: 'boundary', label: 'Range boundary' }]
        ),
        { timeMs: session.playheadMs, kind: 'playhead', label: 'Playhead' },
        { timeMs: 0, kind: 'boundary', label: 'Movie start' },
        { timeMs: duration, kind: 'boundary', label: 'Movie end' },
        ...gesture.track.keyframes
          .filter((key) => !gesture.ids.includes(key.id))
          .map(
            (key): SnapTarget => ({ timeMs: key.timestampMs, kind: 'keyframe', label: 'Keyframe' })
          ),
        ...session.sceneMarkers.map(
          (marker: SceneMarker): SnapTarget => ({
            timeMs: marker.timeMs,
            kind: 'marker',
            label: marker.label || 'Scene marker',
          })
        ),
        ...ticks.map((tick): SnapTarget => ({ timeMs: tick.timeMs, kind: 'tick', label: 'Ruler' })),
      ];
      const snapped =
        anchor && session.snapEnabled && !gesture.altKey
          ? magneticSnap(anchor.timestampMs + rawDeltaMs, session.pxPerMs, targets, (timeMs) => {
              const candidate = planSharedKeyframeMove(gesture.index!, {
                ids: gesture.ids,
                deltaMs: timeMs - anchor.timestampMs,
                durationMs: duration,
                spacingMs: session.spacingLimit(),
              });
              return (
                candidate.deltaMs === timeMs - anchor.timestampMs && candidate.status !== 'blocked'
              );
            })
          : null;
      snapGuide = snapped;
      const deltaMs = snapped ? snapped.timeMs - anchor!.timestampMs : rawDeltaMs;
      const move = planSharedKeyframeMove(gesture.index, {
        ids: gesture.ids,
        deltaMs,
        durationMs: duration,
        spacingMs: session.spacingLimit(),
        framePolicy: snapped
          ? { kind: 'exact' }
          : {
              kind: 'proxy-frame',
              fps: session.media?.proxy.fps ?? 24,
              anchorId: gesture.keyframeId,
            },
      });
      session.updateEdit(applyKeyframeMovePlan(gesture.track, move));
      session.status =
        move.status === 'blocked' || move.status === 'no-op'
          ? move.reason || 'Move blocked'
          : `${snapped ? `Snap ${format(snapped.timeMs)} · ` : ''}Move ${move.deltaMs! >= 0 ? '+' : ''}${move.deltaMs} ms${move.status === 'clamped' ? ' · clamped at a valid boundary' : ''}`;
    } else {
      const point = lanePoint(gesture.lastX, gesture.lastY);
      marqueeRect = { x0: gesture.x0, y0: gesture.y0, x1: point.x, y1: point.y };
      session.marquee(gesture.initial, marqueeRect, gesture.mode);
    }
  }
  function finishLaneGesture(event: PointerEvent) {
    const gesture = laneGesture;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gesture.lastX = event.clientX;
    gesture.lastY = event.clientY;
    updateLaneGesture();
    laneGesture = null;
    snapGuide = null;
    edgeScroll.cancel();
    marqueeRect = null;
    if (gesture.keyframeId) {
      if (gesture.started && gesture.index) session.commitEdit();
      else session.resolvePendingPointerSelection(gesture.keyframeId, false);
    } else if (!gesture.started) {
      session.activeChannelId = gesture.channelId;
      session.insertAt(gesture.x0 / session.pxPerMs, gesture.channelId);
    }
  }
  function chooseKeyframe(event: MouseEvent | KeyboardEvent, keyframeId: string) {
    onEffectSelected('');
    const mode = event.ctrlKey || event.metaKey ? 'toggle' : event.shiftKey ? 'extend' : 'replace';
    if (event.type === 'pointerdown') session.beginPointerSelection(keyframeId, mode);
    else session.selectKeyframe(keyframeId, mode);
  }
  function beginPointerGesture(target: HTMLElement, event: PointerEvent) {
    target.setPointerCapture(event.pointerId);
    activePointers.add(event.pointerId);
    pointerTargets.set(event.pointerId, target);
    onGestureChange(true);
  }
  function endPointerGesture(event: PointerEvent) {
    if (markerDrag?.pointerId === event.pointerId) {
      if (event.type === 'pointerup') finishMarkerDrag(event);
      else {
        cancelGesture();
        return;
      }
    }
    if (fadeGesture?.pointerId === event.pointerId) {
      if (event.type === 'pointerup') {
        updateFadeGesture(event);
        fadeGesture = null;
        snapGuide = null;
        session.commitEdit();
      } else {
        cancelGesture();
        return;
      }
    }
    if (event.type === 'pointerup') session.flushSeek();
    if (laneGesture?.pointerId === event.pointerId) {
      if (event.type === 'pointerup') finishLaneGesture(event);
      else {
        cancelGesture();
        return;
      }
    }
    activePointers.delete(event.pointerId);
    pointerTargets.delete(event.pointerId);
    if (pan?.pointerId === event.pointerId) pan = null;
    if (event.type !== 'pointerup') session.cancelPendingPointerSelection();
    if (!activePointers.size) onGestureChange(false);
  }
  function beginPan(event: PointerEvent) {
    if (
      event.button !== 1 ||
      !timelineContainer ||
      (event.target as HTMLElement).closest('.lane-header')
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget as HTMLElement;
    pan = {
      pointerId: event.pointerId,
      startX: event.clientX,
      scrollX: timelineContainer.scrollLeft,
      target,
    };
    beginPointerGesture(target, event);
  }
  function movePan(event: PointerEvent) {
    if (!pan || pan.pointerId !== event.pointerId || !timelineContainer) return;
    const delta = event.clientX - pan.startX;
    if (Math.abs(delta) > 1) session.manualFollowSuspended = true;
    timelineContainer.scrollLeft = pan.scrollX - delta;
    session.scrollX = timelineContainer.scrollLeft;
  }
  export function cancelGesture() {
    pan = null;
    if (markerDrag) {
      if (markerDrag.started) session.status = 'Gesture cancelled';
      markerDrag = null;
      markerDragPreview = null;
    }
    if (fadeGesture) {
      fadeGesture = null;
      session.cancelEdit();
    }
    const gesture = laneGesture;
    laneGesture = null;
    snapGuide = null;
    marqueeRect = null;
    edgeScroll.cancel();
    if (gesture) {
      if (gesture.started && gesture.keyframeId) session.cancelEdit();
      session.restoreSelection(gesture.initial, gesture.activeChannelId);
      session.status = 'Gesture cancelled';
    }
    session.cancelPendingPointerSelection();
    for (const [pointerId, target] of pointerTargets) {
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
    }
    pointerTargets.clear();
    activePointers.clear();
    onGestureChange(false);
  }
  function revealPlayhead() {
    session.manualFollowSuspended = false;
    session.followPlayhead = true;
    const x = session.playheadMs * session.pxPerMs;
    if (timelineContainer)
      timelineContainer.scrollLeft = Math.max(
        0,
        Math.min(
          timelineContainer.scrollWidth - timelineContainer.clientWidth,
          x - timelineContainer.clientWidth / 2
        )
      );
    if (timelineContainer) session.scrollX = timelineContainer.scrollLeft;
  }
  function beginFadeGesture(event: PointerEvent, key: Keyframe) {
    if (event.button !== 0 || !session.track) return;
    event.preventDefault();
    event.stopPropagation();
    beginPointerGesture(event.currentTarget as HTMLElement, event);
    fadeGesture = { pointerId: event.pointerId, key, track: session.track };
    session.beginEdit('Adjust incoming fade');
  }
  function updateFadeGesture(event: PointerEvent) {
    const gesture = fadeGesture;
    if (!gesture || event.pointerId !== gesture.pointerId || !timelineContainer) return;
    const point = lanePoint(event.clientX, event.clientY);
    let start = Math.max(
      0,
      Math.min(gesture.key.timestampMs, Math.round(point.x / session.pxPerMs))
    );
    const targets: SnapTarget[] = [
      { timeMs: 0, kind: 'boundary', label: 'Movie start' },
      { timeMs: gesture.key.timestampMs, kind: 'boundary', label: 'Arrival' },
      { timeMs: session.playheadMs, kind: 'playhead', label: 'Playhead' },
      ...ticks.map((tick): SnapTarget => ({ timeMs: tick.timeMs, kind: 'tick', label: 'Ruler' })),
    ];
    snapGuide =
      session.snapEnabled && !event.altKey
        ? magneticSnap(
            start,
            session.pxPerMs,
            targets,
            (time) => time >= 0 && time <= gesture.key.timestampMs
          )
        : null;
    if (snapGuide) start = snapGuide.timeMs;
    else
      start = Math.min(
        gesture.key.timestampMs,
        quantizeProxyFrameTime(start, session.media?.proxy.fps ?? 24, duration)
      );
    session.updateEdit({
      ...gesture.track,
      keyframes: gesture.track.keyframes.map((key) =>
        key.id === gesture.key.id ? { ...key, transitionMs: gesture.key.timestampMs - start } : key
      ),
    });
    session.status = `Incoming fade ${gesture.key.timestampMs - start} ms · arrival ${format(gesture.key.timestampMs)}`;
  }

  function beginMarkerDrag(event: PointerEvent, handle: SceneHandle) {
    suppressMarkerClick = false;
    // Middle button still pans from the ruler.
    if (event.button === 1) return;
    // Keep the ruler from scrubbing under a marker, including on right-click.
    event.stopPropagation();
    if (event.button !== 0 || markerDrag || laneGesture || !session.track) return;
    markerMenu = null;
    beginPointerGesture(event.currentTarget as HTMLElement, event);
    markerDrag = {
      pointerId: event.pointerId,
      handle,
      startX: event.clientX,
      startScroll: session.scrollX,
      started: false,
      altKey: event.altKey,
      timeMs: handle.timeMs,
    };
  }
  function updateMarkerDrag(event: PointerEvent) {
    const drag = markerDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.altKey = event.altKey;
    const deltaPx = event.clientX - drag.startX + session.scrollX - drag.startScroll;
    if (!drag.started) {
      if (Math.abs(deltaPx) <= 3) return;
      drag.started = true;
    }
    const raw = Math.max(0, Math.min(duration, drag.handle.timeMs + deltaPx / session.pxPerMs));
    const targets: SnapTarget[] = [
      { timeMs: session.playheadMs, kind: 'playhead', label: 'Playhead' },
      { timeMs: 0, kind: 'boundary', label: 'Movie start' },
      { timeMs: duration, kind: 'boundary', label: 'Movie end' },
      ...sceneHandles
        .filter((handle) => handle.key !== drag.handle.key)
        .map(
          (handle): SnapTarget => ({ timeMs: handle.timeMs, kind: 'marker', label: handle.label })
        ),
      ...chapterMarkers.map(
        (chapter: MediaChapter): SnapTarget => ({
          timeMs: chapter.timeMs,
          kind: 'marker',
          label: `Chapter ${chapter.title}`,
        })
      ),
      ...(renderedTrack?.keyframes ?? []).map(
        (key: Keyframe): SnapTarget => ({
          timeMs: key.timestampMs,
          kind: 'keyframe',
          label: 'Keyframe',
        })
      ),
      ...ticks.map((tick): SnapTarget => ({ timeMs: tick.timeMs, kind: 'tick', label: 'Ruler' })),
    ];
    const snapped =
      session.snapEnabled && !drag.altKey ? magneticSnap(raw, session.pxPerMs, targets) : null;
    snapGuide = snapped;
    // Markers sit after the movie start (the plugin rejects 0).
    const timeMs = Math.max(
      1,
      Math.min(
        Math.floor(duration),
        Math.round(
          snapped
            ? snapped.timeMs
            : quantizeProxyFrameTime(raw, session.media?.proxy.fps ?? 24, duration)
        )
      )
    );
    drag.timeMs = timeMs;
    markerDragPreview = { key: drag.handle.key, timeMs };
    session.status = `${snapped ? `Snap ${format(snapped.timeMs)} · ` : ''}Scene marker ${format(timeMs)}`;
  }
  function finishMarkerDrag(event: PointerEvent) {
    const drag = markerDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    updateMarkerDrag(event);
    markerDrag = null;
    markerDragPreview = null;
    snapGuide = null;
    // A press without movement falls through to the click handler (seek).
    if (!drag.started) return;
    suppressMarkerClick = true;
    if (drag.timeMs === drag.handle.timeMs) return;
    if (session.updateMarker(drag.handle.id, { timeMs: drag.timeMs }))
      session.selectedMarkerId = drag.handle.id;
  }
  function deleteSceneHandle(handle: SceneHandle) {
    session.deleteMarker(handle.id);
  }
  function openSceneHandleMenu(x: number, y: number, handle: SceneHandle) {
    onCloseMenus();
    markerMenu = {
      x,
      y,
      items: [
        {
          id: 'delete-scene-marker',
          label: 'Delete scene marker',
          icon: '✕',
          enabled: Boolean(session.track),
          action: () => deleteSceneHandle(handle),
        },
      ],
    };
  }
  function openRulerMenu(event: MouseEvent) {
    event.preventDefault();
    if (!ruler) return;
    const bounds = ruler.getBoundingClientRect();
    const time = clientXToTimelineTime(event.clientX, {
      originClientX: bounds.left,
      scrollX: 0,
      pxPerMs: session.pxPerMs,
      durationMs: duration,
    });
    if (time === null) return;
    const timeMs = Math.max(1, Math.min(Math.floor(duration), Math.round(time)));
    onCloseMenus();
    markerMenu = {
      x: event.clientX,
      y: event.clientY,
      items: [
        {
          id: 'add-scene-marker',
          label: `Add scene marker at ${format(timeMs)}`,
          icon: '+',
          enabled: Boolean(session.track),
          action: () => session.addMarker(timeMs),
        },
      ],
    };
  }

  function beginDiamond(event: PointerEvent, keyframeId: string) {
    const frame = session.track?.keyframes.find(
      (candidate: Keyframe) => candidate.id === keyframeId
    );
    if (frame) beginLane(event, frame.channelId, keyframeId);
  }
  onMount(() => {
    const blur = () => cancelGesture();
    const pointermove = (event: PointerEvent) => {
      movePan(event);
      updateFadeGesture(event);
      updateMarkerDrag(event);
      if (laneGesture?.pointerId === event.pointerId) {
        laneGesture.lastX = event.clientX;
        laneGesture.lastY = event.clientY;
        laneGesture.altKey = event.altKey;
        updateLaneGesture();
        if (laneGesture?.started) edgeScroll.update(event.clientX);
      }
    };
    const keydown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        (!pan && !activePointers.size && !session.pendingPointerSelectionId)
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelGesture();
    };
    // Lane gestures prevent default on pointerdown (no mousedown), so close the marker menu here.
    const closeMarkerMenu = (event: PointerEvent) => {
      if (markerMenu && !(event.target as Element | null)?.closest?.('[role="menu"]'))
        markerMenu = null;
    };
    window.addEventListener('pointerdown', closeMarkerMenu, true);
    window.addEventListener('blur', blur);
    window.addEventListener('pointermove', pointermove);
    window.addEventListener('pointerup', endPointerGesture);
    window.addEventListener('pointercancel', endPointerGesture);
    window.addEventListener('keydown', keydown, true);
    return () => {
      window.removeEventListener('pointerdown', closeMarkerMenu, true);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pointermove', pointermove);
      window.removeEventListener('pointerup', endPointerGesture);
      window.removeEventListener('pointercancel', endPointerGesture);
      window.removeEventListener('keydown', keydown, true);
    };
  });
  onDestroy(() => {
    cancelGesture();
    edgeScroll.cleanup();
  });
  function fitTimeline() {
    if (timelineContainer?.clientWidth) {
      session.laneWidth = Math.max(1, timelineContainer.clientWidth - headerWidth);
      session.zoomFit();
    }
  }
  function runTimelineCommand(id: string) {
    const command = commandForId(id);
    const context = { session, target: null, modal: false, menu: false };
    if (command && !commandEnabledReason(command, context)) void command.execute(context);
  }
  function effectAnchors(): number[] {
    return [Math.round(session.playheadMs), ...sceneTransitionTimes];
  }

  function acceptEffectDrag(event: DragEvent) {
    if (![...(event.dataTransfer?.types ?? [])].includes('application/x-openlightfx-effect'))
      return;
    event.preventDefault();
  }

  function dropEffect(event: DragEvent, channelId: string) {
    const type = event.dataTransfer?.getData('application/x-openlightfx-effect') as EffectType;
    if (!type) return;
    event.preventDefault();
    const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const time = clientXToTimelineTime(event.clientX, {
      originClientX: bounds.left,
      scrollX: 0,
      pxPerMs: session.pxPerMs,
      durationMs: duration,
    });
    if (time === null) return;
    session.addEffect(type, {
      channelId,
      timeMs: snapEffectStart(time, effectAnchors()),
    });
  }

  function beginEffectGesture(
    event: PointerEvent,
    id: string,
    mode: 'move' | 'resize',
    origin: { timestampMs: number; durationMs: number }
  ) {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const move = (next: PointerEvent) => {
      const delta = (next.clientX - startX) / session.pxPerMs;
      if (mode === 'move') session.previewEffect(id, { timestampMs: origin.timestampMs + delta });
      else session.previewEffect(id, { durationMs: origin.durationMs + delta });
    };
    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      session.commitEdit();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
  }

  function timelineWheel(event: WheelEvent) {
    if (
      (event.ctrlKey || event.metaKey) &&
      (event.target as Element).closest('.ruler, .lane, .lane-canvas')
    ) {
      event.preventDefault();
      const bounds = timelineContainer!.getBoundingClientRect();
      const x = event.clientX - bounds.left - headerWidth;
      session.zoomAt(Math.max(0, Math.min(session.laneWidth, x)), event.deltaY < 0 ? 1 : -1);
    } else if (event.shiftKey && timelineContainer) {
      event.preventDefault();
      session.manualFollowSuspended = true;
      timelineContainer.scrollLeft += event.deltaY + event.deltaX;
    } else if (event.deltaX !== 0) {
      // Preserve native trackpad scrolling, while treating its horizontal pan as manual navigation.
      session.manualFollowSuspended = true;
    }
  }
</script>

<section
  class="timeline"
  aria-label="Timeline"
  onpointerup={endPointerGesture}
  onpointercancel={endPointerGesture}
  onlostpointercapture={endPointerGesture}
>
  <EffectStrip {session} />
  <p class="tools-hint" aria-hidden="true">Track, keyframes, and view · scroll for more</p>
  <div class="timeline-tools" role="region" aria-label="Timeline controls">
    <div class="tool-group" role="group" aria-label="Track">
      <span class="group-label">Track</span>
      <label class="layout-picker"
        >Layout
        <select
          aria-label="Track layout"
          title="Ambient is one channel. 2.0 is left and right. 3.0 adds center. 5.0 surround adds surround left and surround right."
          value={session.track?.metadata.channelLayout ?? 'LAYOUT_2_0'}
          onchange={onLayout}
        >
          <option value="LAYOUT_AMBIENT">Ambient</option>
          <option value="LAYOUT_2_0">2.0 stereo</option>
          <option value="LAYOUT_3_0">3.0 (L C R)</option>
          <option value="LAYOUT_5_0">5.0 surround</option>
        </select>
      </label>
      <label class="snap-toggle" title="Snap drags to nearby keyframes, scene cuts, and ruler marks"
        ><input
          type="checkbox"
          aria-label="Magnetic snapping"
          checked={session.snapEnabled}
          onchange={(event) =>
            session.setSnapEnabled((event.currentTarget as HTMLInputElement).checked)}
        />Snap</label
      >
      <label class="spacing-picker" title="Minimum time between keyframes on the same lane"
        >Min spacing
        <select
          aria-label="Minimum cue spacing"
          value={String(session.minSpacingMs)}
          onchange={(event) => session.setSpacing((event.currentTarget as HTMLSelectElement).value)}
        >
          <option value="0">None</option>
          <option value="100">100 ms</option>
          <option value="200">200 ms</option>
          <option value="1000">1 s</option>
        </select>
      </label>
    </div>
    <div class="tool-group" role="group" aria-label="Keyframes">
      <span class="group-label">Keyframes</span>
      <button
        disabled={!session.activeChannelId}
        title={session.activeChannelId ? 'Add at the playhead (K)' : 'Select a lane first'}
        onclick={() => session.addAtPlayhead()}>Add keyframe</button
      >
      <button
        aria-label="Nudge earlier"
        disabled={!session.selection.length}
        title={session.selection.length
          ? 'Nudge selected keyframes one frame earlier (,)'
          : 'Select keyframes first'}
        onclick={() => session.nudgeSelection(-1)}>‹ frame</button
      >
      <button
        aria-label="Nudge later"
        disabled={!session.selection.length}
        title={session.selection.length
          ? 'Nudge selected keyframes one frame later (.)'
          : 'Select keyframes first'}
        onclick={() => session.nudgeSelection(1)}>frame ›</button
      >
    </div>
    <div class="tool-group" role="group" aria-label="Timeline view">
      <span class="group-label">View</span>
      <span class="zoom-label" id="timeline-zoom-label">Zoom</span>
      <button aria-label="Zoom out" title="Zoom out ([)" onclick={() => session.zoomKey('[', false)}
        >−</button
      >
      <button aria-label="Zoom in" title="Zoom in (])" onclick={() => session.zoomKey(']', false)}
        >+</button
      >
      <button aria-label="Fit movie" title="Show the whole movie" onclick={fitTimeline}
        >Fit movie</button
      >
      <button
        aria-label="Fit selection"
        disabled={!session.selection.length}
        title={session.selection.length
          ? 'Zoom until the selected keyframes fill the timeline'
          : 'Select one or more keyframes first'}
        onclick={() => runTimelineCommand('zoom-fit-selection')}>Fit selection</button
      >
      <button
        aria-label="Frame detail"
        title="Zoom until one proxy frame is one pixel wide"
        onclick={() => runTimelineCommand('zoom-frame-detail')}>Frame detail</button
      >
      <button
        class="tool-toggle"
        aria-label="Follow playhead"
        aria-pressed={session.followPlayhead}
        title={session.followPlayhead
          ? 'On. The timeline scrolls to keep the playhead in view. Turn off to look around.'
          : 'Off. Turn on to keep the playhead in view while playing.'}
        onclick={() => (session.followPlayhead = !session.followPlayhead)}>Follow playhead</button
      >
      <button
        aria-label="Reveal playhead"
        title="Scroll once so the playhead is visible, and turn follow back on"
        onclick={revealPlayhead}>Reveal playhead</button
      >
    </div>
  </div>
  <div class="timeline-extras" role="group" aria-label="Additional timeline tools">
    <EditorAuditionRange {session} />
    <EditorMarkers {session} />
  </div>
  <div
    class="timeline-scroll"
    role="region"
    aria-label="Timeline scroll area"
    bind:this={timelineContainer}
    onscroll={() => {
      if (timelineContainer) {
        session.scrollX = timelineContainer.scrollLeft;
        visibleWidth = timelineContainer.clientWidth;
      }
    }}
  >
    <div
      class="ruler"
      style={`--proxy-horizon:${proxyProcessedWidth}px;width:${timelineWidth}px;margin-left:${headerWidth}px`}
      bind:this={ruler}
      role="slider"
      aria-label="Timeline ruler"
      aria-valuemin="0"
      aria-valuemax={duration}
      aria-valuenow={Math.round(session.playheadMs)}
      aria-valuetext={`${format(Math.round(session.playheadMs))}; ${session.media?.proxy.state === 'failed' ? 'proxy unavailable' : !session.media || session.media.proxy.state === 'missing' ? 'proxy not built' : `proxy processed through ${format(proxyProcessedMs)}`}`}
      tabindex="0"
      onpointerdown={(event) => {
        beginPan(event);
        // Middle button pans; right button opens the scene marker menu without moving the playhead.
        if (event.button === 1 || event.button === 2) return;
        beginPointerGesture(event.currentTarget as HTMLElement, event);
        scrub(event);
      }}
      oncontextmenu={openRulerMenu}
      onpointermove={(event) => {
        if (event.buttons & 1) scrub(event);
      }}
      onkeydown={(event) => {
        if ((event.key === 'PageUp' || event.key === 'PageDown') && !event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();
          session.navigateKeyframe(event.key === 'PageUp' ? -1 : 1);
          return;
        }
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          event.stopPropagation();
          session.seekBoundary(event.key === 'End');
          return;
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          event.stopPropagation();
          if (event.shiftKey) session.skip(event.key === 'ArrowLeft' ? -1 : 1);
          else session.step(event.key === 'ArrowLeft' ? -1 : 1);
        }
      }}
    >
      {#if session.auditionRange.startMs != null && session.auditionRange.endMs != null && !session.loopReason}
        <div
          class="audition-highlight"
          aria-hidden="true"
          style={`left:${session.auditionRange.startMs * session.pxPerMs}px;width:${(session.auditionRange.endMs - session.auditionRange.startMs) * session.pxPerMs}px`}
        ></div>
      {/if}
      {#each chapterMarkers as chapter (chapter.timeMs)}
        <button
          type="button"
          class="chapter-marker"
          aria-label={`Chapter ${chapter.title} at ${format(chapter.timeMs)}`}
          title={`${chapter.title} · ${format(chapter.timeMs)}`}
          style={`left:${chapter.timeMs * session.pxPerMs}px`}
          onpointerdown={(event) => event.stopPropagation()}
          onclick={(event) => {
            event.stopPropagation();
            session.seek(chapter.timeMs);
          }}>C</button
        >
      {/each}
      {#each presentedScenes as handle (handle.key)}
        {@const timeMs = handleTime(handle)}
        <button
          type="button"
          class="scene-handle"
          class:cluster={handle.cluster > 1}
          class:user={handle.source === 'marker'}
          class:selected={session.selectedMarkerId === handle.id}
          class:dragging={markerDragPreview?.key === handle.key}
          aria-label={handle.cluster > 1
            ? `${handle.cluster} scene cuts near ${format(timeMs)}`
            : handle.source === 'cut'
              ? `Scene transition at ${format(timeMs)}`
              : `Marker ${handle.label} at ${format(timeMs)}`}
          title={handle.cluster > 1
            ? `${handle.cluster} scene cuts near ${format(timeMs)}. Zoom in to edit one.`
            : `${handle.label} · ${format(timeMs)}\nDrag to move · right-click for options`}
          style={`left:${timeMs * session.pxPerMs}px`}
          onpointerdown={(event) => {
            if (handle.cluster > 1) return;
            beginMarkerDrag(event, handle);
          }}
          onclick={(event) => {
            event.stopPropagation();
            if (suppressMarkerClick) {
              suppressMarkerClick = false;
              return;
            }
            session.selectedMarkerId = handle.id;
            session.seek(handle.timeMs);
          }}
          oncontextmenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            openSceneHandleMenu(event.clientX, event.clientY, handle);
          }}
          onkeydown={(event) => {
            if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
              event.preventDefault();
              event.stopPropagation();
              const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
              openSceneHandleMenu(rect.left, rect.bottom, handle);
            } else if (event.key === 'Delete' || event.key === 'Backspace') {
              event.preventDefault();
              event.stopPropagation();
              deleteSceneHandle(handle);
            }
          }}
        ></button>
      {/each}
      {#each ticks as tick (tick.timeMs)}
        <span
          class:major={tick.major}
          class="tick"
          aria-hidden="true"
          style={`left:${tick.timeMs * session.pxPerMs}px`}
          >{#if tick.major && (duration - tick.timeMs) * session.pxPerMs >= labelWidth}{format(
              tick.timeMs
            )}{/if}</span
        >
      {/each}
    </div>
    {#if snapGuide}
      <div
        class="snap-guide"
        role="status"
        style={`left:${headerWidth + snapGuide.timeMs * session.pxPerMs}px;height:${30 + session.channels.length * 40}px`}
      >
        <span>{snapGuide.label} {format(snapGuide.timeMs)}</span>
      </div>
    {/if}
    {#each chapterMarkers as chapter (chapter.timeMs)}
      <i
        class="chapter-line"
        aria-hidden="true"
        title={`${chapter.title} · ${format(chapter.timeMs)}`}
        style={`left:${headerWidth + chapter.timeMs * session.pxPerMs}px;height:${30 + session.channels.length * 40}px`}
      ></i>
    {/each}
    {#each presentedScenes.filter((handle) => handle.guide) as handle (handle.key)}
      {@const timeMs = handleTime(handle)}
      <i
        class={handle.source === 'cut' ? 'scene-cut' : 'scene-marker-line'}
        class:dragging={markerDragPreview?.key === handle.key}
        aria-hidden="true"
        title={`${handle.label} ${format(timeMs)}`}
        style={`left:${headerWidth + timeMs * session.pxPerMs}px;height:${session.channels.length * 40}px`}
      ></i>
    {/each}
    <i
      class="playhead"
      aria-hidden="true"
      style={`left:${headerWidth + session.playheadMs * session.pxPerMs}px;height:${30 + session.channels.length * 40}px`}
    ></i>
    {#each session.channels as channel (channel.id)}
      {@const laneKeyframes =
        renderedTrack?.keyframes.filter(
          (keyframe: Keyframe) => keyframe.channelId === channel.id
        ) ?? []}
      <div
        class="lane-row"
        style={`width:${timelineWidth + headerWidth}px;--timeline-header-width:${headerWidth}px`}
      >
        <div
          class="lane-header"
          role="group"
          aria-label={`${channel.displayName} channel controls`}
        >
          <button
            class="lane-name"
            oncontextmenu={(event) => {
              event.preventDefault();
              onCloseMenus();
              session.menuChannel = channel.id;
            }}
            onkeydown={(event) => {
              if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
                event.preventDefault();
                session.menuChannel = channel.id;
              }
            }}
            title={laneDescription(channel)}
            onclick={() => {
              session.clearSelection();
              onEffectSelected('');
              session.activeChannelId = channel.id;
            }}>{laneDescription(channel)}</button
          >
          <button
            type="button"
            aria-label={`Solo ${channel.displayName}`}
            aria-pressed={Boolean(session.solo[channel.id])}
            title={session.solo[channel.id]
              ? `Solo is on. Only ${channel.displayName} is sent to the bulbs. Click to preview every lane.`
              : `Solo. Preview only ${channel.displayName} on the bulbs. The other lanes stay in the timeline.`}
            onclick={() => session.toggleSolo(channel.id)}>S</button
          >
          <button
            type="button"
            aria-label={`Mute ${channel.displayName}`}
            aria-pressed={Boolean(session.mute[channel.id])}
            title={session.mute[channel.id]
              ? `Mute is on. ${channel.displayName} is left out of light preview. Click to include it.`
              : `Mute. Leave ${channel.displayName} out of light preview. The lane stays editable.`}
            onclick={() => session.toggleMute(channel.id)}>M</button
          >
        </div>
        <div
          class="lane"
          style={`--proxy-horizon:${proxyProcessedWidth}px`}
          role="presentation"
          ondragover={acceptEffectDrag}
          ondrop={(event) => dropEffect(event, channel.id)}
          oncontextmenu={(event) => {
            event.preventDefault();
            session.menuChannel = channel.id;
          }}
          onpointerdown={(event) => {
            beginPan(event);
            if (event.target === event.currentTarget) beginLane(event, channel.id);
          }}
        >
          <TimelineLane
            frames={laneKeyframes}
            scale={session.pxPerMs}
            scroll={session.scrollX}
            width={session.laneWidth}
            selected={session.selection}
            label={channel.displayName}
            defaultRgb={displayedRgb({
              ...channel.defaultColor,
              brightness: channel.defaultBrightness,
            })}
            processedThroughMs={laneProcessedMs}
            choose={(event, id) => chooseKeyframe(event, id)}
            begin={beginDiamond}
            beginBlank={(event) => beginLane(event, channel.id)}
          />
          {#if session.track?.keyframes.length === 0}
            <span class="lane-empty">Click to add a keyframe</span>
          {/if}
          {#each session.track?.effects.filter((effect: EffectKeyframe) => effect.channelId === channel.id) ?? [] as effect (effect.id)}
            <div
              class="effect-block"
              style={`left:${timeToContentX(effect.timestampMs, session.pxPerMs, duration) ?? 0}px;width:${Math.max(24, effect.durationMs * session.pxPerMs)}px`}
            >
              <button
                type="button"
                class="effect-body"
                aria-label={`${effect.effectType} effect at ${format(effect.timestampMs)}`}
                title="Drag to move. Use the edge to change duration."
                onpointerdown={(event) => {
                  onEffectSelected(effect.id);
                  session.clearSelection();
                  session.activeChannelId = channel.id;
                  beginEffectGesture(event, effect.id, 'move', effect);
                }}
                onclick={(event) => {
                  event.stopPropagation();
                  onEffectSelected(effect.id);
                  session.clearSelection();
                  session.activeChannelId = channel.id;
                }}>{effect.effectType}</button
              >
              <button
                type="button"
                class="effect-resize"
                aria-label={`Resize ${effect.effectType}`}
                title="Drag to change duration"
                onpointerdown={(event) => beginEffectGesture(event, effect.id, 'resize', effect)}
              ></button>
            </div>
          {/each}
          <!-- Only the focused selection gets a DOM focus target; all marks are canvas pixels. -->
          {#each laneKeyframes
            .filter((frame: Keyframe) => frame.id === session.primarySelectionId)
            .slice(0, 1) as keyframe (keyframe.id)}
            {#if session.selection.length === 1 && keyframe.interpolation === 'LINEAR'}
              <button
                class="fade-handle"
                aria-label="Incoming fade start"
                title="Drag incoming fade start; use Fade length in Inspector for an exact duration"
                style={`left:${Math.max(0, keyframe.timestampMs - keyframe.transitionMs) * session.pxPerMs}px`}
                onpointerdown={(event) => beginFadeGesture(event, keyframe)}
                onkeydown={(event) => {
                  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault();
                    event.stopPropagation();
                    const delta =
                      Math.round(1000 / (session.media?.proxy.fps ?? 24)) *
                      (event.shiftKey ? 10 : 1);
                    session.setTransition(
                      String(
                        Math.max(
                          0,
                          Math.min(
                            keyframe.timestampMs,
                            keyframe.transitionMs + (event.key === 'ArrowLeft' ? delta : -delta)
                          )
                        )
                      )
                    );
                  }
                }}>↔</button
              >
            {/if}
            <button
              class="diamond"
              aria-label={`${channel.displayName} keyframe at ${format(keyframe.timestampMs)}`}
              class:selected={session.selection.includes(keyframe.id)}
              aria-pressed="true"
              tabindex="0"
              style={`left:${timeToContentX(keyframe.timestampMs, session.pxPerMs, duration) ?? 0}px;background:transparent`}
              onpointerdown={(event) => beginDiamond(event, keyframe.id)}
              onclick={(event) => {
                event.stopPropagation();
                if (event.detail === 0) chooseKeyframe(event, keyframe.id);
              }}
            ></button>
          {/each}
        </div>
      </div>
    {/each}
    {#if marqueeRect}
      {@const left = Math.max(session.scrollX, Math.min(marqueeRect.x0, marqueeRect.x1))}
      {@const right = Math.min(
        session.scrollX + session.laneWidth,
        Math.max(marqueeRect.x0, marqueeRect.x1)
      )}
      {@const top = Math.max(0, Math.min(marqueeRect.y0, marqueeRect.y1))}
      {@const bottom = Math.min(
        session.channels.length * 40,
        Math.max(marqueeRect.y0, marqueeRect.y1)
      )}
      <div
        class="selection-rectangle"
        role="img"
        aria-label="Selection rectangle"
        style={`left:${headerWidth + left}px;top:${30 + top}px;width:${Math.max(0, right - left)}px;height:${Math.max(0, bottom - top)}px`}
      ></div>
    {/if}
  </div>
  <ContextMenuComponent menu={markerMenu} onclose={() => (markerMenu = null)} />
</section>

<style>
  .fade-handle {
    position: absolute;
    top: 0;
    min-height: 16px;
    height: 16px;
    width: 20px;
    padding: 0;
    transform: translateX(-50%);
    border: 1px solid var(--accent);
    background: var(--surface);
    color: var(--text);
    z-index: 3;
    cursor: ew-resize;
    touch-action: none;
  }
  .audition-highlight {
    position: absolute;
    top: 0;
    height: 100%;
    border-inline: 2px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 15%, transparent);
    pointer-events: none;
  }
  /* Scene marker handles sit in a thin strip along the ruler's bottom edge so the
     timecode labels at the top stay readable. The button is the hit area; ::before is the notch. */
  .scene-handle {
    position: absolute;
    bottom: 0;
    z-index: 3;
    width: 14px;
    min-width: 0;
    height: 11px;
    min-height: 0;
    padding: 0;
    transform: translateX(-50%);
    border: 0;
    border-radius: 0;
    background: transparent;
    cursor: grab;
    touch-action: none;
    --scene-handle-color: color-mix(in srgb, var(--text) 45%, transparent);
  }
  .scene-handle::before {
    content: '';
    position: absolute;
    left: 50%;
    bottom: 0;
    width: 9px;
    height: 7px;
    transform: translateX(-50%);
    background: var(--scene-handle-color);
    clip-path: polygon(0 0, 100% 0, 50% 100%);
    transition: background var(--transition);
  }
  .scene-handle.user {
    --scene-handle-color: color-mix(in srgb, var(--accent) 75%, transparent);
  }
  .scene-handle:hover:not(:disabled),
  .scene-handle:active:not(:disabled) {
    background: transparent;
    border-color: transparent;
  }
  .scene-handle:hover:not(:disabled),
  .scene-handle:focus-visible {
    --scene-handle-color: var(--text);
  }
  .scene-handle.user:hover:not(:disabled),
  .scene-handle.selected,
  .scene-handle.dragging {
    --scene-handle-color: var(--accent);
  }
  .scene-handle.cluster {
    cursor: zoom-in;
    --scene-handle-color: color-mix(in srgb, var(--text) 28%, transparent);
  }
  .scene-handle.dragging {
    cursor: grabbing;
    z-index: 4;
  }
  .chapter-marker {
    position: absolute;
    top: 14px;
    transform: translateX(-50%);
    z-index: 4;
    min-width: 16px;
    min-height: 14px;
    padding: 0 2px;
    border: 1px solid var(--warning);
    border-radius: 2px;
    background: var(--surface);
    color: var(--warning);
    font-size: 9px;
    font-weight: 700;
    line-height: 12px;
  }
  .snap-guide {
    position: absolute;
    top: 0;
    border-left: 1px dashed var(--accent);
    pointer-events: none;
    z-index: 4;
  }
  .snap-guide span {
    position: absolute;
    top: 1px;
    left: 3px;
    white-space: nowrap;
    color: var(--text);
    background: var(--surface);
    font-size: 11px;
  }
  button {
    min-height: 32px;
    padding: 6px 10px;
  }
  select {
    min-height: 34px;
    padding: 6px 10px;
  }
  .timeline {
    display: flex;
    flex-direction: column;
    grid-column: 1 / -1;
    min-width: 0;
    min-height: 0;
    border-top: 1px solid var(--border-strong);
    background: var(--surface);
    padding: 8px 16px;
  }
  .tools-hint {
    display: none;
  }
  .timeline-extras {
    display: flex;
    flex: 0 0 auto;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0 16px;
    max-height: 120px;
    overflow: auto;
  }
  .timeline-extras > :global(details[open]) {
    flex-basis: 100%;
  }
  .timeline-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    height: auto;
    min-height: 36px;
    min-width: 0;
    flex: 0 0 auto;
  }
  .tool-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding-right: 8px;
    border-right: 1px solid var(--border);
  }
  .tool-group:last-child {
    border-right: 0;
  }
  .group-label,
  .zoom-label {
    color: var(--text-subtle);
    font-size: 10px;
    font-weight: 650;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .layout-picker,
  .spacing-picker,
  .snap-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex: 0 0 auto;
    white-space: nowrap;
  }
  .layout-picker select,
  .spacing-picker select {
    width: auto;
    min-width: 8.75rem;
    flex: 0 0 auto;
  }
  .snap-toggle {
    min-height: 32px;
    padding: 0 8px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface2);
  }
  .snap-toggle:has(input:checked) {
    color: var(--on-accent);
    border-color: transparent;
    background: var(--accent);
    font-weight: 650;
  }
  .tool-toggle[aria-pressed='true'] {
    color: var(--on-accent);
    border-color: transparent;
    background: var(--accent);
    font-weight: 650;
  }
  .timeline :global(summary) {
    justify-content: flex-start;
    min-height: 28px;
    padding: 2px 0;
    border: 0;
    background: transparent;
    color: var(--text-muted);
    font-size: 12px;
    font-weight: 550;
  }
  .timeline :global(summary:hover) {
    background: transparent;
    color: var(--text);
  }
  @media (max-width: 750px) {
    .tools-hint {
      display: block;
      margin: 0 0 4px;
      color: var(--text-muted);
      font-size: 11px;
    }
    .tool-group[aria-label='Timeline view'] {
      order: -1;
    }
    .timeline-tools {
      height: auto;
      max-height: 108px;
      overflow-y: auto;
      overscroll-behavior: contain;
      align-content: flex-start;
      min-height: 36px;
      flex: 0 0 auto;
      flex-wrap: wrap;
    }
    .timeline-scroll {
      height: auto;
      min-height: 0;
      flex: 1 1 auto;
    }
  }
  .timeline-scroll {
    overflow: auto;
    flex: 1 1 0;
    min-height: 0;
    position: relative;
    cursor: grab;
  }
  .timeline-scroll:active {
    cursor: grabbing;
  }
  .ruler {
    height: 30px;
    display: flex;
    justify-content: space-between;
    position: relative;
    align-items: center;
    border-bottom: 1px solid var(--border-strong);
    background: linear-gradient(
      to right,
      var(--timeline-ruler-bg) 0 var(--proxy-horizon),
      var(--timeline-unavailable-bg) var(--proxy-horizon) 100%
    );
    cursor: ew-resize;
    touch-action: none;
  }
  .tick {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    border-left: 1px solid var(--timeline-grid-line);
    pointer-events: none;
    color: var(--text-muted);
    font: 11px/1.2 var(--font-mono);
  }
  .tick.major {
    border-color: var(--border-strong);
  }
  .tick.major {
    white-space: nowrap;
  }
  .tick.major:not(:empty) {
    padding-top: 2px;
  }
  /* Subtle guides: they start below the ruler so they never cross the timecodes. */
  .scene-cut,
  .scene-marker-line {
    position: absolute;
    z-index: 1;
    top: 30px;
    width: 1px;
    background: color-mix(in srgb, var(--text) 18%, transparent);
    pointer-events: none;
  }
  .scene-marker-line {
    background: color-mix(in srgb, var(--accent) 45%, transparent);
  }
  .scene-cut.dragging,
  .scene-marker-line.dragging {
    background: color-mix(in srgb, var(--accent) 70%, transparent);
  }
  .chapter-line {
    position: absolute;
    z-index: 1;
    top: 0;
    width: 1px;
    border-left: 1px dashed var(--warning);
    pointer-events: none;
  }
  .playhead {
    position: absolute;
    z-index: 2;
    top: 0;
    width: 2px;
    background: var(--timeline-playhead);
    pointer-events: none;
  }
  .lane-row {
    height: 40px;
    display: grid;
    grid-template-columns: var(--timeline-header-width) minmax(0, 1fr);
    border-bottom: 1px solid var(--border);
  }
  .lane-header {
    position: sticky;
    left: 0;
    z-index: 2;
    background: var(--surface);
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .lane-name {
    display: block;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    border: 0;
    background: transparent;
  }
  .lane-header button[aria-pressed='true'] {
    color: var(--on-accent);
    border-color: transparent;
    background: var(--accent);
    font-weight: 700;
  }
  .lane {
    touch-action: none;
    position: relative;
    background: linear-gradient(
      to right,
      var(--timeline-lane-bg) 0 var(--proxy-horizon),
      var(--timeline-unavailable-bg) var(--proxy-horizon) 100%
    );
    cursor: crosshair;
  }
  .lane-empty {
    position: absolute;
    left: 12px;
    top: 10px;
    color: var(--text-subtle);
    font-size: 11px;
    pointer-events: none;
  }
  .selection-rectangle {
    position: absolute;
    pointer-events: none;
    z-index: 1;
    border: 1px solid var(--accent-text);
    background: var(--accent-soft);
  }
  .diamond {
    position: absolute;
    top: 12px;
    width: 14px;
    height: 14px;
    padding: 0;
    transform: translateX(-50%) rotate(45deg);
    min-height: 0;
    border: 2px solid var(--bg);
  }
  .diamond.selected {
    outline: 2px solid var(--on-video);
  }
  .effect-block {
    position: absolute;
    top: 5px;
    bottom: 5px;
    display: flex;
    min-width: 24px;
    overflow: hidden;
    background: var(--effect-bg);
    border: 1px solid var(--effect-border);
    border-radius: 4px;
    z-index: 2;
  }
  .effect-body {
    flex: 1;
    min-width: 0;
    padding: 0 4px;
    overflow: hidden;
    color: var(--text);
    background: transparent;
    border: 0;
    font-size: 10px;
    text-align: left;
    cursor: grab;
  }
  .effect-resize {
    flex: 0 0 8px;
    padding: 0;
    background: var(--effect-border);
    border: 0;
    cursor: ew-resize;
  }
  @media (max-width: 500px) {
    .timeline-tools {
      height: auto;
      min-height: 36px;
      flex-wrap: wrap;
      justify-content: flex-start;
    }
    .timeline-scroll {
      height: auto;
      min-height: 0;
      flex: 1 1 auto;
    }
  }
  @media (max-width: 750px) {
    .timeline {
      grid-column: 1;
    }
  }
</style>
