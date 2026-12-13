/** CPU-only pinhole renderer for synthetic ILLUM-001 fixtures; not Studio runtime. */
export type Vec3 = readonly [number, number, number];
export type LinearRgb = readonly [number, number, number];
export interface DirectionalLight {
  /** Unit direction from a surface toward the source, in world coordinates. */
  direction: Vec3;
  intensity: LinearRgb;
}
export interface DiffusePlane {
  /** Plane center; normal points toward the camera. */
  center: Vec3;
  normal: Vec3;
  halfWidth: number;
  halfHeight: number;
  albedo: LinearRgb;
}
export interface AnalyticFrame {
  width: number;
  height: number;
  /** Camera world position, always the viewpoint used for ground truth. */
  cameraOrigin: Vec3;
  /** Yaw in radians; positive turns camera +Z toward world +X. */
  cameraYawRadians: number;
  verticalFovRadians: number;
  planes: readonly DiffusePlane[];
  lights: readonly DirectionalLight[];
  ambient: LinearRgb;
}
export interface RenderedFrame {
  width: number;
  height: number;
  /** Float32 linear RGB, row-major, three values per pixel. No tone mapping. */
  pixels: Float32Array;
  /** Camera-origin directions to each directional source, in frame camera coordinates. */
  cameraOriginLightDirections: readonly Vec3[];
  /** Per-pixel camera-space hit position; NaN triples indicate background. */
  cameraGeometry: Float32Array;
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v);
  if (!Number.isFinite(length) || length === 0)
    throw new RangeError('vector must be finite and non-zero');
  return [v[0] / length, v[1] / length, v[2] / length];
};
const worldToCamera = (v: Vec3, yaw: number): Vec3 => [
  Math.cos(yaw) * v[0] - Math.sin(yaw) * v[2],
  v[1],
  Math.sin(yaw) * v[0] + Math.cos(yaw) * v[2],
];

/** Render opaque diffuse rectangles with a pinhole camera and unshadowed directional illumination. */
export function renderAnalyticFrame(frame: AnalyticFrame): RenderedFrame {
  if (
    !Number.isInteger(frame.width) ||
    frame.width < 1 ||
    !Number.isInteger(frame.height) ||
    frame.height < 1
  )
    throw new RangeError('image dimensions must be positive integers');
  if (!(frame.verticalFovRadians > 0 && frame.verticalFovRadians < Math.PI))
    throw new RangeError('vertical field of view must be in (0, π)');
  const pixels = new Float32Array(frame.width * frame.height * 3);
  const cameraGeometry = new Float32Array(frame.width * frame.height * 3);
  cameraGeometry.fill(Number.NaN);
  const directions = frame.lights.map((light) =>
    normalize(worldToCamera(light.direction, frame.cameraYawRadians))
  );
  const tanHalfFov = Math.tan(frame.verticalFovRadians / 2);
  const aspect = frame.width / frame.height;
  const finiteVec = (v: Vec3): boolean => v.every(Number.isFinite);
  const nonnegativeRgb = (rgb: LinearRgb): boolean =>
    rgb.every((value) => Number.isFinite(value) && value >= 0);
  if (!finiteVec(frame.cameraOrigin) || !Number.isFinite(frame.cameraYawRadians))
    throw new RangeError('camera geometry must be finite');
  if (!nonnegativeRgb(frame.ambient))
    throw new RangeError('ambient must be finite and nonnegative');
  for (const light of frame.lights) {
    if (
      !finiteVec(light.direction) ||
      Math.hypot(...light.direction) === 0 ||
      !nonnegativeRgb(light.intensity)
    )
      throw new RangeError('light geometry and intensity must be valid');
  }
  for (const plane of frame.planes) {
    if (
      !finiteVec(plane.center) ||
      !finiteVec(plane.normal) ||
      Math.hypot(...plane.normal) === 0 ||
      !Number.isFinite(plane.halfWidth) ||
      plane.halfWidth <= 0 ||
      !Number.isFinite(plane.halfHeight) ||
      plane.halfHeight <= 0 ||
      !nonnegativeRgb(plane.albedo)
    )
      throw new RangeError('plane geometry and albedo must be valid');
  }
  for (let y = 0; y < frame.height; y++)
    for (let x = 0; x < frame.width; x++) {
      const rayCamera = normalize([
        ((2 * (x + 0.5)) / frame.width - 1) * aspect * tanHalfFov,
        (1 - (2 * (y + 0.5)) / frame.height) * tanHalfFov,
        1,
      ]);
      const rayWorld = normalize([
        Math.cos(frame.cameraYawRadians) * rayCamera[0] +
          Math.sin(frame.cameraYawRadians) * rayCamera[2],
        rayCamera[1],
        -Math.sin(frame.cameraYawRadians) * rayCamera[0] +
          Math.cos(frame.cameraYawRadians) * rayCamera[2],
      ]);
      let nearest = Infinity;
      let hitPlane: DiffusePlane | undefined;
      let hitWorld: Vec3 | undefined;
      for (const plane of frame.planes) {
        const denominator = dot(plane.normal, rayWorld);
        if (Math.abs(denominator) < 1e-10) continue;
        const distance =
          dot(plane.normal, [
            plane.center[0] - frame.cameraOrigin[0],
            plane.center[1] - frame.cameraOrigin[1],
            plane.center[2] - frame.cameraOrigin[2],
          ]) / denominator;
        if (distance <= 0 || distance >= nearest) continue;
        const point: Vec3 = [
          frame.cameraOrigin[0] + distance * rayWorld[0],
          frame.cameraOrigin[1] + distance * rayWorld[1],
          frame.cameraOrigin[2] + distance * rayWorld[2],
        ];
        const relative: Vec3 = [
          point[0] - plane.center[0],
          point[1] - plane.center[1],
          point[2] - plane.center[2],
        ];
        const normal = normalize(plane.normal);
        const reference: Vec3 = Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
        const tangent = normalize([
          reference[1] * normal[2] - reference[2] * normal[1],
          reference[2] * normal[0] - reference[0] * normal[2],
          reference[0] * normal[1] - reference[1] * normal[0],
        ]);
        const bitangent: Vec3 = [
          normal[1] * tangent[2] - normal[2] * tangent[1],
          normal[2] * tangent[0] - normal[0] * tangent[2],
          normal[0] * tangent[1] - normal[1] * tangent[0],
        ];
        if (
          Math.abs(dot(relative, tangent)) > plane.halfWidth ||
          Math.abs(dot(relative, bitangent)) > plane.halfHeight
        )
          continue;
        nearest = distance;
        hitPlane = plane;
        hitWorld = point;
      }
      if (!hitPlane || !hitWorld) continue;
      const p = (y * frame.width + x) * 3;
      const hitCamera = worldToCamera(
        [
          hitWorld[0] - frame.cameraOrigin[0],
          hitWorld[1] - frame.cameraOrigin[1],
          hitWorld[2] - frame.cameraOrigin[2],
        ],
        frame.cameraYawRadians
      );
      cameraGeometry.set(hitCamera, p);
      for (let c = 0; c < 3; c++) {
        let illumination = frame.ambient[c];
        for (let i = 0; i < frame.lights.length; i++) {
          const cosine = Math.max(0, dot(normalize(hitPlane.normal), directions[i]));
          illumination += frame.lights[i].intensity[c] * cosine;
        }
        pixels[p + c] = hitPlane.albedo[c] * illumination;
      }
    }
  return {
    width: frame.width,
    height: frame.height,
    pixels,
    cameraOriginLightDirections: directions,
    cameraGeometry,
  };
}
