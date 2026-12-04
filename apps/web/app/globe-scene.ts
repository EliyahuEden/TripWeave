import * as THREE from "three";
import { destinationPresets, type GlobeDestination, type WorldPoint } from "./destination-presets";
import { passengerJetGeometry } from "./globe-aircraft";
import { landmarkGeometry } from "./globe-landmarks";

const radius = 1.36;
const vertical = new THREE.Vector3(0, 1, 0);
const horizontal = new THREE.Vector3(1, 0, 0);
const radians = Math.PI / 180;
type ScreenPoint = { x: number; y: number; visible: boolean };
type ScreenMarker = ScreenPoint & { slug: string; width: number; height: number; depth: number };

function location(lat: number, lon: number) {
  return new THREE.Vector3(Math.cos(lat * radians) * Math.cos(lon * radians),
    Math.sin(lat * radians), -Math.cos(lat * radians) * Math.sin(lon * radians));
}

function facing(point: Pick<WorldPoint, "lat" | "lon">) {
  const orientation = new THREE.Matrix4().lookAt(location(point.lat, point.lon), new THREE.Vector3(), vertical);
  return new THREE.Quaternion().setFromRotationMatrix(orientation).invert();
}

function coloredSurface() {
  const material = new THREE.MeshStandardMaterial({ color: "#fbfdff", roughness: .86 });
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
      #include <map_fragment>
      vec3 original = diffuseColor.rgb;
      float lightness = dot(original, vec3(.2126, .7152, .0722));
      float ocean = smoothstep(.0018, .0048, original.b - max(original.r, original.g)) * (1. - smoothstep(.08, .17, original.b));
      vec3 terrain = mix(vec3(lightness), original, 1.38) * 1.52 + vec3(.004, .008, .004);
      float waterLight = pow(max(0., 1. - abs(vMapUv.y - .54) * 1.8), 1.4);
      vec3 water = mix(vec3(.007, .035, .14), vec3(.012, .105, .39), waterLight);
      diffuseColor.rgb = mix(clamp(terrain, 0., 1.), water, ocean);
    `);
  };
  return material;
}

function atmosphere() {
  return new THREE.Mesh(new THREE.SphereGeometry(radius * 1.024, 64, 44), new THREE.ShaderMaterial({
    vertexShader: `varying vec3 viewNormal; varying vec3 toEye;
      void main() { vec4 p = modelViewMatrix * vec4(position,1.); viewNormal = normalize(normalMatrix * normal);
      toEye = normalize(-p.xyz); gl_Position = projectionMatrix * p; }`,
    fragmentShader: `varying vec3 viewNormal; varying vec3 toEye;
      void main() {
        vec3 n = normalize(viewNormal);
        float rim = pow(max(0., 1. - abs(dot(n, normalize(toEye)))), 2.65);
        vec3 glow = mix(vec3(.2,.86,1.), vec3(.62,.39,1.), smoothstep(-.55,.8,n.x));
        gl_FragColor = vec4(glow, rim * .91);
      }`,
    side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  }));
}

function flight(jet: THREE.Mesh, distance: number, inclination: number, tilt: number, phase: number, speed: number, color: string) {
  const orbit = new THREE.Euler(inclination, 0, tilt, "ZYX");
  const sample = (progress: number, target: THREE.Vector3) => {
    const angle = progress * Math.PI * 2;
    return target.set(Math.cos(angle) * distance, Math.sin(angle) * distance, 0).applyEuler(orbit);
  };
  const curve = new THREE.CatmullRomCurve3(Array.from({ length: 80 }, (_, index) => sample(index / 80, new THREE.Vector3())), true);
  const progress = { value: phase };
  const group = new THREE.Group();
  const heading = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  group.add(jet);

  for (const [width, intensity] of [[.0045, .92], [.015, .22]]) {
    const material = new THREE.ShaderMaterial({
      uniforms: { progress, tint: { value: new THREE.Color(color) }, intensity: { value: intensity } },
      vertexShader: `varying float routePosition;
        void main() { routePosition = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `uniform float progress; uniform vec3 tint; uniform float intensity; varying float routePosition;
        void main() {
          float trail = 1. - smoothstep(0., .27, fract(progress - routePosition));
          gl_FragColor = vec4(mix(tint, vec3(.9, .99, 1.), trail * .82), (.30 + trail * .70) * intensity);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 96, width, 5, true), material));
  }

  return { group, fly(seconds: number) {
    const position = (phase + seconds * speed) % 1;
    const angle = position * Math.PI * 2;
    // The bright end of the trail meets the tail, behind the center of the aircraft.
    progress.value = (position + 1 - .014) % 1;
    sample(position, jet.position);
    heading.set(-Math.sin(angle), Math.cos(angle), 0).applyEuler(orbit);
    right.crossVectors(jet.position, heading).normalize();
    up.crossVectors(heading, right);
    jet.quaternion.setFromRotationMatrix(basis.makeBasis(right, up, heading));
    jet.rotateZ(.30 + .12 * Math.sin(angle * 2));
  } };
}

export function mountGlobe(host: HTMLElement, options: {
  drawMarkers: (points: ScreenMarker[]) => void;
  onReady: () => void;
  onError: () => void;
}) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
  const gl = renderer.getContext();
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  const software = debug && /swiftshader|llvmpipe|software/i.test(String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)));
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.domElement.className = "globe-canvas";
  renderer.domElement.setAttribute("aria-hidden", "true");
  host.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, .1, 30);
  const globe = new THREE.Group();
  const rotation = facing({ lat: 18, lon: -27 });
  const focusTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(-.52, .20, 0));
  globe.quaternion.copy(rotation);
  scene.add(globe);
  const sun = new THREE.DirectionalLight("#fff1dd", 2.45);
  sun.position.set(-4, 5, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(software ? 768 : 1024);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -1.85;
  sun.shadow.camera.right = sun.shadow.camera.top = 1.85;
  sun.shadow.camera.near = 5;
  sun.shadow.camera.far = 12;
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = .008;
  sun.shadow.bias = -.00013;
  scene.add(sun, new THREE.AmbientLight("#bddbfc", 1.15));
  const surface = coloredSurface();
  const earth = new THREE.Mesh(new THREE.SphereGeometry(radius, 96, 64), surface);
  earth.receiveShadow = true;
  earth.castShadow = true;
  globe.add(earth);
  globe.add(atmosphere());

  const landmarkMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .78 });
  const landmarks = destinationPresets.map(city => {
    const geometry = landmarkGeometry(city.slug);
    const model = new THREE.Mesh(geometry, landmarkMaterial);
    const normal = location(city.lat, city.lon);
    const east = new THREE.Vector3().crossVectors(vertical, normal).normalize();
    const south = new THREE.Vector3().crossVectors(east, normal);
    model.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, normal, south));
    const footprint = city.continent === "Europe" ? .93 : 1.10;
    model.scale.set(footprint, 1.22, footprint);
    // Sink the foundation into the surface so the base intersects the curved terrain.
    model.position.copy(normal).multiplyScalar(radius - .009);
    model.castShadow = true;
    model.receiveShadow = true;
    globe.add(model);

    const { min, max } = geometry.boundingBox!;
    const corners = [min.x, max.x].flatMap(x => [min.y, max.y].flatMap(y => [min.z, max.z].map(z => new THREE.Vector3(x, y, z))));
    return { slug: city.slug, model, corners, peak: new THREE.Vector3((min.x + max.x) / 2, max.y, (min.z + max.z) / 2) };
  });
  const jet = new THREE.Mesh(passengerJetGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .46, metalness: .12 }));
  const flights = [
    flight(jet, 1.82, 1.19, -.39, .142, .062, "#4be8ff"),
    flight(jet.clone(), 1.92, 1.27, .24, .318, .044, "#a586ff"),
    flight(jet.clone(), 1.83, .95, -.60, .263, .053, "#49a8ff"),
  ];
  for (const craft of flights) scene.add(craft.group);

  const point = new THREE.Vector3();
  const projected = new THREE.Vector3();
  const viewRay = new THREE.Vector3();
  const pointerRotation = new THREE.Quaternion();
  const shadowRotation = new THREE.Quaternion();
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const compact = window.matchMedia("(max-width: 700px)");
  const pixelBudget = software ? 300_000 : 680_000;
  const restingDistance = 5.7;
  let targetDistance = restingDistance;
  camera.position.z = targetDistance;
  let frame = 0, seconds = 0, lastFrame = 0, lastPaint = 0;
  let visible = false, disposed = false, loaded = false, broken = false, painted = false;
  let pointer: { id: number; x: number; y: number; dragging: boolean; control: HTMLButtonElement | null } | undefined;
  let suppressClick = false;
  let interactionUntil = performance.now() + 2800;

  function behindEarth(position: THREE.Vector3) {
    viewRay.copy(position).sub(camera.position);
    const nearest = -camera.position.dot(viewRay) / viewRay.lengthSq();
    return nearest > 0 && nearest < 1 && viewRay.multiplyScalar(nearest).add(camera.position).lengthSq() < radius * radius;
  }

  function draw(now: number) {
    frame = 0;
    if (disposed || broken || !loaded || !visible || document.hidden) return;
    if (!lastPaint || now - lastPaint >= (compact.matches ? 31 : 15) || motion.matches || pointer?.dragging) {
      lastPaint = now;
      const delta = lastFrame ? Math.min(.07, (now - lastFrame) / 1000) : 0;
      lastFrame = now;
      if (!motion.matches) seconds += delta;
      if (!motion.matches && !pointer && now > interactionUntil) {
        rotation.premultiply(pointerRotation.setFromAxisAngle(vertical, delta * .035));
        targetDistance = restingDistance;
      }
      const lift = motion.matches || pointer?.dragging ? 1 : 1 - Math.exp(-delta * 9);
      globe.quaternion.slerp(rotation, lift);
      camera.position.z = THREE.MathUtils.lerp(camera.position.z, targetDistance, lift);
      for (const craft of flights) craft.fly(seconds);
      if (!painted || shadowRotation.angleTo(globe.quaternion) > .006) {
        renderer.shadowMap.needsUpdate = true;
        shadowRotation.copy(globe.quaternion);
      }
      renderer.render(scene, camera);
      options.drawMarkers(landmarks.map(({ slug, model, corners, peak }) => {
        point.copy(peak).applyMatrix4(model.matrixWorld);
        const depth = point.z;
        if (behindEarth(point)) return { slug, visible: false, x: 0, y: 0, width: 0, height: 0, depth: 0 };
        let left = Infinity, right = -Infinity, top = -Infinity, bottom = Infinity;
        for (const corner of corners) {
          projected.copy(corner).applyMatrix4(model.matrixWorld).project(camera);
          left = Math.min(left, projected.x);
          right = Math.max(right, projected.x);
          top = Math.max(top, projected.y);
          bottom = Math.min(bottom, projected.y);
        }
        const x = (left + right) / 2, y = (top + bottom) / 2;
        return { slug, x: (1 + x) * 50, y: (1 - y) * 50, depth: Math.round(depth * 50),
          width: (right - left) * 50, height: (top - bottom) * 50, visible: Math.abs(x) < .98 && Math.abs(y) < .96 };
      }));
      if (!painted) { painted = true; options.onReady(); }
    }
    if (!motion.matches) schedule();
  }

  function schedule() {
    if (!frame && loaded && visible && !disposed && !broken && !document.hidden) frame = window.requestAnimationFrame(draw);
  }
  function resize() {
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.fov = camera.aspect < 1.03 ? 41 : 36;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, compact.matches ? 1.25 : 1.6, Math.sqrt(pixelBudget / (width * height))));
    renderer.setSize(width, height, false);
    schedule();
  }
  const size = new ResizeObserver(resize);
  size.observe(host);
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) { lastFrame = 0; schedule(); }
  }, { threshold: .03 });
  observer.observe(host);

  function begin(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || pointer || !(event.target instanceof Element)) return;
    const control = event.target.closest<HTMLButtonElement>(".globe-marker");
    if (event.target !== renderer.domElement && !control) return;
    suppressClick = false;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false, control };
    interactionUntil = performance.now() + 6000;
  }
  function rotate(event: PointerEvent) {
    if (!pointer || pointer.id !== event.pointerId) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    if (!pointer.dragging) {
      if (Math.hypot(dx, dy) < 5) return;
      pointer.dragging = true;
      suppressClick = true;
      host.dataset.dragging = "true";
      host.setPointerCapture(event.pointerId);
    }
    rotation.premultiply(pointerRotation.setFromAxisAngle(vertical, dx * .009));
    rotation.premultiply(pointerRotation.setFromAxisAngle(horizontal, dy * .009)).normalize();
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    schedule();
  }
  function end(event: PointerEvent) {
    if (event.pointerId !== pointer?.id) return;
    const { control, dragging } = pointer;
    pointer = undefined;
    delete host.dataset.dragging;
    interactionUntil = performance.now() + 5000;
    // Touch browsers can omit the synthesized click immediately after a drag.
    if (event.type === "pointerup" && event.pointerType === "touch" && control && !dragging &&
      document.elementFromPoint(event.clientX, event.clientY)?.closest(".globe-marker") === control) {
      suppressClick = true;
      control.click();
    }
  }
  function lostCapture(event: PointerEvent) {
    if (event.target === host) end(event);
  }
  function preventDragClick(event: MouseEvent) {
    if (!suppressClick || event.detail === 0) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }
  function fail(event?: Event) {
    event?.preventDefault();
    if (!disposed) { broken = true; options.onError(); }
  }
  host.addEventListener("pointerdown", begin);
  host.addEventListener("pointermove", rotate);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
  host.addEventListener("lostpointercapture", lostCapture);
  host.addEventListener("click", preventDragClick, true);
  renderer.domElement.addEventListener("webglcontextlost", fail);
  motion.addEventListener("change", schedule);
  document.addEventListener("visibilitychange", schedule);
  resize();

  const texture = new THREE.TextureLoader().load(compact.matches ? "/earth-texture.webp" : "/earth-detail.webp", () => {
    if (disposed) return;
    surface.map = texture;
    surface.needsUpdate = true;
    loaded = true;
    schedule();
  }, undefined, () => fail());
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());

  return {
    focus(city: GlobeDestination) {
      rotation.copy(facing(city)).premultiply(focusTilt);
      targetDistance = compact.matches ? 5.29 : 5.08;
      interactionUntil = performance.now() + 11000;
      schedule();
    },
    dispose() {
      disposed = true;
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      size.disconnect();
      host.removeEventListener("pointerdown", begin);
      host.removeEventListener("pointermove", rotate);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      host.removeEventListener("lostpointercapture", lostCapture);
      host.removeEventListener("click", preventDragClick, true);
      delete host.dataset.dragging;
      motion.removeEventListener("change", schedule);
      document.removeEventListener("visibilitychange", schedule);
      renderer.domElement.removeEventListener("webglcontextlost", fail);
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      scene.traverse(object => {
        if (object instanceof THREE.Mesh) {
          geometries.add(object.geometry);
          materials.add(object.material as THREE.Material);
        }
      });
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      sun.shadow.dispose();
      texture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
