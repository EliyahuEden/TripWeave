import * as THREE from "three";
import { destinationPresets, type GlobeDestination } from "../destination-presets";
import { aircraftGeometry } from "./aircraft";
import { createEarth, sunDirection, type Quality } from "./earth";
import { approachPath, Flight, Traffic } from "./flights";
import { facing, standing, toVector, turn, type Place } from "./geo";
import { landmarkGeometry } from "./landmarks";

type Slug = GlobeDestination["slug"];
export type ScreenPoint = { x: number; y: number; visible: boolean };
export type GlobeController = NonNullable<Awaited<ReturnType<typeof mountGlobe>>>;

const { clamp, damp, lerp, smootherstep } = THREE.MathUtils;
/** The view the page opens on, and the one the poster image was rendered from: Europe and Africa, the Americas on the edge. */
const openingView: Place = { lat: 27, lon: 14 };
const chengdu = destinationPresets.find(item => item.slug === "chengdu")!;
const restDistance = 5.2;
/** A city is shown this many degrees above the middle of the disc, so its landmark is seen from the side and not from the top. */
const lean = 25;

/** London and Paris are closer together than their models are wide, so each stands a little apart from the other. */
const standsAt: Partial<Record<Slug, Place>> = { london: { lat: 52.9, lon: -2.1 }, paris: { lat: 47.2, lon: 3.1 } };

/** A critically damped spring: starts and stops smoothly, and can be given a new target at any moment. */
class Spring {
  velocity = 0;
  constructor(public value: number, public target = value) {}
  step(delta: number, time: number) {
    const omega = 2 / time, x = omega * delta, decay = 1 / (1 + x + .48 * x * x + .235 * x * x * x);
    const change = this.value - this.target, push = (this.velocity + omega * change) * delta;
    this.velocity = (this.velocity - omega * push) * decay;
    this.value = this.target + (change + push) * decay;
  }
  snap() { this.value = this.target; this.velocity = 0; }
  get moving() { return Math.abs(this.value - this.target) > .05 || Math.abs(this.velocity) > .05; }
}

const breathe = () => new Promise<void>(resolve => setTimeout(resolve));

/**
 * The 3D Earth. It knows nothing about the page: `frame` says where the globe sits, callbacks report what the visitor does,
 * and the page's own ticker calls `render`, so WebGL and GSAP share one loop. `still` is for reduced motion: it can be
 * turned by hand, but nothing moves by itself and a frame is drawn only when something changed. Null means no WebGL here.
 */
export async function mountGlobe(host: HTMLElement, frame: HTMLElement, options: {
  signal: AbortSignal;
  still: boolean;
  onHover: (slug: Slug | null) => void;
  onSelect: (slug: Slug) => void;
  onLost: () => void;
}) {
  const { signal, still } = options;
  const canvas = document.createElement("canvas");
  canvas.className = "globe-canvas";
  canvas.setAttribute("aria-hidden", "true");
  // Asked for here and not by three.js, which would log an error for something the page is ready for.
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, stencil: false, powerPreference: "high-performance" });
  if (!gl) return null;
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  const software = /swiftshader|llvmpipe|software|basic render/i.test(String(debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : ""));
  const compact = window.matchMedia("(max-width: 900px)").matches;
  // Half the 2k map faces the viewer, about 1000 pixels across the disc: enough until the globe is drawn wider than that.
  const sharp = frame.getBoundingClientRect().width * window.devicePixelRatio > 1100;
  const quality: Quality = software ? { texture: "/globe/earth-2k.webp", clouds: null, segments: 64, stars: 160 }
    : compact ? { texture: "/globe/earth-2k.webp", clouds: "/globe/clouds-1k.webp", segments: 72, stars: 220 }
      : { texture: sharp ? "/globe/earth-4k.webp" : "/globe/earth-2k.webp", clouds: "/globe/clouds-2k.webp", segments: 128, stars: 520 };
  const shadows = !software && !compact;
  renderer.setClearColor(0, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene(), globe = new THREE.Group();
  const camera = new THREE.PerspectiveCamera(30, 1, .02, 90);
  scene.add(globe);

  let disposed = false, earth: Awaited<ReturnType<typeof createEarth>> | undefined;
  const cleanups: (() => void)[] = [];
  function dispose() {
    if (disposed) return;
    disposed = true;
    cleanups.forEach(clean => clean());
    scene.traverse(object => {
      if (!(object instanceof THREE.Mesh || object instanceof THREE.Points)) return;
      object.geometry.dispose();
      (object.material as THREE.Material).dispose();
    });
    earth?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  }
  /** A visitor can leave while the scene is still loading; give everything back and stop. */
  function stopIfLeft() { if (signal.aborted) { dispose(); signal.throwIfAborted(); } }

  try { earth = await createEarth(quality, Math.min(8, renderer.capabilities.getMaxAnisotropy()), signal); }
  catch (error) { dispose(); throw error; }
  stopIfLeft();
  const { clouds, stars, drift } = earth;
  globe.add(earth.ground);
  if (clouds) globe.add(clouds);
  scene.add(earth.halo, stars);

  const sun = new THREE.DirectionalLight("#fff3df", 3.5);
  sun.position.copy(sunDirection).multiplyScalar(5);
  if (shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(2048);
    Object.assign(sun.shadow.camera, { left: -1.25, right: 1.25, top: 1.25, bottom: -1.25, near: 3, far: 6.5 });
    sun.shadow.normalBias = .0022;
    sun.shadow.bias = -.0004;
    cleanups.push(() => sun.shadow.dispose());
  }
  // A soft light from the side of the viewer, or the faces of the buildings that we look at would be in shade.
  const fill = new THREE.DirectionalLight("#d5e9ff", .95);
  fill.position.set(.5, -.1, 1);
  scene.add(sun, fill, new THREE.HemisphereLight("#c4e1ff", "#24387a", 1.2));

  // ---------------------------------------------------------------- landmarks
  const landmarks: { slug: Slug; normal: THREE.Vector3; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>; height: number; span: number; scale: number; glow: number }[] = [];
  for (const [index, city] of destinationPresets.entries()) {
    const geometry = landmarkGeometry(city.slug), normal = toVector(standsAt[city.slug] ?? city);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .72, emissive: "#ffd9a0", emissiveIntensity: 0 }));
    // Sunk a little, so a flat base still meets the curved ground.
    mesh.position.copy(normal).multiplyScalar(.998);
    standing(normal, mesh.quaternion);
    mesh.castShadow = mesh.receiveShadow = shadows;
    globe.add(mesh);
    const { min, max } = geometry.boundingBox!;
    landmarks.push({ slug: city.slug, normal, mesh, height: max.y, span: max.x - min.x, scale: 1, glow: 0 });
    // Hand the main thread back between models, so the page stays responsive while they are built.
    if (index % 2) { await breathe(); stopIfLeft(); }
  }
  const find = (slug: Slug) => landmarks.find(item => item.slug === slug)!;

  const ring = new THREE.Mesh(new THREE.PlaneGeometry(.2, .2).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: { seconds: { value: 0 }, strength: { value: 0 } },
    vertexShader: "varying vec2 at; void main() { at = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: `uniform float seconds, strength; varying vec2 at;
      void main() {
        float r = length(at), wave = fract(seconds * .42);
        float light = exp(-pow((r - .46) * 26., 2.)) + exp(-pow((r - .46 - wave * .5) * 20., 2.)) * (1. - wave) * .7 + (1. - smoothstep(0., .46, r)) * .22;
        gl_FragColor = vec4(.42, .9, 1., light * strength);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  globe.add(ring);

  const jet = aircraftGeometry();
  const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .38, metalness: .12, emissive: "#9fc4e8", emissiveIntensity: .16 });
  const traffic = new Traffic(jet, paint, software ? 1 : compact ? 2 : 3);
  const approach = new Flight(jet, paint, .1, [.0011, .0038]);
  globe.add(traffic.group, approach.group);
  traffic.group.visible = !still;

  // ---------------------------------------------------------------- state
  const lat = new Spring(openingView.lat), lon = new Spring(openingView.lon), zoom = new Spring(1);
  let width = 1, height = 1, center = { x: 0, y: 0 }, discRadius = 1;
  let selected: Slug | null = null, hovered: Slug | null = null;
  let interactive = true, idle = true, spin = 0, quietUntil = 0, seconds = 0, scroll = 0, dirty = true;
  let pointer: { id: number; x: number; y: number; moved: boolean; time: number } | undefined, fling = 0;
  let flying: { slug: Slug; plane: number; camera: number } | null = null;
  const flightStart = new THREE.Vector3();

  // ---------------------------------------------------------------- size: the page's layout decides where the globe sits
  let budget = software ? 420_000 : compact ? 1_100_000 : 2_900_000;
  function resize() {
    const box = host.getBoundingClientRect(), target = frame.getBoundingClientRect();
    if (disposed || !box.width || !box.height) return;
    width = box.width; height = box.height;
    center = { x: target.left + target.width / 2 - box.left, y: target.top + target.height / 2 - box.top };
    discRadius = target.width / 2;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, compact ? 2 : 1.75, Math.sqrt(budget / (width * height))));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    dirty = true;
  }

  const eye = new THREE.Vector3(), focusPoint = new THREE.Vector3(), upward = new THREE.Vector3();
  const spot = new THREE.Vector3(), back = new THREE.Vector3(), near = new THREE.Vector3();
  function poseCamera() {
    const distance = restDistance / zoom.value;
    // The field of view is whatever makes the resting Earth exactly as wide as the frame element.
    let half = Math.atan(height / 2 * Math.tan(Math.asin(1 / restDistance)) / discRadius), { x, y } = center;
    eye.set(0, 0, distance); focusPoint.set(0, 0, 0); upward.set(0, 1, 0);
    if (flying?.camera) {
      // Come down behind the aircraft until the landmark stands against the horizon.
      const progress = flying.camera, city = find(flying.slug);
      const reach = Math.max(city.height, city.span * .62 / Math.min(1, camera.aspect)) * city.scale;
      spot.copy(city.normal).applyQuaternion(globe.quaternion);
      back.copy(flightStart).applyQuaternion(globe.quaternion).sub(spot);
      back.addScaledVector(spot, -back.dot(spot)).normalize();
      // Far enough back for the whole building, whether it is a tower or a bridge.
      near.copy(spot).multiplyScalar(1 + reach * .62).addScaledVector(back, .12 + reach * 2);
      const far = lerp(distance, near.length(), 1 - (1 - progress) ** 1.7);
      eye.normalize().lerp(near.normalize(), smootherstep(progress, 0, 1)).normalize().multiplyScalar(far);
      focusPoint.copy(spot).multiplyScalar((1 + city.height * city.scale * .46) * smootherstep(progress, 0, .85));
      upward.lerp(spot, smootherstep(progress, .1, 1)).normalize();
      const centred = smootherstep(progress, 0, .8);
      x = lerp(x, width / 2, centred); y = lerp(y, height / 2, centred);
      half = lerp(half, .36, smootherstep(progress, .2, 1));
    }
    camera.fov = THREE.MathUtils.radToDeg(half * 2);
    camera.position.copy(eye);
    camera.up.copy(upward);
    camera.lookAt(focusPoint);
    // Shift the picture instead of turning the camera: off-centre, a turned camera would draw the planet as an egg.
    camera.setViewOffset(width, height, width / 2 - x, height / 2 - y, width, height);
    camera.updateMatrixWorld();
  }

  const peak = new THREE.Vector3(), foot = new THREE.Vector3(), sight = new THREE.Vector3();
  function project(slug: Slug, at: "peak" | "foot" = "peak"): ScreenPoint {
    const item = find(slug);
    foot.copy(item.normal).applyQuaternion(globe.quaternion);
    peak.copy(foot).multiplyScalar(at === "peak" ? 1 + item.height * item.scale : 1).project(camera);
    return { x: (peak.x + 1) / 2 * width, y: (1 - peak.y) / 2 * height, visible: foot.dot(sight.copy(camera.position).sub(foot)) > .06 };
  }
  function pick(event: PointerEvent): Slug | null {
    const box = host.getBoundingClientRect(), x = event.clientX - box.left, y = event.clientY - box.top;
    let best: Slug | null = null, reach = event.pointerType === "touch" ? 30 : 20;
    for (const { slug } of landmarks) {
      const top = project(slug), bottom = project(slug, "foot");
      if (!top.visible) continue;
      const dx = top.x - bottom.x, dy = top.y - bottom.y;
      const t = clamp(((x - bottom.x) * dx + (y - bottom.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      const distance = Math.hypot(x - bottom.x - dx * t, y - bottom.y - dy * t);
      if (distance < reach) { reach = distance; best = slug; }
    }
    return best;
  }
  function overGlobe(event: PointerEvent) {
    const box = host.getBoundingClientRect();
    return Math.hypot(event.clientX - box.left - center.x, event.clientY - box.top - center.y) < discRadius * 1.2 * zoom.value;
  }
  function hover(slug: Slug | null) {
    if (slug === hovered) return;
    hovered = slug; dirty = true;
    options.onHover(slug);
  }

  // ---------------------------------------------------------------- pointer: the hand always wins over automatic motion
  function press(event: PointerEvent) {
    if (!interactive || event.button !== 0 || !event.isPrimary || !overGlobe(event)) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, time: event.timeStamp };
    fling = 0;
    for (const spring of [lat, lon]) { spring.target = spring.value; spring.velocity = 0; }
  }
  function move(event: PointerEvent) {
    if (!interactive) return;
    if (!pointer) {
      if (event.pointerType !== "mouse") return;
      const slug = pick(event);
      hover(slug);
      canvas.style.cursor = slug ? "pointer" : overGlobe(event) ? "grab" : "";
      return;
    }
    if (pointer.id !== event.pointerId) return;
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
    if (!pointer.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      pointer.moved = true;
      canvas.setPointerCapture(event.pointerId);
      canvas.style.cursor = "grabbing";
      hover(null);
    }
    // Moving by one disc radius turns the Earth by one radian, so the ground keeps up with the hand.
    const degrees = THREE.MathUtils.RAD2DEG / (discRadius * zoom.value), step = -dx * degrees;
    lon.target += step;
    lat.target = clamp(lat.target + dy * degrees, -78, 78);
    fling = lerp(fling, step / Math.max(8, event.timeStamp - pointer.time) * 1000, .5);
    Object.assign(pointer, { x: event.clientX, y: event.clientY, time: event.timeStamp });
    dirty = true;
  }
  function release(event: PointerEvent) {
    if (!pointer || pointer.id !== event.pointerId) return;
    const { moved, time } = pointer;
    pointer = undefined;
    canvas.style.cursor = "";
    quietUntil = seconds + 3.5;
    if (moved) { if (still || event.timeStamp - time > 90) fling = 0; return; }
    const slug = event.type === "pointerup" ? pick(event) : null;
    if (slug) options.onSelect(slug);
  }
  canvas.addEventListener("pointerdown", press);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("pointerleave", () => { if (!pointer) hover(null); });
  canvas.addEventListener("webglcontextlost", event => { event.preventDefault(); if (!disposed) options.onLost(); });

  const observer = new ResizeObserver(resize);
  observer.observe(host); observer.observe(frame);
  cleanups.push(() => observer.disconnect());

  // ---------------------------------------------------------------- one frame
  let late = 0, counted = 0;
  function adapt(delta: number) {
    // Too many late frames: draw fewer pixels first, then give up the shadows.
    if (delta > .12) return;
    counted++; if (delta > 1 / 40) late++;
    if (counted < 50) return;
    if (late > 22 && budget > 200_000) {
      budget *= .6;
      if (budget < 1_000_000) sun.castShadow = false;
      resize();
    }
    counted = late = 0;
  }

  function update(delta: number) {
    const roaming = !still && idle && !selected && !flying;
    seconds += delta;
    spin = damp(spin, roaming && !pointer && seconds > quietUntil ? 1 : 0, 1.6, delta);
    if (!pointer && !still) {
      lon.target += (fling - spin * 2.1) * delta;
      fling *= Math.exp(-delta * 2.6);
    }
    const time = pointer ? .05 : selected || flying ? .62 : .22;
    lat.step(delta, time); lon.step(delta, time); zoom.step(delta, .6);
    if (still) { lat.snap(); lon.snap(); zoom.snap(); }
    const away = selected || flying || still ? 0 : smootherstep(scroll, 0, 1);
    facing({ lat: lerp(lat.value, chengdu.lat - 14, away), lon: lon.value + turn(lon.value, chengdu.lon) * away }, globe.quaternion);
    if (!still) drift(seconds);
    stars.rotation.y = -lon.value * .0016;

    const ease = (from: number, to: number, speed: number) => still ? to : damp(from, to, speed, delta);
    for (const item of landmarks) {
      const active = item.slug === selected, lit = active || item.slug === hovered;
      const crowded = selected && !active && find(selected).normal.angleTo(item.normal) < .3;
      item.scale = ease(item.scale, active ? 2 : crowded ? .5 : lit ? 1.16 : 1, 5);
      item.glow = ease(item.glow, Number(lit), 7);
      item.mesh.scale.setScalar(item.scale);
      item.mesh.material.emissiveIntensity = item.glow * .05;
    }
    const marked = hovered ?? selected, { strength, seconds: clock } = ring.material.uniforms;
    if (marked) {
      const item = find(marked);
      ring.position.copy(item.normal).multiplyScalar(1.004);
      standing(item.normal, ring.quaternion);
      ring.scale.setScalar(item.scale);
    }
    strength.value = ease(strength.value, marked ? .85 : 0, 6);
    ring.visible = strength.value > .01;
    clock.value = still ? 0 : seconds;

    if (!still) traffic.update(delta, idle && !selected && !flying);
    if (flying) approach.place(flying.plane, 1);
    poseCamera();
  }

  host.prepend(canvas);
  resize();
  update(0);
  await renderer.compileAsync(scene, camera);
  stopIfLeft();

  return {
    /** Draws one frame. */
    render(delta: number) {
      if (disposed || (still && !dirty && !pointer)) return;
      dirty = false;
      if (!still) adapt(delta);
      update(Math.min(delta, .05));
      renderer.render(scene, camera);
    },
    /** Where a landmark is on the canvas, in CSS pixels, for the page's own labels. */
    project,
    /** The visible landmarks turned most toward the viewer, nearest first, for quiet name labels. */
    facing(count: number): Slug[] {
      sight.copy(camera.position).normalize();
      return landmarks.map(({ slug }) => ({ slug, toward: foot.copy(find(slug).normal).applyQuaternion(globe.quaternion).dot(sight) }))
        .filter(item => item.toward > .35).sort((a, b) => b.toward - a.toward).slice(0, count).map(item => item.slug);
    },
    get settled() { return !lat.moving && !lon.moving; },
    focusDestination(slug: Slug | null) {
      selected = slug; dirty = true; fling = 0;
      if (slug) {
        const city = destinationPresets.find(item => item.slug === slug)!;
        lon.target = lon.value + turn(lon.value, city.lon);
        // A tall landmark sits a little lower, so its name stays clear of the page header.
        lat.target = clamp(city.lat - lean + clamp((find(slug).height - .13) * 70, 0, 3), -86, 60);
        zoom.target = 1.12;
      } else { lat.target = openingView.lat; zoom.target = 1; quietUntil = seconds + 1.2; }
    },
    /** Lights up a landmark from outside the canvas, such as from the row of city names. */
    preview(slug: Slug | null) { if (!flying) { hovered = slug; dirty = true; } },
    setInteractionEnabled(enabled: boolean) { interactive = enabled; if (!enabled) { hover(null); pointer = undefined; canvas.style.cursor = ""; } },
    pauseIdleMotion() { idle = false; },
    resumeIdleMotion() { idle = true; },
    /** 0 while the hero is in view, 1 when the Chengdu scene takes over: the Earth turns there as the page scrolls. */
    setScroll(progress: number) { scroll = progress; dirty = true; },
    startFlightTransition(slug: Slug) {
      flightStart.set(-.62, -.42, .66).normalize().applyQuaternion(globe.quaternion.clone().invert());
      const { normal, height: rise } = find(slug);
      // Past the building on its right, at half its height, rather than into it.
      const aside = new THREE.Vector3().crossVectors(flightStart, normal).normalize().multiplyScalar(-.13);
      approach.route(approachPath(flightStart.clone(), normal.clone().add(aside).normalize(), rise), "#53dbf6", .4, .42);
      flying = { slug, plane: 0, camera: 0 };
    },
    /** Both from 0 to 1: how far the aircraft has flown, and how far the camera has come down after it. */
    setFlight(plane: number, descent: number) { if (flying) { flying.plane = plane; flying.camera = descent; } },
    resetCamera() { flying = null; approach.hide(); dirty = true; },
    resize,
    dispose,
  };
}
