import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { GlobeDestination } from "./destination-presets";

type Point = [x: number, y: number, z: number];
type Landmark = (model: Model) => void;

const ivory = 0xffead0;
const limestone = 0xcfaa7d;
const sandstone = 0xe4a95c;
const copper = 0xd58c36;
const brick = 0xcb5a40;
const copperGreen = 0x66c6a7;
const forest = 0x335b36;
const grass = 0x82a742;
const blue = 0x377db2;
const glass = 0x73c4df;
const slate = 0x315777;
const charcoal = 0x292b32;
const snow = 0xdceef4;
const red = 0xd33a31;
const up = new THREE.Vector3(0, 1, 0);

class Model {
  private parts: THREE.BufferGeometry[] = [];

  private part(source: THREE.BufferGeometry, color: number, at: Point, rotation?: THREE.Quaternion) {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    if (rotation) geometry.applyQuaternion(rotation);
    geometry.translate(...at);
    geometry.deleteAttribute("uv");
    const shade = new THREE.Color(color);
    const rgb = new Float32Array(geometry.getAttribute("position").count * 3);
    for (let index = 0; index < rgb.length; index += 3) shade.toArray(rgb, index);
    geometry.setAttribute("color", new THREE.BufferAttribute(rgb, 3));
    this.parts.push(geometry);
  }

  box(at: Point, size: Point, color: number, turn = 0) {
    const rotation = new THREE.Quaternion().setFromAxisAngle(up, turn);
    this.part(new THREE.BoxGeometry(...size), color, at, rotation);
  }

  round(at: Point, top: number, base: number, height: number, color: number, sides = 12, depthRatio = 1) {
    const geometry = new THREE.CylinderGeometry(top, base, height, sides);
    geometry.scale(1, 1, depthRatio);
    this.part(geometry, color, at);
  }

  oval(at: Point, size: Point, color: number) {
    const geometry = new THREE.SphereGeometry(1, 12, 8);
    geometry.scale(...size);
    this.part(geometry, color, at);
  }

  beam(from: Point, to: Point, radius: number, color: number, sides = 6) {
    const start = new THREE.Vector3(...from);
    const end = new THREE.Vector3(...to);
    const direction = end.clone().sub(start);
    const geometry = new THREE.CylinderGeometry(radius, radius, direction.length(), sides);
    this.part(geometry, color, start.lerp(end, .5).toArray(),
      new THREE.Quaternion().setFromUnitVectors(up, direction.normalize()));
  }

  arch(at: Point, width: number, rise: number, thickness: number, turn: number, color: number) {
    const curve = new THREE.Shape();
    const outer = width / 2;
    const inner = outer - 4;
    const shoulder = rise - outer;
    curve.moveTo(-outer, 0);
    curve.lineTo(-outer, shoulder);
    curve.absarc(0, shoulder, outer, Math.PI, 0, true);
    curve.lineTo(outer, 0);
    curve.lineTo(inner, 0);
    curve.lineTo(inner, shoulder);
    curve.absarc(0, shoulder, inner, 0, Math.PI, false);
    curve.lineTo(-inner, 0);
    curve.closePath();
    const geometry = new THREE.ExtrudeGeometry(curve, { depth: thickness, bevelEnabled: false, curveSegments: 5 });
    geometry.translate(0, 0, -thickness / 2);
    this.part(geometry, color, at, new THREE.Quaternion().setFromAxisAngle(up, turn));
  }

  sail(at: Point, width: number, height: number, turn: number, color: number) {
    const curve = new THREE.Shape();
    curve.moveTo(-width * .5, 0);
    curve.bezierCurveTo(-width * .2, height * .14, -width * .31, height * .71, -width * .14, height);
    curve.bezierCurveTo(width * .25, height * .78, width * .47, height * .35, width * .53, 0);
    curve.closePath();
    const geometry = new THREE.ExtrudeGeometry(curve, {
      depth: width * .40, bevelSize: width * .11, bevelThickness: width * .13, bevelSegments: 3, curveSegments: 9,
    });
    geometry.translate(0, 0, -width * .20);
    this.part(geometry, color, at, new THREE.Quaternion().setFromAxisAngle(up, turn));
  }

  gable(at: Point, width: number, height: number, length: number, color: number) {
    const crossSection = new THREE.Shape();
    crossSection.moveTo(-width / 2, 0);
    crossSection.lineTo(0, height);
    crossSection.lineTo(width / 2, 0);
    crossSection.closePath();
    const geometry = new THREE.ExtrudeGeometry(crossSection, { depth: length, bevelEnabled: false });
    geometry.translate(0, 0, -length / 2);
    this.part(geometry, color, at, new THREE.Quaternion().setFromAxisAngle(up, Math.PI / 2));
  }

  geometry() {
    const geometry = mergeGeometries(this.parts);
    for (const part of this.parts) part.dispose();
    if (!geometry) throw new Error("Could not combine landmark geometry.");
    geometry.scale(.001, .001, .001);
    geometry.computeBoundingBox();
    return geometry;
  }
}

function lattice(model: Model, tokyo: boolean) {
  const floors = [0, 47, 91, 143, 187, 226, 255, 283];
  const spans = [45, 33, 25, 18, 13, 9, 7, 5];
  const corners = (index: number) => [[1, 1], [-1, 1], [-1, -1], [1, -1]]
    .map<Point>(([x, z]) => [x * spans[index], floors[index], z * spans[index]]);
  const tower = tokyo ? red : 0xf1ab51;
  for (let index = 0; index < floors.length - 1; index++) {
    const color = tokyo && (index === 2 || index === 5) ? ivory : tower;
    const lower = corners(index);
    const upper = corners(index + 1);
    for (let side = 0; side < 4; side++) {
      const next = (side + 1) % 4;
      model.beam(lower[side], upper[side], index < 2 ? 4.1 : 2.8, color);
      model.beam(upper[side], upper[next], 1.8, color);
      model.beam(lower[side], upper[next], 1.6, color);
      model.beam(lower[next], upper[side], 1.6, color);
    }
  }
  for (const [y, width] of [[92, 58], [147, 43], [253, 21]]) {
    model.box([0, y, 0], [width, 7, width], tokyo ? ivory : copper);
    model.box([0, y + 5, 0], [width - 5, 5, width - 5], tokyo ? glass : 0x765138);
  }
  if (!tokyo) for (const z of [-34, 34]) model.arch([0, 8, z], 76, 52, 5, 0, copper);
  model.round([0, 299, 0], 1, 4, 32, tokyo ? ivory : copper, 8);
}

const landmarks = {
  paris: model => lattice(model, false),
  tokyo: model => lattice(model, true),
  london(model) {
    model.box([0, 8, 0], [64, 16, 60], limestone);
    model.box([0, 84, 0], [48, 152, 48], sandstone);
    for (const x of [-24, 24]) for (const z of [-24, 24]) model.box([x, 104, z], [7, 203, 7], ivory);
    for (const y of [53, 111, 157, 201]) model.box([0, y, 0], [55, 5, 55], limestone);
    model.box([0, 180, 0], [54, 42, 54], copper);
    for (const sign of [-1, 1]) {
      const z = sign * 28;
      const x = sign * 28;
      model.beam([0, 180, z], [0, 180, z + sign * 2], 14, ivory, 24);
      model.beam([x, 180, 0], [x + sign * 2, 180, 0], 14, ivory, 24);
      model.beam([0, 180, z + sign * 3], [3, 189, z + sign * 3], 1.2, slate);
      model.beam([0, 180, z + sign * 3], [-6, 177, z + sign * 3], 1.2, slate);
      model.beam([x + sign * 3, 180, 0], [x + sign * 3, 189, 3], 1.2, slate);
      model.beam([x + sign * 3, 180, 0], [x + sign * 3, 177, -6], 1.2, slate);
    }
    model.round([0, 229, 0], 6, 33, 50, slate, 4);
    model.round([0, 265, 0], 0, 5, 24, copper, 8);
  },
  rome(model) {
    model.round([0, 2, 0], 83, 88, 14, limestone, 28, .72);
    const colors = [0xcb8352, 0xe3a374, 0xefbb93];
    const divisions = 15;
    for (let row = 0; row < 3; row++) {
      for (let bay = 0; bay < divisions; bay++) {
        if (row === 2 && bay > 7) continue;
        const theta = bay * Math.PI * 2 / divisions;
        const x = Math.cos(theta) * 76;
        const z = Math.sin(theta) * 53;
        const turn = Math.atan2(-53 * Math.cos(theta), -76 * Math.sin(theta));
        const width = Math.hypot(76 * Math.sin(theta), 53 * Math.cos(theta)) * .43;
        model.arch([x, 7 + 25 * row, z], width, 24, 9, turn, colors[row]);
        model.box([x, 31 + 25 * row, z], [width + 2, 4, 11], ivory, turn);
      }
    }
  },
  "new-york"(model) {
    model.box([0, 7, 0], [84, 14, 84], 0x979684);
    model.box([0, 19, 0], [60, 10, 60], limestone);
    model.box([0, 57, 0], [47, 68, 45], 0xbd9874);
    model.box([0, 94, 0], [58, 10, 57], ivory);
    model.round([0, 142, 0], 18, 30, 88, 0x438e77, 10, .72);
    model.round([0, 174, 0], 21, 13, 48, copperGreen, 11, .75);
    model.oval([0, 210, 1], [13, 19, 11], copperGreen);
    model.oval([0, 220, 0], [17, 6, 16], 0x388272);
    for (let ray = 0; ray < 7; ray++) {
      const angle = ray * Math.PI * 2 / 7;
      model.beam([Math.cos(angle) * 12, 221, Math.sin(angle) * 12],
        [Math.cos(angle) * 22, 235, Math.sin(angle) * 22], 1.8, copperGreen);
    }
    model.beam([-15, 180, 0], [-33, 216, 4], 8, copperGreen);
    model.beam([-33, 216, 4], [-34, 251, 6], 5, copperGreen);
    model.round([-34, 252, 6], 8, 5, 12, copper, 8);
    model.oval([-34, 267, 6], [5, 12, 5], 0xffc54e);
    model.beam([17, 184, 0], [27, 151, 12], 8, copperGreen);
    model.box([21, 164, 18], [19, 34, 6], 0x418870, -.2);
  },
  dubai(model) {
    const setbacks = [
      [25, 72, 72, 53], [73, 59, 56, 51], [120, 51, 47, 47], [160, 43, 36, 37],
      [194, 34, 26, 35], [225, 29, 19, 29], [251, 22, 15, 25], [272, 15, 9, 21],
    ];
    for (const [y, height, width, depth] of setbacks) {
      model.box([0, y, 0], [width, height, depth], blue);
      model.box([-width * .23, y - height * .14, 0], [width * .20, height, depth + 9], glass);
      model.box([width * .26, y, depth * .12], [width * .18, height, 4], snow);
    }
    model.round([0, 305, 0], 0, 4, 55, glass, 8);
  },
  bucharest(model) {
    model.round([0, 6, 0], 56, 60, 17, limestone, 16);
    model.round([0, 38, 0], 48, 48, 58, ivory, 16);
    model.round([0, 68, 0], 51, 51, 10, limestone, 18);
    model.oval([0, 73, 0], [47, 36, 47], 0x52808b);
    model.round([0, 110, 0], 0, 5, 14, copper, 8);
    model.box([0, 7, 45], [86, 14, 46], limestone);
    for (const x of [-36, -22, -8, 8, 22, 36]) model.round([x, 34, 59], 3, 4, 48, ivory, 8);
    model.box([0, 58, 59], [88, 8, 25], ivory);
    model.round([0, 65, 53], 0, 61, 12, sandstone, 4, .30);
  },
  lisbon(model) {
    model.box([0, 7, 0], [106, 20, 83], limestone);
    model.box([0, 22, 17], [101, 21, 55], ivory);
    model.box([0, 62, -11], [60, 92, 55], 0xe5c197);
    model.box([0, 103, -11], [67, 8, 62], ivory);
    for (const x of [-26, 26]) for (const z of [-36, 14]) {
      model.round([x, 97, z], 8, 8, 29, ivory, 8);
      model.round([x, 117, z], 1, 9, 12, sandstone, 8);
    }
    for (const x of [-42, -27, -12, 3, 18, 33, 48]) model.box([x, 37, 41], [6, 10, 6], ivory);
    model.arch([0, 35, 19], 25, 42, 4, 0, limestone);
  },
  cairo(model) {
    model.round([-35, 51, 0], 0, 78, 103, sandstone, 4);
    model.round([61, 34, -20], 0, 57, 69, 0xd28d41, 4);
    model.round([40, 17, 51], 0, 28, 36, 0xddad64, 4);
  },
  rio(model) {
    model.round([0, 20, 0], 39, 62, 44, forest, 7, .85);
    model.round([0, 44, 0], 24, 39, 18, grass, 8, .8);
    model.box([0, 58, 0], [51, 12, 44], limestone);
    model.box([0, 72, 0], [35, 21, 30], 0xa1968c);
    model.round([0, 111, 0], 13, 24, 66, ivory, 8, .70);
    model.oval([0, 157, 2], [10, 14, 9], ivory);
    model.beam([-54, 141, 0], [54, 141, 0], 8, ivory, 8);
    model.oval([-55, 141, 0], [6, 4, 5], ivory);
    model.oval([55, 141, 0], [6, 4, 5], ivory);
  },
  sydney(model) {
    model.box([0, 5, 0], [161, 19, 98], limestone, .08);
    model.box([0, 18, 7], [146, 9, 80], brick, .08);
    model.sail([-42, 21, -14], 48, 89, -.26, ivory);
    model.sail([-12, 21, 4], 51, 104, -.28, 0xfff3df);
    model.sail([18, 21, 20], 42, 71, -.29, 0xd8e7ed);
    model.sail([44, 21, -23], 42, 77, .30, ivory);
    model.sail([63, 21, -12], 28, 52, .30, snow);
  },
  singapore(model) {
    for (const [x, depth] of [[-50, -15], [0, 0], [50, 15]]) {
      model.box([x, 77, depth], [32, 156, 31], blue);
      model.beam([x + 12, 2, depth + 15], [x - 3, 153, depth + 2], 8, glass);
      for (const y of [43, 82, 122]) model.box([x, y, depth], [34, 3, 32], snow);
    }
    model.oval([0, 163, 0], [101, 10, 26], ivory);
    model.oval([-5, 172, -1], [86, 5, 17], grass);
    model.box([32, 177, 1], [56, 3, 12], glass, .07);
  },
  "san-francisco"(model) {
    const palette = 0xe05c35;
    model.box([0, 23, 0], [228, 10, 27], palette);
    for (const x of [-68, 68]) {
      for (const z of [-12, 12]) model.box([x, 62, z], [9, 127, 9], palette);
      for (const y of [46, 76, 113]) model.box([x, y, 0], [10, 8, 31], red);
    }
    const cable: [number, number][] = [[-110, 26], [-68, 117], [-49, 81], [-28, 58], [0, 48],
      [28, 58], [49, 81], [68, 117], [110, 26]];
    for (const z of [-13, 13]) for (let index = 1; index < cable.length; index++) {
      const [left, start] = cable[index - 1];
      const [right, end] = cable[index];
      model.beam([left, start, z], [right, end, z], 2.2, palette);
      model.beam([right, 27, z], [right, end, z], 1.1, limestone);
    }
  },
  chengdu(model) {
    model.oval([0, 41, 0], [41, 42, 36], ivory);
    model.oval([0, 89, 12], [35, 32, 29], ivory);
    for (const side of [-1, 1]) {
      model.oval([side * 24, 112, 11], [11, 12, 9], charcoal);
      model.oval([side * 12, 93, 35], [9, 12, 7], charcoal);
      model.oval([side * 30, 51, 17], [15, 22, 14], charcoal);
      model.oval([side * 22, 11, 22], [18, 14, 23], charcoal);
    }
    model.oval([0, 79, 41], [8, 5, 5], charcoal);
    model.beam([17, 19, 46], [27, 129, 35], 3.6, grass);
    model.oval([35, 108, 35], [13, 3, 7], forest);
  },
  cusco(model) {
    for (let terrace = 0; terrace < 4; terrace++) {
      const width = 146 - terrace * 23;
      model.box([0, 8 + terrace * 13, -terrace * 7], [width, 16, 91 - terrace * 11], 0x9b8a62);
      model.box([0, 17 + terrace * 13, -terrace * 7], [width, 5, 91 - terrace * 11], grass);
    }
    model.round([-25, 65, -36], 8, 44, 52, forest, 6, .75);
    model.round([16, 70, -37], 5, 28, 65, 0x6d8841, 6, .88);
    for (const [x, z] of [[-22, 14], [6, 7], [32, 6]]) {
      model.box([x, 62, z], [22, 15, 15], limestone);
      model.box([x, 72, z + 6], [22, 4, 4], ivory);
    }
  },
  "cape-town"(model) {
    model.round([0, 13, 0], 73, 95, 34, forest, 9, .67);
    model.round([0, 40, -2], 61, 75, 27, 0x887d63, 8, .68);
    model.round([0, 64, -5], 66, 65, 23, limestone, 8, .67);
    model.round([0, 76, -5], 67, 66, 5, 0x858759, 8, .68);
    for (const x of [-43, -25, -6, 13, 32]) model.box([x, 63, 36], [6, 17, 5], 0x9c8467, .18);
  },
  auckland(model) {
    model.round([0, 9, 0], 27, 35, 22, slate, 10);
    model.round([0, 88, 0], 8, 18, 158, ivory, 12);
    model.round([0, 157, 0], 30, 19, 18, slate, 16);
    model.round([0, 170, 0], 29, 30, 13, glass, 16);
    model.round([0, 182, 0], 10, 29, 12, ivory, 16);
    model.round([0, 207, 0], 3, 9, 46, ivory, 10);
    model.round([0, 242, 0], 0, 3, 26, snow, 8);
  },
  "port-lockroy"(model) {
    model.box([0, 1, 0], [129, 11, 85], snow, .08);
    model.box([0, 29, 0], [95, 47, 58], 0x3b3e49);
    model.gable([0, 52, 0], 70, 24, 107, red);
    model.box([28, 21, 30], [18, 36, 5], red);
    for (const x of [-30, -3]) {
      model.box([x, 32, 30], [17, 19, 4], red);
      model.box([x, 32, 33], [12, 14, 2], glass);
    }
    model.round([21, 66, -11], 4, 4, 18, slate, 6);
  },
  mcmurdo(model) {
    model.round([0, 13, 0], 65, 78, 31, snow, 8, .73);
    model.round([0, 38, -3], 35, 65, 30, 0x8d7e75, 7, .75);
    model.round([0, 59, -5], 15, 35, 23, 0xb49d89, 7, .75);
    model.box([0, 91, -5], [5, 49, 5], charcoal);
    model.box([0, 104, -5], [23, 5, 5], charcoal);
  },
} satisfies Record<GlobeDestination["slug"], Landmark>;

export function landmarkGeometry(slug: GlobeDestination["slug"]) {
  const model = new Model();
  landmarks[slug](model);
  return model.geometry();
}
