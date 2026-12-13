# Execution plan and verification

**Local-only planning handoff: the owner explicitly said not to commit these planning documents.** The owner confirms the design is proven and ready to implement. Build the worker, plugin, Studio journey, and packaging; do not create research workstreams or feasibility gates. Follow current project instructions. Read [README.md](README.md); Turbo is abandoned.

## Current execution state

**Updated 2026-12-11.** The owner approved implementation of the proven design. Work exists in the dirty Studio and plugin checkouts and in the new, intentionally uncommitted worker repository `/home/jon/git/openlightfx-illumination-worker`. Nothing is staged or deployed. These states describe implementation and evidence, not acceptance. Do not reset or discard existing work.

| Requirement/task                                    | State               | Remaining work                                                                                                                                      |
| --------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| ILLUM-001 Scene-driven LiMo                         | Partial             | Finish usable, evidence-supported track generation; real synthetic inference completed but yielded no applicable range.                             |
| ILLUM-002 Scene-work contract and durable execution | Implemented in part | Complete recovery, evidence-driven refinement/budgets, provenance, and integrated verification.                                                     |
| ILLUM-003 Headless LiMo worker                      | Implemented in part | Real 21-frame synthetic inference ran on RTX 4070; validate quality, profiles, other hardware, and production packaging.                            |
| ILLUM-004 Planner, projection and bake              | Implemented in part | Fix the real-result applicability blocker without inventing evidence; finish transitions, refinement and ordinary usable tracks.                    |
| ILLUM-005 Plugin orchestration and provenance       | Implemented in part | Complete integrated recovery, provenance transport and safe real-worker operation; remote connectivity is not implemented.                          |
| ILLUM-006 Studio setup, review and atomic apply     | Implemented in part | Validate apply/save/undo with a genuine applicable result; the observed real result was correctly not applied.                                      |
| ILLUM-007 Optional packaging and installation       | Scaffold only       | Complete nondeveloper installation, updates and removal; the container image has not been built or run.                                             |
| ILLUM-008 Marketplace provenance and publication    | Not started         | Implement per-version provenance and applicable publication policy.                                                                                 |
| ILLUM-009 Integrated verification                   | In progress         | Complete real-result apply/save/playback and current-source checks, including both browsers; do not treat mock or isolated inference as acceptance. |

### Latest evidence and immediate work

- The worker supports authenticated jobs, pairing, cancellation, bounded durable receipts, model validation and GPU yield. The plugin and Studio implement selected-scene submission, progress, review and guarded application. Actual completeness and recovery still require verification.
- A dedicated local worker completed a four-frame synthetic smoke and, later, a 21-frame 512×288 synthetic scene through Studio → Emby → worker → plugin review on an RTX 4070 12 GB. The latter used CPU-staged weights, bounded VRAM management, PyTorch memory-efficient depth attention and 392-pixel internal depth input. It used the local copied model assets, not the owner's movies or bulbs. It is not a quality or supported-hardware claim.
- The 21-frame review contained 42 projected keyframes but **zero intervals applicable in Studio**: temporal output did not meet the existing stable-hold consistency criterion and projected directional coverage was incomplete (displayed as 99.9%). The plugin incorrectly reported the point-supported result as apply-eligible while Studio excluded its unresolved intervals. The result builder now subtracts all unresolved intervals before authorizing application, with a regression test. Complete evidence-driven applicability/refinement and track generation; do not label a result applicable by hiding gaps or inventing radiance. Review/apply/save and real playback remain unverified.
- Fixed a rounded FFmpeg seek dropping the first selected frame and fixed GPU coordination reading Emby's data directory instead of the plugin pairing directory. After the review-authorization fix, the plugin suite passed 510 tests with one existing Windows-only skip; worker CPU tests passed 153. A current Studio/plugin dry-run package build succeeded without deploying. Earlier Studio checks passed 271 unit/fixture tests, `npm run check` with three existing warnings, and 572 browser tests; these predate the latest changes and do not prove integrated inference.
- The isolated lab was stopped and worker GPU memory released. Restricted real-run artifacts: `.emby-stack/labs/illum-real-e2e2/artifacts/2026-12-11T19-19-50.589Z/`; they may contain disposable credentials. No actual user server deployment was made. The current plugin pairs only over loopback, so a remote test server still needs a secure supported worker path.
- Next: make a genuine selected-scene result safely applicable according to the design, verify the resulting track and editor transaction, and prepare the explicitly requested hands-on deployment. Preserve human-test limitations and do not spend time on a separate research or lab-optimization workstream. Commercial/redistribution rights remain unresolved.

Use these IDs consistently in future tests, e.g. `ILLUM-004 @unit ...` and `ILLUM-006 @browser ...`. Match the repository's requirement outcome harness; the first requirement ID in a title is the one reported. Keep `tests/expected-failures.json` empty for actual bugs. This matrix is not a request to launch subagents, create all PRs at once, or relax existing acceptance.

## Implementation workstreams

**This is a plugin/Studio integration plan, not a lab-script optimization project.** Do not add a workstream for process reuse, model/prompt/encoding caches, or PNG serialization savings. Ordinary model installation/storage, safe GPU unloading and durable job recovery remain requirements, but are not the proposed throughput improvement.

Work across these streams as needed to deliver the end-to-end feature; the numbering is organizational, not a sequence of gates:

1. **ILLUM-001:** Implement the proven scene-driven LiMo design and verify its behavior with automated tests.
2. **ILLUM-004:** Complete the plugin scene planner, projector and event-aware bake using the existing boundaries and fixtures.
3. **ILLUM-002 / 003:** Implement the scene-work contract and headless LiMo worker, including real inference, coverage and refinement.
4. **ILLUM-005:** Implement durable plugin orchestration, storage, recovery and provenance.
5. **ILLUM-006:** Deliver the selected-scene Studio journey, then extend it to selected scenes and the movie.
6. **ILLUM-007 / 008 / 009:** Implement installation, marketplace provenance and integrated verification alongside the other streams.

Implement the feature and run the project's required automated checks. Record actual scene work and report results accurately. The upstream eight-pass implementation is reference material, not a mandatory shipping contract. Turbo remains abandoned.

## ILLUM-001 — implement the proven design

Implement scene-driven LiMo generation, automatic probe placement, compact directional radiance, and ordinary positional track output. Use the existing synthetic fixtures and add automated coverage as needed. Preserve useful returned frames, explicit unresolved coverage, and per-scene budgets. Pin the runtime artifacts and keep private movie footage out of the repository. Do not build a research harness, profile-comparison study, or lab-script optimization workstream.

## ILLUM-002 / 003 — worker implementation boundaries

- Select a separate worker repository/package location; record its instructions/license and ownership. Keep large weights out of Git and out of Studio/plugin releases.
- Implement and test versioned capabilities, pairing, scene/state job manifests, profile/budget escalation, coarse-radiance artifact, cancel/resume, error and model-manifest contracts. Distinguish observed input timestamps from the scene range assigned the result. Include valid-direction coverage and unresolved reasons; do not require a detailed EXR or a particular map resolution. Evolve worker, plugin and Studio contracts together.
- Persist an idempotent ledger and per-scene/state/window artifacts with atomic writes and bounded retention. Restore plan, evidence, budget spent and completed profile passes after restart. Crash/retry must not duplicate inference/results, reset escalation budgets, or continue an invalidated scene plan.
- Replace manual Blender probe placement with automatic placement. Strip Gradio public sharing, training initialization, sample video export, and unrelated dependency imports.
- Implement headless geometry -> LiMo -> compact radiance sequence. Support evidence-driven profile escalation within the scene budget and test resulting channel and temporal output. Record the actual material/EV/step profile rather than describing reduced work as the full reference pipeline.
- Reject missing weights, unsafe/unrecognized checkpoints, incompatible profiles, invalid geometry, corrupt/oversize artifacts, NaN/negative radiance, and wrong timestamp/orientation metadata. Explicitly audit `strict=False` results.
- Test pairing expiry/revocation, authenticated requests, credential isolation, loopback versus remote configuration, worker death/OOM, disk full, and safe GPU unload. Mock engines are useful fault injectors but not proof that LiMo runs.

## ILLUM-004 — scene planner, projection and deterministic fixtures

Implement the pure scene planner and projection/bake in the plugin; do not duplicate them in Studio or confuse projection with RoomRouter. Scene-cut snapshots/cheap feature observations are the planner seam; the worker's immutable coarse canonical radiance and metadata are the projection seam. Most tests should need neither a GPU nor model weights.

### Planner and workload acceptance

| Fixture                                                               | Required behavior                                                                                                                                         |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ready document, no internal cuts                                      | One movie scene, not a missing-detector error or a periodic schedule.                                                                                     |
| Detected/manual/moved/deleted boundaries; duplicate/start/end markers | Exactly the normalized existing intervals; no empty work, missing scene or model window straddling a boundary.                                            |
| Identical stable appearance with different scene durations            | One representative model window per scene; longer duration alone adds no windows. Intentional-black results are explicit exceptions with their own tests. |
| Same content shifted on the movie timeline                            | Equivalent selection relative to scene/evidence; no absolute-second grid effect.                                                                          |
| Brief scene shorter than model input                                  | Valid in-scene padding/mask with source timestamps; never borrow from adjacent scenes.                                                                    |
| Foreground motion without a lighting/viewpoint change                 | No systematic new spatial inference for each moving object; measure false refinements.                                                                    |
| Sustained color/brightness change or camera pan                       | Evidence-driven new state/transition work; no stale camera-relative direction or assumption that all changes are brightness-only.                         |
| Flash/fade and contradictory/poorly covered estimate                  | Exact timing observations plus supported modulation or targeted inference; no fabricated direction, blind double counting or silent success.              |
| Continuously changing scene                                           | Bounded evidence-driven coverage/refinement; exhausted budget leaves explicit unresolved ranges.                                                          |
| Resume, boundary edit, source/profile change                          | Deterministic/idempotent replan; reuse only dependency-valid work, preserve spent budget, never silently resume an old time list.                         |

Assert selection reasons, observed/applicable ranges, model work counts, denoiser evaluations and unresolved coverage. Test threshold/hysteresis edge cases and variable-frame-rate time mapping. Detection cadence, model window length and safe chunk boundaries must not become a hidden inference timer.

### Projection and bake acceptance

Required fixture coverage:

- Warm rear-left source over a blue visible floor: rear-left contribution follows inferred direction, not image-bottom color.
- Front center, front left/right, rear left/right, pure overhead, and diffuse uniform fields. Include cardinal-axis/color swaps to expose mirrors and front/back reversal.
- Equirectangular seam, polar solid angles, resolution invariance, smooth crossing between channel kernels, multiple differently colored sources, and energy/brightness normalization.
- All fixed layouts; only declared channel IDs produced, no bulb IDs, no new height/LFE/ambient lane in 5.0.
- Linear-light integration, exposure scaling, gamut/intensity limits, intentional darkness, no frame-wise brightness pumping.
- Stable state extended over its declared scene range, real moving/flashing light, camera pan, evidence-driven overlap, short-scene padding, hard cut, dissolve and shot/reverse-shot. Hold stable values without periodic cues; no backward interpolation of the next scene, blanket one-second fades or invented world registration.
- Coarse versus detailed radiance, clipped/missing-direction coverage, sparse scene states with densely timed events, and partial/unresolved scene application. A lower work count cannot count as success if projected channel/event errors exceed frozen limits.
- Exact source timestamps, duplicate/stale result rejection, keyframe simplification error, manual collision policy, transitions, existing safety computation and serialization round-trip.

Assert values/error bounds, not merely file existence or screenshot plausibility. An appealing environment-map thumbnail is not the output success criterion: assess the resulting five-channel track and temporal behavior.

## ILLUM-005 — Emby integration

- Refactor generation strategy validation without changing the existing zone contract for old clients. Explicitly validate layout/channels for LiMo; never submit dummy zones.
- Read current `SceneCutStore` source/settings/marker snapshots and run the pure planner against current low-resolution observations. Honor manual edits; never launch a new detector or inherit the lab's per-second loop/legacy zone sample offset. Reject/replan stale boundaries, source time maps or profile dependencies on resume/apply; label-only edits must not cause needless inference.
- Add plugin-owned durable scene plans/jobs, queue, worker adapter, projection/bake, result/provenance storage, event cursor, cancellation/retry and post-restart discovery. Persist selection reasons, applicability ranges, refinements/escalations, budget spent and unresolved scenes. Do not extend static task dictionaries into a pretend durable queue or reset budgets on retry.
- Validate actual Emby camelCase/error/status serialization and admin-only control. Keep credentials server-side and out of URLs/logs/artifacts returned to ordinary users.
- Preserve existing proxy playback, bulb discovery/routing, pre-fill effects, save concurrency, and existing generation while worker features are absent/offline.
- Use new versioned analysis/provenance sidecars where appropriate with lossless read/write/migration tests. Define export/reimport transport before promising creator eligibility; `.studio.json` alone does not accompany a bare `.lightfx` upload.
- Keep the v1 proto mirrors byte-identical. If a format extension proves necessary, stop and write an explicit paired format proposal rather than silently adding fields in one implementation.

## ILLUM-006 / 007 — installation and editor journey

Implement the user journey and contract states with shared presentation/theme tokens; preserve the editor menu/timeline.

Acceptance scenarios:

1. No engine installed: author, save, export, existing zone pre-fill, preview, and playback still work; no automatic model download or unexplained dead controls.
2. Clean worker machine: prerequisite check, explicit install/download approval, meaningful size/storage/license display, verified downloads, pairing, and end-to-end synthetic readiness. Remote worker requires no movie-library mount or Emby administrator API key.
3. Incompatible GPU/driver/protocol, missing disk, interrupted download, unavailable weights, licensing-uncleared creator profile, offline worker: explain a specific reason and preserve all normal editor functions.
4. Select an existing detected/manual-bounded scene, then selected scenes/the movie using the same planner: Studio sends scope, not fixed timestamps/cadence. Progress exposes scene/state completion, change-driven refinement and unresolved work. Browser close/reopen and Emby/worker restart recover the plan/budgets; cancellation is acknowledged and shared-GPU yielding actually unloads memory.
5. Track changes during analysis: result cannot overwrite the newer document. Review/rebase/apply policy is explicit and one undoable transaction, not hours of live editor mutation.
6. Apply preserves manual cues and unrelated generated ranges, updates safety/provenance, handles collisions deterministically, and survives save/reload/crash-copy/export/reimport.
7. Updating runtime/profile checks compatibility and retains valid model caches; failed updates can roll back. Uninstall/disconnect preserves ordinary track playback and offers separate model/temp-data deletion.

The first supported package may target Linux NVIDIA containers, but a normal user must not be expected to manage Conda, Blender, pasted JSON, or privileged Emby operations. A technical preview requiring container deployment must be labeled as such, not counted as complete nondeveloper installation acceptance.

## ILLUM-008 — marketplace integration

- Treat the paid-creator workflow as commercial. Record applicable rights and provenance findings from DEPENDENCIES-AND-RIGHTS, without claiming that outputs automatically inherit the model license.
- Add per-version provenance, creator declarations, clearance evidence references, policy version, approval/review status, ancestry, and integrity relationships to the uploaded artifact.
- Preserve provenance consistently for initial upload, new versions, republishing, and changes of an existing listing's commercial status. User-supplied metadata does not establish model rights.
- Test manual uploads, approved model/profile, default NC profile without grant, applicable separately licensed profile, unknown provenance, edited/generated mixes, stripped metadata, imported bare files, and reusing earlier restricted estimates in a later run.
- Verify save/export/import cannot silently turn unknown/restricted generation into "manual" or erase ancestry. Do not describe a checksum/signature as proof of legal rights.
- Keep file validity, provenance and any publication decisions distinct. A valid protobuf is not commercial clearance. Test preservation of historical decisions, complaints, and evidence.
- Design seller/marketplace/buyer rights and complaint/refund handling with counsel. Do not make payment-system implementation or claims about all movie adaptation rights an incidental unchecked addition.

## ILLUM-009 — complete verification and evidence

Run the project-required automated checks, not just new unit cases. Read `.agents/skills/test-openlightfx-local/SKILL.md` before operating the isolated Emby lab, and the relevant plugin/worker instructions before their tests.

Studio checks from its root:

```bash
npm run check
npx prettier --check .
npm test
npm run test:browser
```

Plugin: `dotnet test -c Release`, plus any new worker/schema/fixture tests. Verify the two protobuf files are identical. Use the isolated local Emby lab with explicit local Studio/plugin/simulator checkouts, matching fixtures, and both Chromium and Firefox. Preserve actual commands, revisions, environment/prerequisites, logs, traces, and restricted artifact locations. The owner has explicitly requested a hands-on test deployment; it has not yet been performed.

Required integrated automated coverage:

- Baseline first-light/editor/save/preview/playback behavior with the add-on absent and disconnected; this does not complete deferred Watch acceptance.
- Known fixture -> actual worker -> plugin projection -> editor apply/save -> `.lightfx` playback -> fresh simulator commands and rendered states, including stop/restoration and existing safety behavior.
- Worker crash/restart/OOM/network loss/cancel and Emby restart during a long job; no Emby failure, lost authored work, duplicate cues, or stranded ownership.
- Same-host playback/transcoding preemption and remote worker path; actual memory release rather than process suspension.
- Artifact corruption, stale results, auth/protocol failures, source/cut/profile changes, export/import provenance and marketplace per-version policy enforcement.
- Actual scene-driven integration on static, changing, short and camera-moving fixture scenes. Assert no periodic inference, all current boundaries honored, no lost/double-counted events, bounded refinement and explicit unresolved coverage. Collect the plugin's real submissions/evaluation counts and simulator timing, not just UI progress.
- End-to-end GPU runs on every advertised configuration/profile, including cost of quality escalations/coarse temporal reconstruction and the entire scene planner/bake. CPU fixtures/fake workers are not substitute evidence for inference, VRAM, temporal quality or a measured efficiency gain.

Add meaningful screenshot coverage for setup/readiness/progress/failure/result states, inspect images, and verify keyboard/reduced-motion/narrow layouts in both browsers. Run the required automated checks, including applicable integrated Emby and GPU coverage; report missing or failing checks accurately. Manual hardware impressions provide additional evidence, not a substitute for required automated coverage.

## Scope and delivery rules

Implement one bounded slice at a time with its tests and dependency contract. Paired plugin/Studio changes need linked PRs and plugin-first landing under the repository workflow; worker/marketplace changes need corresponding compatible versions. Keep design PRs owner-merged. Do not merge/deploy or launch delegated agents merely because this document describes a backlog.

The local CPU/GPU experiments are partial reference evidence, not proof of the complete scene-driven implementation. Continue implementation and run the checks above, including the isolated Emby lab where applicable. **These planning documents are not to be committed.**
