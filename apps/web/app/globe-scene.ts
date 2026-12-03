import * as THREE from "three";
import { destinationPresets, type WorldPoint } from "./destination-presets";

type Destination = (typeof destinationPresets)[number];
const radius = 1.36;
const forward = new THREE.Vector3(0, 0, 1);
const vertical = new THREE.Vector3(0, 1, 0);
const radians = Math.PI / 180;

function location(lat: number, lon: number) {
  return new THREE.Vector3(Math.cos(lat * radians) * Math.cos(lon * radians),
    Math.sin(lat * radians), -Math.cos(lat * radians) * Math.sin(lon * radians));
}

function facing(point: Pick<WorldPoint, "lat" | "lon">) {
  const orientation = new THREE.Matrix4().lookAt(location(point.lat, point.lon), new THREE.Vector3(), vertical);
  return new THREE.Quaternion().setFromRotationMatrix(orientation).invert();
}

function landmark(city: Destination, material: THREE.Material) {
  const model = new THREE.Group();
  const box = (x: number, y: number, z: number, w: number, h: number, d: number) => {
    const piece = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    piece.position.set(x, y, z);
    model.add(piece);
    return piece;
  };
  const cone = (top: number, bottom: number, height: number, center: number, faces = 4) => {
    const piece = new THREE.Mesh(new THREE.CylinderGeometry(top, bottom, height, faces), material);
    piece.position.y = center;
    model.add(piece);
  };
  switch (city.slug) {
    case "paris":
    case "tokyo":
      cone(.014, .046, .074, .037);
      cone(.002, .018, .075, .11);
      box(0, .067, 0, .052, .009, .052);
      break;
    case "london":
      box(0, .056, 0, .027, .111, .027);
      box(0, .098, 0, .038, .027, .038);
      cone(0, .026, .042, .128);
      break;
    case "bucharest":
      cone(.048, .048, .042, .026, 12);
      cone(.008, .05, .034, .062, 12);
      box(0, .012, .035, .105, .024, .047);
      for (const x of [-.039, -.014, .014, .039]) box(x, .032, .052, .009, .041, .009);
      break;
    case "lisbon":
      box(0, .047, 0, .058, .094, .057);
      box(0, .016, .029, .107, .032, .1);
      for (const x of [-.024, .024]) for (const z of [-.023,.023]) box(x, .096, z, .012, .029, .012);
      break;
    case "new-york":
      box(0, .025, 0, .046, .05, .046);
      cone(.021, .036, .074, .084, 7);
      cone(.011, .014, .026, .126, 7);
      box(.025, .127, 0, .008, .068, .008).rotation.z = -.32;
      break;
    case "rome": {
      cone(.061, .064, .032, .019, 12);
      for (let i = 0; i < 10; i++) {
        const angle = i / 10 * Math.PI * 2;
        box(Math.sin(angle) * .052, .043, Math.cos(angle) * .043, .011, .035, .011);
      }
      const ring = new THREE.Mesh(new THREE.TorusGeometry(.051, .006, 6, 20), material);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = .061;
      ring.scale.y = .84;
      model.add(ring);
      break;
    }
    case "dubai":
      cone(.015, .035, .074, .037, 6);
      cone(.009, .022, .054, .088, 6);
      cone(0, .01, .06, .139, 6);
      break;
    case "singapore":
      for (const x of [-.042, 0, .042]) box(x, .047, 0, .025, .094, .033).rotation.z = x * 2;
      box(0, .101, 0, .154, .015, .042);
      break;
    case "san-francisco":
      for (const x of [-.039, .039]) {
        for (const z of [-.023,.023]) box(x, .047, z, .011, .094, .01);
        box(x,.076,0,.011,.007,.05);
      }
      box(0, .022, 0, .15, .009, .05);
      break;
    case "rio":
      box(0, .018, 0, .048, .035, .044);
      cone(.012, .027, .068, .068, 6);
      box(0,.077,0,.107,.015,.024);
      cone(.011,.013,.024,.108,8);
      break;
    case "cusco":
      for (let i = 0; i < 4; i++) box(0, .009 + i*.014, -i*.006, .13-i*.022, .016, .08);
      box(.015, .054, -.022, .047, .034, .032);
      break;
    case "cairo":
      cone(0, .067, .092, .046);
      const pyramid = new THREE.Mesh(new THREE.ConeGeometry(.042, .063, 4), material);
      pyramid.position.set(.064, .0315, .021);
      model.add(pyramid);
      break;
    case "cape-town":
      cone(.058, .093, .07, .035, 6);
      box(.024, .077, 0, .015, .015, .015);
      break;
    case "auckland":
      cone(.007, .018, .122, .061, 10);
      cone(.031, .029, .018, .095, 12);
      cone(0, .004, .044, .133, 6);
      break;
    case "chengdu": {
      const fur = new THREE.MeshBasicMaterial({color: "#252d3a"});
      for (const [x, y, z, size, dark] of [[0,.04,0,.042,0],[0,.088,0,.036,0],[-.024,.115,0,.012,1],[.024,.115,0,.012,1],
        [-.014,.09,.029,.009,1],[.014,.09,.029,.009,1],[-.031,.03,.018,.016,1],[.031,.03,.018,.016,1]]) {
        const part = new THREE.Mesh(new THREE.SphereGeometry(size, 8, 6), dark ? fur : material);
        part.position.set(x,y,z);
        model.add(part);
      }
      break;
    }
    case "port-lockroy": {
      box(0,.027,0,.08,.054,.065);
      const roof = box(0,.062,0,.06,.06,.073);
      roof.rotation.z = Math.PI / 4;
      box(.011,.018,.034,.018,.032,.005);
      break;
    }
    case "mcmurdo":
      cone(.01,.086,.085,.043,5);
      box(0,.097,0,.008,.045,.008);
      box(0,.107,0,.029,.007,.008);
      break;
    case "sydney":
      box(0, .01, 0, .084, .02, .044);
      for (let i = 0; i < 3; i++) {
        const sail = new THREE.Mesh(new THREE.SphereGeometry(.035 - i * .006, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), material);
        sail.scale.set(1, 1.7, .62);
        sail.position.set(i * .021 - .02, .019, 0);
        sail.rotation.z = -.35;
        model.add(sail);
      }
      break;
  }
  return model;
}

function flight(from: Destination, to: Destination, phase: number, speed: number) {
  const start = location(from.lat, from.lon);
  const end = location(to.lat, to.lon);
  const angle = start.angleTo(end);
  const axis = new THREE.Vector3().crossVectors(start, end).normalize();
  const sample = (progress: number, target: THREE.Vector3) => target.copy(start)
    .applyAxisAngle(axis, angle * progress).multiplyScalar(radius + .024 + Math.sin(Math.PI * progress) * angle * .065);
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(
    Array.from({ length: 49 }, (_, i) => sample(i / 48, new THREE.Vector3()))),
  new THREE.LineBasicMaterial({ color: "#7ddfff", transparent: true, opacity: .7 }));
  const aircraft = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(.0065, .057, 3, 6), new THREE.MeshBasicMaterial({ color: "#f9ffff" }));
  body.rotation.x = Math.PI / 2;
  aircraft.add(body);
  const wings = new THREE.Shape();
  wings.moveTo(0, .013);
  wings.lineTo(.043, -.016);
  wings.lineTo(.04, -.023);
  wings.lineTo(0, -.014);
  wings.lineTo(-.04, -.023);
  wings.lineTo(-.043, -.016);
  wings.closePath();
  const stabilizers = new THREE.Mesh(new THREE.ShapeGeometry(wings), body.material);
  stabilizers.rotation.x = Math.PI / 2;
  stabilizers.rotation.z = Math.PI;
  aircraft.add(stabilizers);
  const heading = new THREE.Vector3();
  const up = new THREE.Vector3();
  const across = new THREE.Vector3();
  const frame = new THREE.Matrix4();
  return { line, aircraft, animate(seconds: number) {
    const step = (phase + seconds * speed) % 1;
    sample(step, aircraft.position);
    up.copy(aircraft.position).normalize();
    sample(Math.min(1, step + .001), heading).sub(aircraft.position).normalize();
    across.crossVectors(up, heading).normalize();
    up.crossVectors(heading, across).normalize();
    aircraft.quaternion.setFromRotationMatrix(frame.makeBasis(across, up, heading));
  } };
}

export function mountGlobe(host: HTMLElement, options: {
  drawMarkers: (points: { slug: string; x: number; y: number; visible: boolean }[]) => void;
  onReady: () => void;
  onError: () => void;
}) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: host.clientWidth >= 700, powerPreference: "low-power" });
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.className = "globe-canvas";
  renderer.domElement.setAttribute("aria-hidden", "true");
  host.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, .1, 30);
  const globe = new THREE.Group();
  const rotation = facing({ lat: 37, lon: -10 });
  globe.quaternion.copy(rotation);
  scene.add(globe);
  const sun = new THREE.DirectionalLight("#e7f6ff", 2.2);
  sun.position.set(-3, 4, 5);
  scene.add(sun, new THREE.AmbientLight("#adceff", 1.05));
  const surface = new THREE.MeshStandardMaterial({ color: "#bdd5fb", roughness: .91 });
  globe.add(new THREE.Mesh(new THREE.SphereGeometry(radius, 96, 64), surface));
  const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.03, 64, 44), new THREE.ShaderMaterial({
    vertexShader: `varying vec3 viewNormal; varying vec3 toEye;
      void main() { vec4 p = modelViewMatrix * vec4(position,1.); viewNormal = normalize(normalMatrix * normal);
      toEye = normalize(-p.xyz); gl_Position = projectionMatrix * p; }`,
    fragmentShader: `varying vec3 viewNormal; varying vec3 toEye;
      void main() { float rim = pow(max(0., 1. - abs(dot(normalize(viewNormal),normalize(toEye)))), 3.);
      gl_FragColor = vec4(.18,.57,1.,rim*.55); }`,
    side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  }));
  globe.add(atmosphere);
  const landmarkMaterial = new THREE.MeshStandardMaterial({ color: "#fff0cf", roughness: .45, emissive: "#776245", emissiveIntensity: .28 });
  const markerPositions = destinationPresets.map(city => {
    const unit = location(city.lat, city.lon);
    const model = landmark(city, landmarkMaterial);
    model.scale.setScalar(1.36);
    model.position.copy(unit).multiplyScalar(radius);
    model.quaternion.setFromUnitVectors(vertical, unit);
    globe.add(model);
    return { slug: city.slug, position: unit.multiplyScalar(radius * 1.006) };
  });
  const flights = [[3, 4, .47, .066], [2, 6, .36, .041], [7, 8, .67, .071], [5, 3, .23, .052]]
    .map(([from, to, phase, speed]) => flight(destinationPresets[from], destinationPresets[to], phase, speed));
  for (const sweep of flights) globe.add(sweep.line, sweep.aircraft);
  const point = new THREE.Vector3();
  const projected = new THREE.Vector3();
  const pointerRotation = new THREE.Quaternion();
  const horizontal = new THREE.Vector3(1, 0, 0);
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const compact = window.matchMedia("(max-width: 700px)");
  const gl = renderer.getContext();
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  const software = debug && /swiftshader|llvmpipe|software/i.test(String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)));
  const pixelBudget = software ? 280_000 : 600_000;
  let targetDistance = 5.65;
  camera.position.z = targetDistance;
  let frame = 0, seconds = 0, lastFrame = 0, lastPaint = 0;
  let visible = false, disposed = false, loaded = false, broken = false, painted = false;
  let pointer: { id: number; x: number; y: number } | undefined;
  let interactionUntil = performance.now() + 3000;

  function draw(now: number) {
    frame = 0;
    if (disposed || broken || !loaded || !visible || document.hidden) return;
    if (!lastPaint || now - lastPaint >= (compact.matches ? 31 : 15) || motion.matches) {
      lastPaint = now;
      const delta = lastFrame ? Math.min(.07, (now - lastFrame) / 1000) : 0;
      lastFrame = now;
      if (!motion.matches) seconds += delta;
      if (!motion.matches && !pointer && now > interactionUntil) {
        rotation.premultiply(pointerRotation.setFromAxisAngle(vertical, delta * .035));
        targetDistance = 5.65;
      }
      const lift = motion.matches ? 1 : 1 - Math.exp(-delta * 8);
      globe.quaternion.slerp(rotation, lift);
      camera.position.z = THREE.MathUtils.lerp(camera.position.z, targetDistance, lift);
      for (const sweep of flights) sweep.animate(seconds);
      renderer.render(scene, camera);
      if (!painted) { painted = true; options.onReady(); }
      options.drawMarkers(markerPositions.map(({ slug, position }) => {
        point.copy(position).applyQuaternion(globe.quaternion);
        projected.copy(point).project(camera);
        return { slug, x: (1 + projected.x) * 50, y: (1 - projected.y) * 50,
          visible: point.z * camera.position.z > radius * radius + .14 && Math.abs(projected.x) < .93 && Math.abs(projected.y) < .93 };
      }));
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
    camera.fov = camera.aspect < .85 ? 41 : 36;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, compact.matches ? 1.2 : 1.5, Math.sqrt(pixelBudget / (width * height))));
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
    if (event.button !== 0 || pointer) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    renderer.domElement.setPointerCapture(event.pointerId);
    interactionUntil = performance.now() + 6000;
  }
  function rotate(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.id) return;
    rotation.premultiply(pointerRotation.setFromAxisAngle(vertical, (event.clientX - pointer.x) * .009));
    rotation.premultiply(pointerRotation.setFromAxisAngle(horizontal, (event.clientY - pointer.y) * .009)).normalize();
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    schedule();
  }
  function end(event: PointerEvent) {
    if (event.pointerId === pointer?.id) { pointer = undefined; interactionUntil = performance.now() + 5000; }
  }
  function fail(event?: Event) {
    event?.preventDefault();
    if (!disposed) { broken = true; options.onError(); }
  }
  renderer.domElement.addEventListener("pointerdown", begin);
  renderer.domElement.addEventListener("pointermove", rotate);
  renderer.domElement.addEventListener("lostpointercapture", end);
  renderer.domElement.addEventListener("webglcontextlost", fail);
  motion.addEventListener("change", schedule);
  document.addEventListener("visibilitychange", schedule);
  resize();
  const texture = new THREE.TextureLoader().load(window.matchMedia("(max-width: 700px)").matches ? "/earth-texture.webp" : "/earth-detail.webp", () => {
    if (disposed) return;
    surface.map = texture;
    surface.needsUpdate = true;
    loaded = true;
    schedule();
  }, undefined, () => fail());
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return {
    focus(city: Destination) {
      rotation.copy(facing(city));
      targetDistance = 5.04;
      interactionUntil = performance.now() + 11000;
      schedule();
    },
    dispose() {
      disposed = true;
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      size.disconnect();
      motion.removeEventListener("change", schedule);
      document.removeEventListener("visibilitychange", schedule);
      renderer.domElement.removeEventListener("webglcontextlost", fail);
      const materials = new Set<THREE.Material>([landmarkMaterial]);
      scene.traverse(object => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
          object.geometry.dispose();
          materials.add(object.material as THREE.Material);
        }
      });
      for (const material of materials) material.dispose();
      texture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
