# Optional LiMo scene illumination — implementation handoff

**Local-only handoff: the owner explicitly instructed that these planning documents are not to be committed.** Keep them on disk for continuation; do not stage, commit, push, or include them in an implementation PR.

**Status, 2026-12-11: implementation is in progress, not ready for human testing.** The separate worker, plugin orchestration, and Studio setup/review/apply journey have substantial uncommitted implementations. A real 21-frame synthetic LiMo job completed through Studio and Emby on an RTX 4070, but its review had no safely applicable intervals; no generated track was applied. Remote worker connectivity and a hands-on deployment are also unfinished. See the [current execution matrix and evidence](IMPLEMENTATION.md#current-execution-state). The owner has approved the proven design; finish the product rather than reopening feasibility or adding research workstreams. Historical reference measurements and rights remain in [DEPENDENCIES-AND-RIGHTS.md](DEPENDENCIES-AND-RIGHTS.md#3-hardware-and-download-evidence). Do not equate public source or weights with redistribution permission.

## Start here

1. Read the complete Studio and companion plugin `AGENTS.md` files.
2. Read this document, [TECHNICAL-SPEC.md](TECHNICAL-SPEC.md), [DEPENDENCIES-AND-RIGHTS.md](DEPENDENCIES-AND-RIGHTS.md), and [IMPLEMENTATION.md](IMPLEMENTATION.md).
3. Recheck the current source, upstream revisions/licenses, prerequisites, and incomplete work before coding. The baseline below is historical, not a requirement to reset anyone's checkout.
4. Implement the end-to-end feature described in the [implementation plan](IMPLEMENTATION.md#implementation-workstreams). Build the worker, plugin, Studio journey, and packaging; do not reopen feasibility or add research work.
5. Update the implementation matrix and record source identities, commands, results, and unresolved questions as work lands. Report unverified behavior accurately and continue implementation.

This initiative is separate from the unfinished editor initiative. It does not complete deferred Watch in Emby requirements or authorize a general marketplace/settings redesign. The owner explicitly requested this optional authoring add-on investigation and a durable handoff; the marketplace's paid-creator requirement constrains the design even though unrelated marketplace development remains separate.

## Owner decisions and product requirements

- **Abandon DiffusionLight-Turbo (and the earlier recommendation to ship it). Do not implement, package, benchmark against, or silently fall back to Turbo as part of this initiative.** Reopening that choice requires a new owner decision.
- Implement **LiMo as the approved, proven direction**. Do not reopen feasibility or create a research workstream.
- This must be a **separately installed, opt-in add-on**, not a dependency of normal Studio editing, existing screen-zone pre-fill, light preview, or Emby playback.
- Infer surrounding illumination from movie footage, including plausible off-screen light. A light behind the movie camera must not be assigned to a rear channel merely because a color appears at the bottom of the image.
- **Existing scene detection is the scheduling authority. No fixed-time inference anchors, per-second model loop, or every-N-seconds fallback.** Reuse the durable detected/edited/manual boundaries. Refine within a scene only for observed lighting/camera changes or explicit unresolved-quality evidence; do not build a second scene detector or average a shot's frames into one blurred input image.
- Product efficiency must come from less model work and a lighting-sized output: scene-driven inference, validated reductions in materials/exposures/steps, and coarse directional reconstruction. Lab-specific process startup, prompt/encoding caches, PNG handling, or model-loading changes are **not an implementation workstream or credited speedup**. Durable recovery and ordinary model storage remain operational requirements, not the efficiency argument.
- Support ordinary portable positional tracks, including **5.0 = left, center, right, surround-left, surround-right**. LiMo does not output these channels natively; an authoring projection stage must generate them.
- The marketplace lets creators **sell** `.lightfx` tracks. Commercial generation and publication rights must be considered across the complete model chain. A consumer-responsibility checkbox is not permission to ship or commercially use a restricted model.
- Users are not developers: no JSON, Python/Conda setup, Blender sphere placement, hand wiring to bulbs, or pasted Emby administrator API keys in the normal supported journey.

## Intended architecture

```text
Studio (existing static Svelte SPA)
  -> authenticated Emby plugin generation API
     -> ready edit proxy + existing durable scene-cut document
     -> plugin scene planner: cheap per-scene change/event analysis
     -> durable, cancellable work per scene / evidence-driven lighting state
        -> optional GPU worker, local or on another computer
           -> geometry/FOV -> selected LiMo profile -> compact directional radiance
        -> plugin projection to layout channels + scene/event-aware temporal bake
        -> validated keyframes + immutable result/provenance record
  -> review and explicitly apply one undoable editor transaction
  -> normal save/export of .lightfx

Playback: .lightfx -> existing plugin sampler/safety/RoomRouter -> bulbs
          NO worker, GPU, ML download, or network inference dependency
```

The worker is an inference service, **not a Studio server**. Keep the static SPA and existing auth architecture. RoomRouter remains the only bulb-routing implementation; the new environment-map-to-track-channel projection is authoring logic, not a replacement routing table.

## Efficient product plan

1. **Plan by scene, not clock.** The plugin reads `SceneCutStore`, including manual/moved markers, and analyzes low-resolution frames for lighting changes and camera movement. These cheap measurements do not supply surround colors. A stable scene has one representative model window regardless of duration; dynamic scenes get evidence-driven work, not periodic probes.
2. **Implement efficient LiMo inference.** Use scene-driven work and a compact directional output. Support configurable inference profiles and record actual work and escalations; do not delay integration for a profile-comparison study.
3. **Reconstruct useful directional detail.** The sphere is LiMo's learned probe representation, not a screen zone or one inference per channel. Return a coarse linear-radiance representation and preserve coverage information for plugin projection.
4. **Use the returned sequence.** Do not spend eight runs generating 21 frames solely to keep the middle frame. Recover lighting from useful returned frames, consolidate stable output, and retain event timing; do not instead run expensive full-resolution HDR optimization separately for every frame by default.
5. **Bake ordinary tracks in the plugin.** Hold stable lighting, refine genuine changes, preserve measured flashes/fades without inventing directions or double-counting, reset at hard cuts, simplify within a measured error budget, and apply existing validation/safety. Studio reviews/applies one undoable result; RoomRouter and playback are unchanged.
6. **Report actual scene work.** Record inference submissions, denoiser evaluations, escalations, and unresolved coverage. Do not estimate movie cost from an assumed average number of seconds between model calls.

The planner, worker, and bake rules are in [TECHNICAL-SPEC.md](TECHNICAL-SPEC.md). Implement LiMo; Turbo remains abandoned.

## What was verified before this handoff started

At the owner's request, all three relevant checkouts were checked for tracked/untracked local edits, fetched from GitHub `main`, and found clean on `main`, with `HEAD == origin/main == FETCH_HEAD` and `git rev-list --left-right --count HEAD...FETCH_HEAD` reporting `0 0`:

| Repository                                                            | GitHub main baseline                       |
| --------------------------------------------------------------------- | ------------------------------------------ |
| [Studio](https://github.com/openlightfx/openlightfx-studio)           | `caf9dfe883b773d5fe01255b5d9ac252c232b6bc` |
| [Emby plugin](https://github.com/openlightfx/openlightfx-emby)        | `529a6bddfcef606137a7a43668818fb24488932d` |
| [Marketplace](https://github.com/openlightfx/openlightfx-marketplace) | `1d42ea70df910677fb8b2ed6eb76e1c4968e42fc` |

This assertion applies to those three active checkouts at the preflight, not historical deployment copies/worktrees or later changes. This documentation is new, intentionally uncommitted local work on `design/limo-scene-lighting-handoff`; it is not merged into those baselines and must not be committed. Future implementation PRs follow the normal workflow; design PRs must be merged by the owner.

Inspected LiMo upstream revision: [`cf6a1fa84c808dfa810ca4acffabcec4c1de187d`](https://github.com/Eyeline-Labs/LiMo/tree/cf6a1fa84c808dfa810ca4acffabcec4c1de187d). Pin code, models, and dependency revisions independently; a code SHA does not pin Google Drive or Hugging Face weights.

## Existing integration points

Paths prefixed `plugin:` and `marketplace:` are relative to their companion repository roots. Original local locations were `/home/jon/git/openlightfx-emby` and `/home/jon/git/openlightfx/openlightfx-marketplace`; do not hard-code those machine-specific paths.

| Path                                                                             | Read for                                                                                                                                           |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/components/dialogs/AutoGenerateDialog.svelte`                           | Current screen-zone pre-fill and fade/lightning/siren options.                                                                                     |
| `src/lib/components/EditorScreen.svelte`                                         | Generation polling, `ai-gen-` replacement, manual-keyframe spacing, edit transactions, safety. Do not hold its current transaction open for hours. |
| `src/lib/api/types.ts`, `src/lib/api/client.ts`                                  | Current generation contracts and `startKeyframeGeneration` / `fetchKeyframeGeneration`.                                                            |
| `src/lib/studio/session.svelte.ts`                                               | Current document/history/save/sidecar lifecycle.                                                                                                   |
| `src/lib/domain/scene-cuts.ts`, `src/lib/studio/scene-cut-cache.ts`              | Existing scene boundary contracts and client cache.                                                                                                |
| `plugin:src/OpenLightFX.Emby/Api/StudioService.cs`                               | Admin-only generation start/poll, proxy readiness, save/project endpoints. Existing start requires zones; do not invent dummy zones for LiMo.      |
| `plugin:src/OpenLightFX.Emby/Studio/AiTrackGenerationJob.cs`                     | Current in-process, non-cancelable jobs; static dictionaries; RGB zone sampling and effect pre-fill. Not durable enough for the new backend.       |
| `plugin:src/OpenLightFX.Emby/Studio/EffectPrefill.cs`, `ZoneColor.cs`            | Existing fade/lightning/siren observations and scene-sampling helpers; reuse appropriate behavior, not zone colors as spatial estimates.           |
| `plugin:src/OpenLightFX.Emby/Studio/SceneCutStore.cs`, `SceneCutDetectionJob.cs` | Source-identified durable cuts, marker edits, detection generations.                                                                               |
| `plugin:src/OpenLightFX.Emby/Studio/StudioEditMedia.cs`, `StudioProxyJob.cs`     | Proxy frame timing, color/media handling, process launch.                                                                                          |
| `plugin:src/OpenLightFX.Emby/OpenLightFX.Emby.csproj`                            | .NET 8, embedded Studio zip, single-DLL distribution.                                                                                              |
| `marketplace:backend/app/api/routes/tracks.py`                                   | Both initial upload and version upload; inspected handlers lack model provenance/clearance gates.                                                  |
| `marketplace:backend/app/models/track.py`, `track_version.py`                    | Listing and immutable-version metadata; no inspected generator manifest fields.                                                                    |
| `marketplace:frontend/src/lib/components/tracks/TrackUploadForm.svelte`          | Current uploader; declarations alone cannot enforce server-side policy.                                                                            |

The current baseline pre-fill waits for a complete edit proxy and ready, current scene cuts, then reads 24-fps detection-sized frames and reduces colors to a 64x36 grid. LiMo must use proper image-resolution inputs and its own geometry processing, not those color-grid samples.

## Implementation details

Continue automatic probe placement, the worker and its installation/pairing journey, scene-scoped jobs, usable review/apply, and lossless provenance as described in the technical specification. The current implementation is partial; see the execution matrix rather than treating this historical handoff as its status. Preserve uncertainty and report actual runtime errors rather than silently fabricating results. The historical dependency notes are reference material, not a research backlog or a reason to postpone implementation.
