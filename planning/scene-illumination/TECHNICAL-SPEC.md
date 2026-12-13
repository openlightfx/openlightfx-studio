# LiMo add-on technical specification

**Local-only planning document: do not commit.**

Read [README.md](README.md) and the [current execution matrix](IMPLEMENTATION.md#current-execution-state). The owner has approved the design for implementation and removed plan-level gates. Parts of the worker, plugin, and Studio contracts below now exist, but this document describes the intended design rather than a guarantee that every proposed interface is implemented. Keep the actual contracts coordinated and tested.

**Current integration gap:** a real 21-frame synthetic LiMo result reached plugin review but had no applicable range under the current temporal-consistency and directional-coverage rules. Complete the intended evidence-based stable-span/refinement and track-application behavior without presenting unsupported directions as observed. The plugin currently supports worker pairing only over loopback; a remote-worker path remains unfinished.

## 1. Estimation contract and limits

Estimate camera-relative **incoming RGB radiance by direction**, not a 3D arrangement of visible image pixels. An HDR environment map is directional illumination at a chosen probe position. It does not establish a source's metric distance, physical identity, or a uniquely correct reconstruction of a film set.

Off-screen lighting is ambiguous. Shading, shadows, geometry, reflections, and multiple frames may help; models can also hallucinate. Do not promise true off-screen recovery or calibrated confidence.

The initial playback result is ordinary v1 `.lightfx` channel states. A later directional-sphere visualization can display azimuth/elevation/spread at a conventional radius; never present that radius as recovered distance. No height/LFE/new channel layout or full scene reconstruction is implied.

## 2. Source preparation and scene-driven work planning

**Existing scene detection is authoritative. There are no fixed-time inference anchors, per-second model jobs, every-N-seconds probes, or periodic fallback when a scene is long.** Cheap frame observation may have a documented detection cadence; that cadence does not schedule expensive inference. A model window's frame count and an event detector's debounce are not an inference interval.

### Source and boundary contract

1. Resolve the movie through the plugin and require a ready edit proxy and current `SceneCutStore` document. Reuse detected, moved, added, and deleted markers exactly as current pre-fill does. Include movie start/end, normalize duplicate boundary times, and never submit an empty interval. The detector's "scenes" are usually shots, not guaranteed views of one physical set.
2. Snapshot source/proxy identity, actual source time mapping, detector settings/generation, ordered marker IDs/times, and a semantic boundary revision. Derive a scene key from source identity and its enclosing boundaries; labels alone should not cause new inference. Do not identify the source solely by a mutable Emby numeric ID.
3. A cut/source/proxy change invalidates dependent work. Rebuild the plan against current boundaries before resume/apply; reuse an unaffected result only after validating all local source/boundary/profile dependencies. Never combine estimates across a new cut just because an old job completed.
4. Extract model-resolution, ordered frames strictly within each planned scene/state. Never average frames into a blurred inference image. LiMo was trained on 21 frames at 512x512: initially use consecutive frames at the validated cadence, not 21 widely spaced frames stretched across an entire scene. Test edge padding/duplicate-frame masks for scenes shorter than the model window; no neighboring-scene frames may supply padding.
5. Exclude letterboxing/subtitles where possible without discarding useful content. Record crop/pad/resize transforms and adjust intrinsics/geometry; never squash widescreen footage into a square with unchanged FOV. Audit proxy/source HDR metadata, model input color space, and tone mapping; do not tone-map twice or brighten away the film's darkness.
6. Send only required scoped frames/clips to the worker, with exact timestamps/transforms. No audio, movie-library mount, room/bulb configuration, or general Emby access. Bound and expire private temporary media; never upload them for training or commit them.

### Plugin-owned scene planner

The planner is a pure, versioned plugin component, not a second scene detector and not a Studio-side algorithm. Its inputs are current scene boundaries plus low-resolution observations. Use existing `EffectPrefill` timing observations where appropriate; add measured low-cost lighting-change/camera-motion features where missing. Persist feature/profile versions and evidence separately from the durable scene-marker document. This analysis must not silently add/move scene markers or treat a foreground color change as a known new light direction.

For each scene:

1. Analyze the scene's low-resolution frame stream for stable appearance spans, fades/flashes, sustained brightness/chromaticity changes, occlusion, and camera movement. Score robust/background evidence where practical, rather than treating every moving object as a lighting change. Test thresholds, hysteresis, and rejection behavior; these are quality indicators, not model confidence probabilities.
2. For a stable span, choose one **actual contiguous representative window** from its well-observed interior, away from transitions, clipping, heavy occlusion, and transient events. Rank windows deterministically by stability and representativeness of the span's features; do not automatically choose a wall-clock grid point, midpoint, or the legacy zone sampler's fixed skip offset. A long unchanged scene still has one such work item.
3. A sustained lighting change, significant viewpoint change, or unresolved estimate creates additional work tied to that evidence: representative windows for the distinct states, and a transition/event window when needed. Internal lighting-state spans are analysis results, not new user scene markers. Do not assume shot/reverse-shot shares a camera-relative lighting vector.
4. Use the returned temporal estimates to validate the proposed stable/transition interpretation. Contradictory output or poor directional coverage can request targeted refinement. In continuously changing scenes, extend coverage around the observed change trajectory; contiguous/overlapping windows are allowed only where that evidence requires them, not because elapsed time reached a threshold.
5. Stop under a versioned per-scene evaluation/refinement budget and explicit quality criteria. If a complex scene cannot be covered adequately within budget, mark its unresolved range and offer a deliberate higher-cost scene reanalysis. Do not quietly call it complete, interpolate unsupported directions, skip a detected scene, or switch to a periodic schedule. Work budgets cap cost; they are not sampling timers.

A fully black scene may use an explicit, tested intentional-black result rather than infer nonexistent visible evidence; other unsupported scenes need review, not an automatic black replacement. Foreground-only motion should not create repeated inference, but a camera pan must not inherit a stale camera-relative direction. Cheap observations can miss off-screen changes: characterize that limitation rather than claim complete recovery.

### Durable work manifest

Proposed per-work-item fields: `sceneKey`, `boundaryRevision`, `[startMs,endMs)`, `stateKey`, `selectionReason`, triggering evidence/range, representative input timestamps, source/transform/profile digests, refinement parent, evaluation budget used/remaining, and coverage/quality flags. Field names are proposals; contracts belong to ILLUM-002. Separate the **observed input window** from the **scene/state range to which its estimate is extended**; that extension is a tested approximation, not an observation of every frame.

Count all analyzed scenes, accepted holds, event/change work, quality escalations, unresolved ranges, and actual denoiser evaluations. Progress is scenes/states resolved versus unresolved plus the active stage; explain when evidence expands the plan instead of presenting a misleading fixed percent/ETA. No movie-duration divided by assumed inference-spacing estimate.

## 3. LiMo inference adapter

The inspected upstream **reference** path is below. It is not a requirement to ship eight passes and detailed HDR for every scene:

```text
frames
  -> Video Depth Anything metric depth + MoGe camera/FOV estimate
  -> virtual probe position/size + geometric condition maps
  -> conditioned Wan2.2 TI2V-5B with LiMo fine-tuned checkpoint
  -> mirrored + diffuse probe predictions at several exposures
  -> temporally consistent HDR optimization
  -> per-frame HDR environment maps
```

Private CPU and RTX 4070 experiments exercised depth, all eight sphere/exposure runs, and middle-frame HDR optimization. They used manual FOV/probe assumptions, not MoGe or temporal HDR, and did not validate the viewer-relative contract. The lab's per-second driver is expressly not the integration planner. See the [experiment records](DEPENDENCIES-AND-RIGHTS.md#3-hardware-and-download-evidence).

The sphere is the released model's learned lighting-probe representation. A mirror pixel maps through the probe geometry to an incoming-light direction, not a position on the cinema screen; one probe informs all layout channels. Its finite scene position is not automatically camera-origin lighting. Avoid naive sphere-quadrant sampling, and do not propose removing its prediction without retraining as a free optimization.

Implementation requirements:

- Extract an inference-only headless adapter, not a hosted Gradio demo or training script. Remove author-machine absolute paths and interactive Blender steps.
- Implement automatic near-camera probe placement and test its coordinate conventions. A visible finite probe cannot simply be placed exactly at the camera origin.
- Prefer the video backend initially. Do not silently substitute independent image-model inference or install both large backbones by default.
- Pin code, exact weights, scheduler/steps, exposures, seed policy, input transform, geometry backend, optimizer settings, and output orientation. Seeds alone do not ensure temporal consistency.
- The reference demo uses two sphere types and four exposures (0, -3, -6, -9): **eight diffusion runs**, then HDR optimization. The CLI example uses five exposures. Explicitly version cheaper selected profiles; compare their complete output/cost against the reference rather than silently dropping work while claiming reference-equivalent quality.
- Stage geometry, diffusion, and HDR work to control memory; unload models when no longer needed. Validate finite, nonnegative radiance and bounded artifact sizes.
- Fail closed on missing/corrupt weights. The upstream depth-loading path conditionally skips loading if a file is absent; do not allow an uninitialized network to produce a seemingly successful result. Audit missing/unexpected keys when upstream uses `strict=False`; allow only documented architecture differences.
- Record the actual depth model and its applicable terms; do not describe noncommercial weights as commercially licensed.
- Remove public sharing. Both inspected Gradio scripts call `launch(...server_name="0.0.0.0", share=True)`; shipping that behavior is unacceptable.

### Efficient scene-driven implementation

Implement the proven LiMo design as a headless worker that returns useful temporal directional radiance. Record the actual material, exposure, step, and refinement work; keep scene-level budgets and expose unresolved coverage. Preserve clipping and missing-direction flags instead of inventing radiance. Project channels in the plugin, not the worker. Use returned frames rather than discarding all but the middle frame, preserve event timing, and avoid per-frame brightness normalization. No separate profile-comparison or lab-optimization workstream is required.

## 4. Orientation, projection, and temporal processing

Keep this authoring stage in the plugin, with one pure, unit-tested implementation. The worker emits radiance plus orientation metadata; Studio displays results but does not invent a projection/routing implementation.

### Coordinate convention

Proposed canonical directions: +X is viewer-right, +Y up, +Z toward the screen. Azimuth 0 is screen-forward, +90 degrees right, +/-180 rear, -90 left. For azimuth `a` and elevation `e`, a unit direction is:

```text
d = (cos(e) * sin(a), sin(e), cos(e) * cos(a))
```

Implement and document the LiMo ball-unwrapping conversion rather than assuming the same handedness as Blender/OpenGL/OpenCV or borrowing another model's orientation. Tests must catch front/back swaps, left/right mirrors, seams, and polar weighting errors.

### Channel projection

For each layout channel `c`, compute a broad directional contribution:

```text
C_c(t) = integral over sphere [ L(direction, t) * W_c(direction) dOmega ]
```

- `L` is linear HDR RGB radiance, not gamma-encoded image color. `W_c` is a nonnegative, overlapping directional kernel defined by the track layout, independent of bulbs and room dimensions.
- Finalize kernel widths, normalization, elevation treatment, and the diffuse/ambient policy using fixtures. A possible policy is per-direction weights summing to one; do not independently normalize every channel/frame to full brightness.
- Equirectangular pixels are not equal solid angles. Include latitude weighting; do not sample five individual pixels or treat map columns as screen zones.
- For 5.0, define front-left/center/front-right/rear-left/rear-right coverage. There is no sixth ambient channel in 5.0 and no height channel: distributed illumination/elevation must be reduced deliberately into the declared layout.
- Generate exactly the selected layout's channels, also handling Ambient, 2.0, and 3.0 with their own tested projection kernels. This is **not room fold-down**. Existing RoomRouter subsequently routes those authored channels to physical bulbs and remains unchanged.
- Prefer the minimum validated directional resolution, not a detailed map merely because upstream emits one. The initial worker contract returns a versioned coarse canonical linear-radiance map with timestamp/orientation/coverage metadata; the plugin alone projects it. A lobe-plus-diffuse representation is a later contract option, not a second mandatory pipeline. Preserve sufficient analysis/provenance for reproducibility without pretending lobes establish physical XYZ locations.

### Temporal and brightness behavior

- Stabilize maps/lobes or projected channels within a shot, not input images. Never blindly average camera-relative maps from different viewpoints.
- Initial semantics are camera-relative, not world-locked across shots or shot/reverse-shot. World-locked behavior would need camera/scene registration and is not included.
- Hold a stable scene/state estimate over its explicitly recorded applicability range. Add cues for observed lighting changes, not periodic keyframes. Stitch evidence-driven overlapping windows without duplicate timestamps or seams. At a hard cut, terminate the previous state and establish the next scene's state at the actual boundary; no default one-second crossfade or future state leaking backward through interpolation. Fades/dissolves use their detected intervals, not a global transition duration.
- Cheap fade/flash/siren observations provide timing and, where validated, bounded modulation of an established lighting state. They do not assign a new surround direction from screen position. A new light color/direction that cannot be justified by the existing state requires an event/state inference or visible unresolved flag; do not add a generic white flash to every channel by default. Keep effects opt-in as appropriate, prevent ML/event double counting, and test the combined safety behavior.
- Use stable shot-level exposure scaling, gamut mapping, intensity limits, and temporal parameters. Do not auto-brighten dark shots, white-balance away authored colors, or induce brightness pumping through frame-wise normalization.
- Use conservative behavior for ambiguous estimates, with explicit quality flags; ensemble disagreement is not a calibrated probability. Never silently fall back to screen-zone generation or Turbo.
- Bake transitions and simplify keyframes against a measured error budget. Recompute existing safety metadata and preserve existing playback photosensitivity/brightness protections. ML estimates must not bypass those protections.

## 5. Worker and plugin contracts

A separate worker repository/package is anticipated; `openlightfx-illumination-worker` is a **provisional name**, not an existing release. Decide its location in ILLUM-002. Keep worker transport model-neutral even though LiMo is the chosen backend.

Proposed worker surface:

| Operation           | Required semantics                                                                                                                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capabilities/health | Protocol versions, engine/model manifest digest, supported inputs/profiles, GPU/runtime information, readiness and machine-readable reasons. CUDA visibility alone is not readiness.                                              |
| Pair/revoke         | Short-lived bootstrap code, authenticated confirmation of worker identity, revocable dedicated credential. No Emby administrator token sent to the worker.                                                                        |
| Submit job          | Idempotency key, scene/state work manifest and selection reason, boundary revision, exact input timestamps versus applicability range, bounded scoped inputs, profile/budget and output contract version.                         |
| Poll/events         | Durable job ID, monotonic event cursor, scene/state resolution, refinement/escalation counts and reasons, actual evaluations, unresolved coverage, recoverable failure, result identity. No fictitious precision in ETA.          |
| Cancel/pause/resume | Acknowledged safe boundaries, restart recovery, explicit memory release, retry semantics.                                                                                                                                         |
| Fetch artifacts     | Authenticated bounded reads of immutable coarse radiance/provenance; checksums, dimensions, linear color/exposure contract, direction convention, timestamps, observed/applicable ranges and coverage flags validated before use. |

Plugin-side API evolution:

- Add an explicit generation strategy and layout/channel contract, for example a discriminated `screen-zones` versus `scene-illumination` request. Retain compatibility for existing zone clients. Current requests require 1-6 zones; do not pass fabricated zones just to reuse validation.
- Capability, pairing, model download/control, and generation writes are admin-only. Preserve Emby's `[Authenticated]` / `[Authenticated(Roles = "Admin")]` and camelCase `[DataMember]` patterns; test actual serialized JSON through Emby.
- Separate engine readiness (`not_installed`, `unpaired`, `downloading`, `ready`, `incompatible`, `offline`, etc.) from job lifecycle (`queued`, `preparing`, `geometry`, `inference`, `reconstructing`, `projecting`, `paused`, `completed`, `canceled`, `failed`). Exact wire states/versioning are a contract task; current clients only recognize pending/processing/done/failed.
- Persist queue/checkpoints/results under the plugin-owned storage root or explicit worker model/work caches, outside media libraries. Bound disk use and define recovery for interrupted writes and garbage collection.
- Persist the scene plan, observation versions, source/cut/profile/model identities, submission track revision/range, per-state/window reasons/budgets, completed work, event cursor, result hash, and provenance. Recovery must not duplicate scene work or cues. Replan changed boundaries rather than blindly resuming an old timestamp list; expose partial/unresolved scenes before application.
- Never run untrusted shell arguments, arbitrary checkpoint code, or arbitrary artifact paths. Defend input-fetch URLs against credential forwarding/redirect abuse; scope network access to the paired peer and submitted job. Use restricted media capabilities rather than general API credentials.

## 6. Editor integration and user journey

Add the option within the existing Pre-fill journey; do not create a generic settings/marketplace application or a second timeline. Reuse shared controls and semantic theme tokens.

1. With no worker, existing screen-zone pre-fill and all editing remain usable. A meaningful explanation links to the optional engine setup; no dead installation button or compulsory download.
2. Choose local or another LAN computer for the worker. Show prerequisites, detected GPU/available memory, storage, download size, license information, and actionable incompatibility reasons.
3. Pair through an expiring code and confirmed engine identity. Show download progress; approve large downloads explicitly. Never require JSON, Conda, Blender, or pasted administrator keys.
4. Run an end-to-end synthetic readiness test, then offer analysis of a selected detected scene before the full job. The plugin resolves existing scene identity/bounds; Studio never constructs a periodic timestamp list or asks for an inference interval.
5. Choose existing scene(s) or the movie, and intent (private experimentation versus creator workflow); explain clearance/readiness, submit, and permit cancel/resume. Show scenes resolved, dynamic/refinement work, profile escalation and unresolved ranges with reasons. Qualify ETA using the actual planned scene workload and measured profiles, not movie duration divided by a fixed spacing. Closing Studio does not destroy a server-owned job.
6. Review a completed result, then apply it as one undoable transaction. Do not hold `session.beginEdit` open during hours of processing. Preserve manual work and unrelated generated ranges; avoid the existing blanket `ai-gen-` removal policy for the new backend.
7. Capture the submission revision. If the track changes while inference runs, require an explicit conflict/rebase choice before applying; never overwrite a newer track with the original snapshot. Failure/cancel must not silently commit a partial destructive edit.
8. Recompute safety, save/export/reload, and verify provenance survives. Existing tracks remain playable after disconnect/uninstall, without any ML/model license acquisition by the playback user merely to consume channel data.

Implement range replacement/collision policy, partial-result opt-in, progress navigation, and keyboard/focus behavior as part of the UI journey. Do not auto-seek the playhead for every worker update while the person is editing another moment.

## 7. Packaging, security, and scheduling

- Keep Python, CUDA, and weights out of the Emby DLL and embedded Studio zip. Core startup/playback must not probe/download models or wait for the worker.
- Initial worker target: a pinned, minimal Linux x86-64 NVIDIA container. A supported installer should ultimately hide package/container management. Native Windows/WSL2, AMD, Apple, ARM NAS, and CPU-only paths are not promised by this plan.
- Install host GPU drivers/container runtime separately with appropriate user/admin consent. Never give Emby a Docker socket, privileged container, host-root installer, or driver management role.
- Run the worker non-root with narrow mounts, authenticated transport, bounded input sizes/durations, health checks, and resource limits. Same-host bind should be loopback/restricted; remote use needs authenticated encryption or a documented trusted VPN/private deployment. Do not expose unauthenticated inference or Gradio tunnels.
- Models live in a separate persistent cache. Runtime and manifest versions are pinned, verified, upgradable/rollbackable independently, and protocol-negotiated. No floating `latest` model assets or arbitrary downloaded Python/checkpoints. Treat `.pt`/pickle loading as a security boundary; favor audited tensor-only loading/conversion where possible.
- Default one inference job per GPU. On a shared Emby GPU, yield to playback/transcoding at safe chunk boundaries and **unload** models. Process suspension does not free VRAM. Separate containers do not isolate GPU memory consumption.
- An unplugged/failed/OOM worker must not crash or stall Emby. Resume validated completed work after restart; do not silently downgrade model/precision/resolution without recording the changed profile and user-facing consequences.
- Uninstall preserves tracks and offers independent deletion of temporary media/models. No telemetry/frame upload or upstream training contribution by default.

Hardware/download evidence and licensing findings are in [DEPENDENCIES-AND-RIGHTS.md](DEPENDENCIES-AND-RIGHTS.md). Report measured configurations and throughput accurately; do not present unmeasured estimates as verified results.
