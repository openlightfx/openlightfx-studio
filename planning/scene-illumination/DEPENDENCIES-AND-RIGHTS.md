# LiMo dependencies, distribution, and creator rights

**Local-only planning document: do not commit.**

**Historical engineering and licensing reference, not a legal opinion.** The owner confirms the design is proven and ready to implement. These notes do not create an active research workstream or implementation gate; a public download or repository visibility does not itself establish a license grant.

## 1. Pinned upstream evidence

LiMo revision: [`cf6a1fa84c808dfa810ca4acffabcec4c1de187d`](https://github.com/Eyeline-Labs/LiMo/tree/cf6a1fa84c808dfa810ca4acffabcec4c1de187d).

Read these upstream files before adapting inference:

| File                                                                    | Observed relevance                                                                                                      |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `README.md`                                                             | Image/video weights on Google Drive, A100 40 GB demo claim, manual Blender/probe workflow, 21-frame training context.   |
| `LICENSE`                                                               | Apache-2.0 repository license. No explicit checkpoint-specific grant was found next to the inspected Drive downloads.   |
| `requirements.txt`, `environment.yml`, `.gitmodules`                    | Python 3.10, PyTorch 2.7.1 + CUDA 11.8, geometry dependencies, broad research environment.                              |
| `gradio_video.py`                                                       | Metric VDA Large, MoGe-2 FOV, Wan + fine-tuned checkpoint, eight-pass default, HDR optimization, public-sharing launch. |
| `gradio_image.py`, `image/test_config.py`                               | FLUX.1-schnell image path; not a cheap fallback or necessary default install.                                           |
| `video/WAN_test.py`, `video/Wan2.2_test.sh`                             | Conditioned model loading, research paths, 21 frames at 512x512, CLI exposure profile.                                  |
| `HDRMerge/batch_optimization_pol_manual_temp.py`, `HDRMerge/torch_PoL/` | Temporal HDR optimization and vendored PoL implementation.                                                              |
| `Video-Depth-Anything/README.md`                                        | Different licenses for Small versus Base/Large weights.                                                                 |

Useful primary sources:

- [LiMo project](https://eyeline-labs.github.io/LiMo/) and [paper](https://arxiv.org/abs/2512.13597).
- [LiMo video checkpoint folder](https://drive.google.com/drive/folders/1-yioeRIOz2ENW5xspSuvETQepBm2TV6G) and [image checkpoint folder](https://drive.google.com/drive/folders/1RS_nycSdVHqrO2n5cjRigKusuaviJQxu).
- [Wan2.2 TI2V-5B model card/files](https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B) and [Wan license](https://github.com/Wan-Video/Wan2.2/blob/main/LICENSE.txt).
- [Metric VDA Large](https://huggingface.co/depth-anything/Metric-Video-Depth-Anything-Large), [Metric VDA Small](https://huggingface.co/depth-anything/Metric-Video-Depth-Anything-Small), and [upstream VDA README](https://github.com/DepthAnything/Video-Depth-Anything).
- [MoGe-2 weights](https://huggingface.co/Ruicheng/moge-2-vitl), [pinned MoGe source](https://github.com/microsoft/MoGe/tree/9642cf99a13fd829a4f7934fd8dab17e7091da9d).

The private lab and its artifacts currently live at `~/illumination-cpu-lab/` on `zeus`. They are local evidence, not a released or durable dependency; do not assume they survive, commit the movie excerpts, or upload them for training. The model revisions and checkpoint hash below allow independent identification. The CPU experiment lacked a complete locked environment/separate benchmark logs; later GPU stage logs were inspected as recorded below. Neither is an integrated product benchmark.

## 2. License inventory and unresolved permissions

| Component                                                                             | Verified published terms                                                               | Required action                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LiMo repository code                                                                  | Apache-2.0                                                                             | Preserve notices/license, mark modified files, audit vendored subtrees separately. Generally compatible with proprietary integration.                                                                                  |
| LiMo video/image fine-tuned checkpoints                                               | Public Drive files, without an explicit checkpoint-specific grant found alongside them | Ask authors to confirm applicable license, commercial inference, redistribution/mirroring, modifications/conversions, and any output restrictions. Do not equate uncertainty with a known prohibition or a free grant. |
| Wan2.2 TI2V-5B backbone                                                               | Model metadata and upstream license identify Apache-2.0                                | Pin exact required artifacts and retain applicable notices.                                                                                                                                                            |
| VDA Large used by LiMo demo                                                           | Model weights CC-BY-NC-4.0; code license is distinct                                   | Do not treat default bundle as cleared for commercial creator inference. Obtain appropriate permission or replace the estimator.                                                                                       |
| Metric VDA Small                                                                      | Model card identifies Apache-2.0                                                       | Record the actual depth model and preserve applicable notices.                                                                                                                                                         |
| MoGe-2                                                                                | Weight card MIT; source MIT with Apache-2.0 DINOv2 components                          | Preserve both sets of applicable notices and record revisions.                                                                                                                                                         |
| FLUX.1-schnell image backbone                                                         | Model metadata identifies Apache-2.0; checked HF repository was gated                  | Optional image backend only. Do not substitute FLUX.1-dev or automatically accept account/access terms.                                                                                                                |
| DiffSynth, PyTorch, EXR/geometry libraries, base image, CUDA runtime, optional FFmpeg | Not a completed transitive distribution audit                                          | Produce a minimal runtime SBOM, artifact/license manifest, vulnerability review, and notice/source fulfillment as applicable.                                                                                          |

Do not ship the entire Conda/research environment unchanged. Remove training, Gradio, Blender, metrics, and unrelated cloud/developer dependencies. The inspected scripts import `ezexr`, absent from the inspected requirements file; resolve or replace that dependency explicitly. Review provenance/terms of vendored PoL and model framework code instead of assuming the root license overrides every subtree.

[FFmpeg distribution obligations](https://ffmpeg.org/legal.html) vary with build flags and bundled components. Prefer plugin-prepared frames and omit worker preview encoding unless needed. Redistribute only permitted NVIDIA runtime components; do not bundle host drivers indiscriminately. Existing project housekeeping: Studio's README advertises MIT but no tracked root LICENSE was found; the plugin README describes proprietary terms. Resolve actual product distribution terms before a public package release.

Questions to send rights holders must cover our actual product: optional on-premises inference on creators' computers, generation of lighting data for sale, marketplace distribution, and any proposed model mirroring. A developer-only commercial grant may not cover customers. If permission is required, record who holds it and what deployments/users it covers; do not publish confidential agreement documents in the repository.

## 3. Hardware and download evidence

**Implementation update, 2026-12-11:** Local assets were copied from the owner-authorized lab into `/home/jon/.local/share/olfx-illumination-worker/`; no worker base-image download or container build was performed. A native worker completed a four-frame synthetic smoke and a 21-frame 512×288 synthetic job through the isolated Studio/Emby integration on an RTX 4070 12 GB. The latter used CPU-staged model weights, bounded VRAM management, PyTorch memory-efficient depth attention and a 392-pixel internal Video Depth Anything input. This produced a validated review artifact, but no applicable interval: temporal consistency and directional coverage did not satisfy the existing apply rules. These runs do not establish lighting quality, commercial rights, container compatibility or a supported deployment profile. The native GPU environment was copied from the local lab; the source lab was not modified. See the [execution matrix](IMPLEMENTATION.md#current-execution-state) for remaining implementation work.

Private CPU and later RTX 4070 experiments produced the bounded measurements below. This table distinguishes upstream/reference execution from proposed support and unmeasured efficient profiles:

| Item                                      | Evidence/status                                                                                                                                                  |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A100 40 GB                                | LiMo README says both demos can run on one such GPU. A demonstrated configuration, not a published minimum or our support certification.                         |
| 21 frames, 512x512                        | Published video training configuration. Full-length movies require our scheduling/stitching.                                                                     |
| Eight diffusion runs + HDR merge          | Reference demo: two materials times four exposures. Not a mandatory product profile; record actual work.                                                         |
| RTX 4070, 12 GB                           | Private 512x224/offloaded eight-pass runs and single-frame HDR executed; see logs below. Manual geometry, unvalidated projection and no supported-product claim. |
| Other consumer GPU/resolution profiles    | Complete scene-driven pipeline/quality/resource use remain unverified. Wan-only memory claims do not validate a LiMo product profile.                            |
| 48 GB workstation GPU                     | Reasonable validation target, not a measured supported configuration.                                                                                            |
| CPU/iGPU, AMD/Apple, ARM NAS              | A partial CPU pipeline ran on one AMD Ryzen workstation as described below. No CPU or other non-NVIDIA production support is established.                        |
| 64-128 GB system RAM; 100-200 GB free SSD | Engineering planning allowances, **not measured minimums**. Measure actual staging/cache/update needs.                                                           |

The inspected Wan files requested by LiMo total about **34.18 GB**: three transformer shards (~20.0 GB), the UMT5 encoder (~11.36 GB), and VAE (~2.82 GB). HF revision inspected: `921dbaf3f1674a56f47e83fb80a34bac8a8f203e`. Drive displayed the LiMo video checkpoint as **9.32 GB** and image checkpoint as **22.15 GB**; Drive display units should not be used as exact byte counts. Metric Large depth (~1.54 GB) and MoGe-2 (~1.31 GB) add further assets. The straightforward video path is roughly **45-50 GB of model downloads**, before runtime/workspace. Small depth is ~116 MB (HF revision `273d090f2ce17df50c2872d82c8322c45da5b4dd`).

The CPU experiment instantiated the LiMo-conditioned transformer directly and loaded all 825 checkpoint tensors with strict key/shape checks, without loading the base transformer shards. This proves coverage for that experimentally constructed architecture, not a validated or redistributable reduced model pack. Keep model assets outside the runtime image, reuse verified caches, support resumable downloads, and do not install both backbones by default.

### Private CPU experiment — 2026-12-10

On `zeus` (Ryzen 9 9900X, 12 cores/24 threads, 60 GiB RAM, Python 3.10, PyTorch 2.7.1 CPU), CUDA was disabled and the stages ran in separate memory-limited systemd scopes. The local lab contains scripts, weights and private output under `~/illumination-cpu-lab/`; paths are evidence locations, not product dependencies.

- **Input:** 21 consecutive frames from around 00:20:00 of the owner's `John_Wick.mkv`, 23.976 fps, resized/padded to 512x224. This is a private real-movie example, not a redistributable ground-truth fixture. Source color management, cut placement and timestamps beyond the excerpt were not validated.
- **Geometry:** the demo's Metric VDA Large checkpoint produced finite depth for all 21 frames in 43.5 s, peak process RSS 11.23 GiB, with 12 CPU threads. The test used the upstream demo's depth invocation, a manually assumed 90-degree horizontal FOV, and a static hand-selected centered sphere; MoGe was downloaded but **not run**, and probe placement was not validated.
- **LiMo inference:** the strict-loaded fine-tuned DiT, Wan UMT5 encoder and VAE generated both sphere types at EV 0, -3, -6 and -9, each with 50 steps and seed 42. The adapted pipeline explicitly used CFG 1, untiled CPU execution and the upstream geometry preparation. All eight 21-frame results took 956.7 s including model loading/preprocessing; peak process RSS was 23.94 GiB under a 40 GiB no-swap scope. Loading benefited from warm caches. The owner preferred the -3 EV sphere preview visually; this is not numerical quality validation or a reason to discard other HDR exposures.
- **HDR:** a separate CPU adaptation of the upstream frame-by-frame PoL optimization combined the eight outputs for **frame 10 only**, 1,000 iterations, 64 samples, no temporal consistency. It finished in 64.3 s and produced a finite 256x512 EXR plus an LDR preview. This is not a full-sequence HDR result, a temporal test, or evidence that scene radiance/direction is correct. The optimizer uses the upstream stochastic sampling and loss; the test did not establish convergence against ground truth.
- **Artifacts and commands:** `test_real_depth.py`, `prepare_real_maps.py`, `run_real_inference.py`, and `run_real_hdr.py` are in the lab root. The private excerpt, conditioned frames, EV previews, and HDR output are in `john-wick-test/`. The experiments use local modifications and manual inputs, are not a packaged adapter, and need their exact scripts and model files to reproduce; benchmark logs were not separately retained. Stage times are not an end-to-end whole-movie ETA, and per-process RSS is not a combined system peak.
- **Models:** LiMo checkpoint `step-250000.safetensors` SHA-256 `8a5a84dca3c931a4d5eff55b77eb93025b2cc0812fa4016024066d1b5caf49dd`; Wan revision `921dbaf3f1674a56f47e83fb80a34bac8a8f203e`; VDA Large revision `607fcdbd454b95c3bd39abbd3054142869a527d3`; VDA Small revision `273d090f2ce17df50c2872d82c8322c45da5b4dd`; MoGe-2 revision `39c4d5e957afe587e04eec59dc2bcc3be5ecd968`. Downloaded model files were checked against Hugging Face LFS SHA-256 values; the LiMo hash is locally computed, not an independently published checksum. Large was used for this private test and remains noncommercial under the terms above.

The CPU run is historical reference evidence. Implement the integrated worker and use the project's automated tests; do not turn these experiments into a separate workstream.

### Private GPU reference execution — 2026-12-10

The inspected `john-wick-50min-cuda/3000/run.log` and `3001/run.log`, with the lab scripts, show the following on an NVIDIA GeForce RTX 4070 (12 GB; driver reported 610.43.02). These are private movie windows around 00:50:00, not the CPU excerpt at 00:20:00 or a controlled same-input CPU/GPU speed comparison.

| Stage            | Window 3000 | Window 3001 | Scope                                                                                                                                                                                      |
| ---------------- | ----------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Metric VDA Large | 4.9 s       | 5.0 s       | 21 frames at 512x224; peak GPU allocated 8.6 GiB.                                                                                                                                          |
| LiMo             | 218.5 s     | 221.0 s     | Both materials x four EVs x 50 steps, CFG 1, seed 42, CPU-offloaded weights. Includes that script's loading/preparation; peak GPU allocated 4.36/4.49 GiB and process RSS 30.09/30.39 GiB. |
| Detailed HDR     | 8.2 s       | 8.3 s       | Frame 10 only, 1,000 iterations; about 1.04 GiB GPU allocated, no temporal fit.                                                                                                            |

`prepare_real_maps.py` still assumes manual 90-degree FOV and a static centered finite probe. `run_real_inference_cuda.py` generates 21 frames for each of the eight passes; `run_real_hdr_cuda.py` reconstructs only frame 10. `create_john_wick_track.py` repeats this for each next second, applies uncalibrated broad-lobe projection, and attempts a 60-sample 5.0 export. This is a private proof driver, **not the future plugin scheduler**, and the inspected stage results do not establish a completed track, correct direction, temporal consistency or safe playback. Reported allocation is not total/reserved device usage, and staged peaks are not a combined system peak.

These historical observations locate the dominant reference cost in eight repeated diffusion runs. They do not establish a product speedup. A later reduced-profile synthetic scene-driven integration run completed as described above, but it was not a controlled performance benchmark and did not yield an applicable track.

### Implementation note

Existing scene-cut boundaries, not fixed-time anchors, determine inference work. Preserve unresolved scenes and actual work counts. The historical timings above are not a whole-movie ETA or a supported-hardware claim; implementing the feature does not require another research or benchmarking workstream.

## 4. Marketplace implications that must affect implementation

The owner states that creators sell tracks. Treat the supported creator workflow as commercial; do not design around an assumption of personal use.

### Model use is not the same as output licensing

- CC-BY-NC defines NonCommercial as not primarily intended for or directed toward commercial advantage or monetary compensation. Generating specifically for paid listings is not a use for which we should rely on that public permission.
- Optional packaging, a free add-on, direct user download, attribution, later manual edits, or a responsibility checkbox do not independently cure unauthorized commercial inference.
- A `.lightfx` file containing colors/timing is **not automatically a copy/adaptation of model weights or automatically CC-BY-NC**. Separate questions: permission to operate the models, rights in output, and rights in source film content. Do not label every historical LiMo output illegal or require playback users to acquire model licenses merely to consume channel data.
- Originally personal generation followed by an unplanned sale is fact-specific; it does not necessarily retroactively change the original purpose. Do not build commercial clearance on reconstructing users' intent.
- A genuinely independent bring-your-own-engine interface may avoid our weight redistribution, but is not blanket permission for our activities or users' commercial use. Our supported bundled workflow needs end-to-end clearance.

### Source film and authorship are separate considerations

`.lightfx` does not normally embed footage/audio; preserve that separation. A lawful movie copy does not automatically grant commercial adaptation/promotion rights. Neither does synchronization alone conclusively establish infringement. Counsel should evaluate source access/copying, movie-specific companion products, and listing posters/clips/trademarks/endorsement independently of ML licensing. This issue also affects manually authored tracks.

In the US, purely AI-generated material may lack copyright; creative human selection, arrangement, and modification can be protected. Factual/functional lighting estimates may have little protectable expression. Selling an unprotected file is not automatically prohibited, but do not promise exclusivity or ask sellers to claim copyright over every automatic keyframe. Record human contributions without pretending a number of edits proves authorship.

### Provenance and rights information

Record and present relevant model and input provenance. The default LiMo demo uses NC Large depth; its public terms do not grant commercial use. Other configurations have their own terms, and unknown provenance does not prove either manual authorship or infringement. These historical notes do not add a research workstream or suspend implementation.

Record per immutable track version: generator/projection versions, model hashes and upstream licenses, input/color/geometry profile, creation time, source movie/edition identity, ancestry of generated ranges, creator contribution declaration, and clearance evidence references. Do not upload source movie frames, local file paths, secrets, or confidential license agreements as public provenance. Changes/import/export must not silently erase known restricted/unknown ancestry. Reusing an earlier restricted estimate in an otherwise cleared run must not become "cleared" through relabeling.

Distinguish **reported provenance** from independently established rights. A local manifest can be altered; a model card, signature, self-attestation, or classifier is not a legal clearance oracle. Preserve evidence and keep unknown imports identifiable rather than automatically treating them as handmade. Design a lossless export/reimport envelope and any migration together with the implementations; a Studio sidecar alone is insufficient if users upload only `.lightfx`.

Both `POST tracks` and `POST tracks/{id}/versions` should preserve consistent per-version provenance and any applicable publication decisions; a frontend checkbox is not evidence of an upstream license grant. Do not implement payment infrastructure as an incidental part of this authoring feature.

Creator terms should require necessary commercial rights, truthful provenance, an appropriate marketplace distribution grant, disclosure, and dispute remedies. They allocate risk but do not bind upstream rights holders or authorize our conduct. A platform commission does not automatically create liability for every creator violation; conversely, knowingly promoting a restricted commercial generation path is not cured by disclaimers. Counsel should review notice/counter-notice, repeat-infringer, payout/refund, and jurisdiction-specific platform obligations. US DMCA safe harbor is conditional and not blanket protection for our own actions or every model-license claim.

Sources: [CC-BY-NC legal text](https://creativecommons.org/licenses/by-nc/4.0/legalcode.txt), [CC FAQ](https://creativecommons.org/faq/), [CC and generative AI](https://creativecommons.org/2023/08/18/understanding-cc-licenses-and-generative-ai/), [US Copyright Office AI copyrightability report](https://copyright.gov/ai/Copyright-and-Artificial-Intelligence-Part-2-Copyrightability-Report.pdf), [Section 512 guidance](https://copyright.gov/512/). These support the distinctions above, not a legal ruling on OpenLightFX.

## 5. Ongoing implementation work

Implement the proven design without plan-level gates or a separate research workstream. Preserve applicable artifact notices and provenance, and run the project's required automated checks, including integrated Emby and GPU coverage where applicable. License terms remain facts about the relevant artifacts; neither the removal of planning gates nor passing tests creates a license grant.
