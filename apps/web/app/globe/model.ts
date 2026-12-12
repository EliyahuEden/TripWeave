import * as THREE from "three";

export type Point = [x: number, y: number, z: number];
export type Outline = [number, number][];
const up = new THREE.Vector3(0, 1, 0);

/** Collects simple shapes into one vertex-coloured mesh, so every landmark and aircraft costs a single draw call. */
export class Model {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];

  part(source: THREE.BufferGeometry, color: THREE.ColorRepresentation, at: Point = [0, 0, 0], rotation?: THREE.Quaternion) {
    if (rotation) source.applyQuaternion(rotation);
    source.translate(...at);
    const position = source.getAttribute("position"), normal = source.getAttribute("normal"), index = source.index;
    const shade = new THREE.Color(color);
    for (let i = 0; i < (index?.count ?? position.count); i++) {
      const vertex = index ? index.getX(i) : i;
      this.positions.push(position.getX(vertex), position.getY(vertex), position.getZ(vertex));
      this.normals.push(normal.getX(vertex), normal.getY(vertex), normal.getZ(vertex));
      this.colors.push(shade.r, shade.g, shade.b);
    }
    source.dispose();
  }

  box(at: Point, size: Point, color: number, turn = 0) {
    this.part(new THREE.BoxGeometry(...size), color, at, turn ? new THREE.Quaternion().setFromAxisAngle(up, turn) : undefined);
  }

  /** A cylinder, cone or prism. Four sides are turned so the faces, not the corners, look south. */
  round(at: Point, top: number, base: number, height: number, color: number, sides = 16, depth = 1) {
    const geometry = new THREE.CylinderGeometry(top, base, height, sides);
    if (sides === 4) geometry.rotateY(Math.PI / 4);
    geometry.scale(1, 1, depth);
    if (depth !== 1) geometry.computeVertexNormals();
    this.part(geometry, color, at);
  }

  oval(at: Point, size: Point, color: number, detail = 16) {
    const geometry = new THREE.SphereGeometry(1, detail, Math.round(detail * .65));
    geometry.scale(...size);
    this.part(geometry, color, at);
  }

  /** A square bar between two points, written straight into the arrays: lattice towers need hundreds of them. */
  bar(from: Point, to: Point, width: number, color: number, endWidth = width) {
    const start = new THREE.Vector3(...from), end = new THREE.Vector3(...to);
    const axis = end.clone().sub(start).normalize();
    const side = new THREE.Vector3().crossVectors(axis, Math.abs(axis.y) > .9 ? new THREE.Vector3(1, 0, 0) : up).normalize();
    const other = new THREE.Vector3().crossVectors(axis, side);
    const shade = new THREE.Color(color);
    const corner = (base: THREE.Vector3, size: number, i: number) => base.clone()
      .addScaledVector(side, (i === 0 || i === 3 ? size : -size) / 2).addScaledVector(other, (i < 2 ? size : -size) / 2);
    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      const a = corner(start, width, i), b = corner(start, width, next), c = corner(end, endWidth, next), d = corner(end, endWidth, i);
      const face = b.clone().sub(a).cross(d.clone().sub(a)).normalize();
      const outward = a.clone().add(b).sub(start).sub(start);
      const flip = face.dot(outward) < 0;
      if (flip) face.negate();
      for (const vertex of flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) {
        this.positions.push(vertex.x, vertex.y, vertex.z);
        this.normals.push(face.x, face.y, face.z);
        this.colors.push(shade.r, shade.g, shade.b);
      }
    }
  }

  rod(from: Point, to: Point, radius: number, color: number, sides = 12, endRadius = radius) {
    const start = new THREE.Vector3(...from), end = new THREE.Vector3(...to);
    const direction = end.clone().sub(start);
    this.part(new THREE.CylinderGeometry(endRadius, radius, direction.length(), sides), color, start.clone().lerp(end, .5).toArray(),
      new THREE.Quaternion().setFromUnitVectors(up, direction.normalize()));
  }

  panel(points: Outline, thickness: number, color: number, place?: (geometry: THREE.BufferGeometry) => void, bevel = 0) {
    const shape = new THREE.Shape(points.map(point => new THREE.Vector2(...point)));
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, curveSegments: 8 });
    geometry.translate(0, 0, -thickness / 2);
    place?.(geometry);
    this.part(geometry, color);
  }

  /** A round-headed arch: an opening with a frame around it. */
  arch(at: Point, width: number, rise: number, frame: number, thickness: number, turn: number, color: number) {
    const outer = width / 2, inner = outer - frame, shoulder = rise - outer;
    const curve = new THREE.Shape();
    curve.moveTo(-outer, 0); curve.lineTo(-outer, shoulder); curve.absarc(0, shoulder, outer, Math.PI, 0, true);
    curve.lineTo(outer, 0); curve.lineTo(inner, 0); curve.lineTo(inner, shoulder); curve.absarc(0, shoulder, inner, 0, Math.PI, false);
    curve.lineTo(-inner, 0); curve.closePath();
    const geometry = new THREE.ExtrudeGeometry(curve, { depth: thickness, bevelEnabled: false, curveSegments: 6 });
    geometry.translate(0, 0, -thickness / 2);
    this.part(geometry, color, at, new THREE.Quaternion().setFromAxisAngle(up, turn));
  }

  /** One sail of the Sydney Opera House: two curved triangles meeting on a ridge, open on the side it leans towards. */
  shell(at: Point, size: number, way: number, color: number, inner: number) {
    const rows = 10, columns = 8, positions: number[] = [];
    for (const half of [-1, 1]) {
      const point = (i: number, j: number): Point => {
        // i runs from the foot up to the tip along the mouth; j runs from the mouth back to the heel.
        const rise = i / rows, deep = j / columns;
        const ridge = Math.sin(rise * Math.PI / 2), reach = 1 - deep;
        const x = way * (size * .5 * ridge * reach - size * .62 * deep + size * .1 * Math.sin(rise * Math.PI));
        return [at[0] + x, at[1] + size * ridge * Math.sqrt(1 - deep * deep), at[2] + half * size * .46 * Math.cos(rise * Math.PI / 2) ** .85 * (1 - deep * .72)];
      };
      for (let i = 0; i < rows; i++) for (let j = 0; j < columns; j++) {
        const [a, b, c, d] = [point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1)];
        positions.push(...a, ...b, ...c, ...a, ...c, ...d);
      }
    }
    // Both faces are visible, so the sheet is added twice: white tiles outside, warm concrete inside.
    const centre = new THREE.Vector3(at[0] - way * size * .15, at[1], at[2]);
    for (const outside of [true, false]) {
      const geometry = new THREE.BufferGeometry(), copy = [...positions];
      const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      for (let i = 0; i < copy.length; i += 9) {
        a.fromArray(copy, i); b.fromArray(copy, i + 3); c.fromArray(copy, i + 6);
        const normal = b.clone().sub(a).cross(c.clone().sub(a));
        if ((normal.dot(a.clone().add(b).add(c).divideScalar(3).sub(centre)) > 0) !== outside) { b.toArray(copy, i + 6); c.toArray(copy, i + 3); }
      }
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(copy, 3));
      geometry.computeVertexNormals();
      this.part(geometry, outside ? color : inner);
    }
  }

  /** `grounded` darkens the foot of the model, which reads as contact with the ground at any size. */
  geometry(scale: number, grounded = 0) {
    const colors = this.colors;
    if (grounded) {
      let top = 0;
      for (let i = 1; i < this.positions.length; i += 3) top = Math.max(top, this.positions[i]);
      for (let i = 0; i < colors.length; i++) {
        const height = this.positions[i - i % 3 + 1] / top;
        colors[i] *= 1 - grounded * (1 - THREE.MathUtils.smoothstep(height, 0, .3));
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geometry.scale(scale, scale, scale);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}
