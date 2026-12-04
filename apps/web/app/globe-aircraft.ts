import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

type Outline = [number, number][];
type Paint = number | ((height: number) => THREE.Color);

const white = 0xf5f7ff;
const silver = 0xc2d4e6;
const cobalt = 0x2866ba;
const ink = 0x24384f;

function lathe(profile: Outline, segments: number) {
  const geometry = new THREE.LatheGeometry(profile.map(([radius, station]) => new THREE.Vector2(radius, station)), segments);
  // The horizontal axis of the model points toward the nose.
  return geometry.rotateX(Math.PI / 2);
}

function shapedPanel(points: Outline, thickness: number) {
  const shape = new THREE.Shape();
  shape.moveTo(...points[0]);
  for (const point of points.slice(1)) shape.lineTo(...point);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  return geometry.translate(0, 0, -thickness / 2);
}

export function passengerJetGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  function add(source: THREE.BufferGeometry, paint: Paint) {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    geometry.deleteAttribute("uv");
    const positions = geometry.getAttribute("position");
    const colors = new Float32Array(positions.count * 3);
    const color = typeof paint === "number" ? new THREE.Color(paint) : paint;
    for (let index = 0; index < positions.count; index++) {
      const painted = typeof color === "function" ? color(positions.getY(index)) : color;
      painted.toArray(colors, index * 3);
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    parts.push(geometry);
  }

  const cabin = lathe([
    [.001, -.170], [.007, -.159], [.015, -.136], [.022, -.102], [.024, -.073], [.024, .096],
    [.023, .120], [.020, .139], [.014, .155], [.007, .165], [.001, .170],
  ], 24);
  const upper = new THREE.Color(white);
  const lower = new THREE.Color(cobalt);
  const livery = new THREE.Color();
  add(cabin, height => livery.copy(lower).lerp(upper, THREE.MathUtils.smoothstep(height, -.019, -.009)));

  for (const side of [-1, 1]) {
    const sweptWing: Outline = [
      [.015, .051], [.045, .027], [.140, -.035], [.144, -.054], [.100, -.051], [.033, -.026], [.015, -.022],
    ];
    add(shapedPanel(sweptWing.map(([x, z]) => [side * x, z]), .0065)
      .rotateX(Math.PI / 2).rotateZ(side * .060).translate(0, -.009, 0), silver);

    const tailplane: Outline = [[.006, -.106], [.022, -.114], [.057, -.142], [.058, -.151], [.019, -.147], [.006, -.140]];
    add(shapedPanel(tailplane.map(([x, z]) => [side * x, z]), .004).rotateX(Math.PI / 2).translate(0, .004, 0), white);

    add(shapedPanel([[-.056, -.004], [-.044, .009], [-.053, .020], [-.063, .018]], .003)
      .rotateY(-Math.PI / 2).translate(side * .142, 0, 0), cobalt);
    add(new THREE.SphereGeometry(.003, 8, 6).translate(side * .141, .002, -.038), side < 0 ? 0xff685b : 0x5bf8ac);

    const engineX = side * .058;
    const engineHeight = -.028;
    add(new THREE.BoxGeometry(.009, .017, .025).translate(engineX, -.018, .012), silver);
    add(lathe([[.007, -.028], [.012, -.023], [.015, -.013], [.015, .015], [.014, .022], [.010, .025]], 18)
      .translate(engineX, engineHeight, .014), white);
    add(new THREE.CircleGeometry(.010, 18).translate(engineX, engineHeight, .037), ink);
    add(new THREE.SphereGeometry(.0038, 10, 6).translate(engineX, engineHeight, .039), silver);

    for (let window = 0; window < 15; window++) {
      add(new THREE.BoxGeometry(.0014, .0042, .0050).translate(side * .0235, .005, -.079 + window * .0115), ink);
    }
    add(new THREE.BoxGeometry(.0027, .009, .021)
      .rotateY(-side * .24).rotateZ(side * .4).translate(side * .0176, .010, .137), ink);
  }

  add(shapedPanel([[-.104, .014], [-.150, .069], [-.171, .069], [-.161, .010]], .0068)
    .rotateY(-Math.PI / 2), cobalt);
  add(shapedPanel([[-.124, .030], [-.143, .051], [-.161, .057], [-.157, .051], [-.135, .031]], .008)
    .rotateY(-Math.PI / 2), 0x6dcfea);

  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  if (!geometry) throw new Error("Could not combine passenger jet geometry.");
  return geometry;
}
