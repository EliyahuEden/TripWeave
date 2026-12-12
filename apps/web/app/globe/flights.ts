import * as THREE from "three";
import { destinationPresets, type GlobeDestination } from "../destination-presets";
import { greatCircle, toVector } from "./geo";

type Slug = GlobeDestination["slug"];

/** Pairs of cities drawn along the real great circle between them. They are scenery, not live traffic. */
const pairs: [Slug, Slug][] = [
  ["london", "new-york"], ["dubai", "singapore"], ["rio", "lisbon"], ["paris", "tokyo"], ["rome", "dubai"], ["cape-town", "london"],
  ["new-york", "san-francisco"], ["tokyo", "sydney"], ["san-francisco", "tokyo"], ["singapore", "sydney"], ["cairo", "paris"], ["sydney", "auckland"],
];
const city = (slug: Slug) => toVector(destinationPresets.find(item => item.slug === slug)!);

/** A route over the surface: climbs, cruises and comes down, with a slight bend so the aircraft has a turn to lean into. */
class Path extends THREE.Curve<THREE.Vector3> {
  readonly angle: number;
  private readonly side: THREE.Vector3;
  constructor(private from: THREE.Vector3, private to: THREE.Vector3, private lift: number, private ends: [number, number] = [.012, .012], private bend = .035) {
    super();
    this.angle = from.angleTo(to);
    this.side = new THREE.Vector3().crossVectors(from, to).normalize();
  }
  getPoint(t: number, target = new THREE.Vector3()) {
    greatCircle(this.from, this.to, t, target);
    target.addScaledVector(this.side, Math.sin(t * Math.PI * 2) * this.bend * this.angle).normalize();
    return target.multiplyScalar(1 + THREE.MathUtils.lerp(...this.ends, t) + this.lift * Math.max(0, Math.sin(Math.PI * t)) ** .75);
  }
}

const trailVertex = "varying float along; void main() { along = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }";
const trailFragment = `uniform float head, tail, guide, fade, gain; uniform vec3 tint; varying float along;
  void main() {
    float behind = head - along;
    float trail = behind > 0. ? exp(-behind / tail) : 0.;
    float ahead = guide * smoothstep(0., .04, along) * smoothstep(1., .96, along);
    gl_FragColor = vec4(mix(tint, vec3(.93, .99, 1.), trail * trail * .8), max(trail, ahead) * fade * gain);
    #include <colorspace_fragment>
  }`;

/** One aircraft with its luminous trail and the faint guide line of its route. */
export class Flight {
  readonly group = new THREE.Group();
  readonly jet: THREE.Mesh;
  private path?: Path;
  private readonly uniforms = { head: { value: 0 }, tail: { value: .2 }, guide: { value: .2 }, fade: { value: 1 }, tint: { value: new THREE.Color() } };
  private readonly lines: THREE.Mesh[];
  private readonly at = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly basis = new THREE.Matrix4();

  constructor(jet: THREE.BufferGeometry, paint: THREE.Material, private size: number, private widths: [core: number, glow: number]) {
    this.jet = new THREE.Mesh(jet, paint);
    this.lines = widths.map((_, index) => new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, gain: { value: index ? .24 : .95 } }, vertexShader: trailVertex, fragmentShader: trailFragment,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    })));
    this.group.add(this.jet, ...this.lines);
    this.group.visible = false;
  }

  route(path: Path, tint: THREE.ColorRepresentation, tail: number, guide: number) {
    this.path = path;
    this.uniforms.tint.value.set(tint);
    this.uniforms.tail.value = tail;
    this.uniforms.guide.value = guide;
    this.lines.forEach((line, index) => { line.geometry.dispose(); line.geometry = new THREE.TubeGeometry(path, 110, this.widths[index], 5, false); });
    this.group.visible = true;
  }

  /** `t` may run past 1: the aircraft has landed and its trail is fading out. */
  place(t: number, fade: number) {
    if (!this.path) return;
    const step = .004, here = THREE.MathUtils.clamp(t, 0, 1 - step);
    this.path.getPoint(here, this.at);
    this.path.getPoint(here + step, this.ahead).sub(this.at).normalize();
    this.right.crossVectors(this.up.copy(this.at).normalize(), this.ahead).normalize();
    this.up.crossVectors(this.ahead, this.right);
    this.jet.position.copy(this.at);
    this.jet.quaternion.setFromRotationMatrix(this.basis.makeBasis(this.right, this.up, this.ahead));
    // The bend is a sine, so its curvature is too: lean into it.
    this.jet.rotateZ(-Math.sin(here * Math.PI * 2) * .34);
    const ends = THREE.MathUtils.smoothstep(t, 0, .05) * (1 - THREE.MathUtils.smoothstep(t, .96, 1.01));
    this.jet.scale.setScalar(Math.max(1e-4, this.size * ends * Math.min(1, fade * 1.5)));
    this.uniforms.head.value = t - .03 / Math.max(.3, this.path.angle);
    this.uniforms.fade.value = fade;
  }
  hide() { this.group.visible = false; }
}

/** The quiet traffic of the idle globe: a few aircraft at a time, each on its own route and then on to another. */
export class Traffic {
  readonly group = new THREE.Group();
  private readonly slots: { flight: Flight; t: number; duration: number }[];
  private next = 0;
  private level = 1;

  constructor(jet: THREE.BufferGeometry, paint: THREE.Material, count: number) {
    this.slots = Array.from({ length: count }, (_, index) => {
      const slot = { flight: new Flight(jet, paint, .115, [.0021, .0075]), t: 0, duration: 1 };
      this.group.add(slot.flight.group);
      this.assign(slot);
      // The page opens with every aircraft already on its way.
      slot.t = [.52, .3, .62][index % 3];
      return slot;
    });
    this.update(0, true);
  }
  private assign(slot: (typeof this.slots)[number]) {
    const [from, to] = pairs[this.next % pairs.length].map(city);
    const path = new Path(from, to, .05 + .085 * from.angleTo(to));
    slot.flight.route(path, ["#53dbf6", "#8fb4ff", "#9a82ff"][this.next % 3], .16, .16);
    slot.t = 0;
    slot.duration = 9 + path.angle * 7;
    this.next++;
  }
  update(delta: number, active: boolean) {
    this.level = THREE.MathUtils.damp(this.level, active ? 1 : 0, 5, delta);
    this.group.visible = this.level > .01;
    if (!this.group.visible) return;
    for (const slot of this.slots) {
      slot.t += delta / slot.duration;
      if (slot.t > 1.35) this.assign(slot);
      slot.flight.place(slot.t, this.level * THREE.MathUtils.smoothstep(slot.t, 0, .06) * (1 - THREE.MathUtils.smoothstep(slot.t, 1.02, 1.33)));
    }
  }
}

/** The approach to the chosen city. It starts over the part of the globe in view, not at a departure city we do not know. */
export const approachPath = (start: THREE.Vector3, end: THREE.Vector3, height: number) => new Path(start, end, .1, [.1, .04 + height], .05);
