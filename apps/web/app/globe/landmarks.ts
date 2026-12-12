import type { GlobeDestination } from "../destination-presets";
import { Model, type Point } from "./model";

type Slug = GlobeDestination["slug"];

// One small palette, so nineteen buildings from different centuries look like a single set of models.
const marble = 0xfff3e0, stone = 0xe9cfa6, sand = 0xe2b46c, clay = 0xc98558, iron = 0xb9804a, bronze = 0xd9a441;
const vermilion = 0xe5482f, verdigris = 0x79cdb3, patina = 0x4da78d, glass = 0x86cfe8, steel = 0xc3d7e6, slate = 0x40597a;
const leaf = 0x5f8f45, forest = 0x3d6b3c, snow = 0xf2f9fd, ink = 0x2a3140;

/** The four corners of a square, as seen from above. */
const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const;
/** Angles spread evenly around a circle. */
const around = (count: number) => Array.from({ length: count }, (_, index) => index / count * Math.PI * 2);

/** Four lattice legs that merge into one tapering tower: the shared skeleton of the Eiffel Tower and Tokyo Tower. */
function latticeTower(model: Model, { legs, spire, outer, leg, color, beam }: {
  legs: number[]; spire: number[]; outer: (y: number) => number; leg: (y: number) => number; color: (y: number) => number; beam: number;
}) {
  for (let i = 0; i < legs.length - 1; i++) {
    const [y0, y1] = [legs[i], legs[i + 1]], shade = color((y0 + y1) / 2);
    for (const [sx, sz] of corners) {
      const ring = (y: number): Point[] => {
        const far = outer(y), near = far - leg(y);
        return [[sx * far, y, sz * far], [sx * near, y, sz * far], [sx * near, y, sz * near], [sx * far, y, sz * near]];
      };
      const low = ring(y0), high = ring(y1);
      for (let k = 0; k < 4; k++) {
        const next = (k + 1) % 4;
        model.bar(low[k], high[k], beam, shade);
        model.bar(low[k], high[next], beam * .45, shade);
        model.bar(low[next], high[k], beam * .45, shade);
      }
    }
  }
  for (let i = 0; i < spire.length - 1; i++) {
    const [y0, y1] = [spire[i], spire[i + 1]], shade = color((y0 + y1) / 2);
    const ring = (y: number): Point[] => corners.map(([sx, sz]) => [sx * outer(y), y, sz * outer(y)]);
    const low = ring(y0), high = ring(y1);
    for (let k = 0; k < 4; k++) {
      const next = (k + 1) % 4;
      model.bar(low[k], high[k], beam * .85, shade);
      model.bar(high[k], high[next], beam * .45, shade);
      model.bar(low[k], high[next], beam * .4, shade);
      model.bar(low[next], high[k], beam * .4, shade);
    }
  }
}

function clockFace(model: Model, at: Point, axis: "x" | "z", side: number) {
  const out = (distance: number, across = 0, rise = 0): Point => axis === "z"
    ? [at[0] + across, at[1] + rise, at[2] + side * distance] : [at[0] + side * distance, at[1] + rise, at[2] + across];
  model.rod(out(0), out(2.4), 15.5, bronze, 24);
  model.rod(out(2), out(3.2), 13.4, snow, 24);
  model.bar(out(3.8), out(3.8, 1, 11), 1.8, ink);
  model.bar(out(3.8), out(3.8, -7, 3), 2.2, ink);
}

const models: Record<Slug, (model: Model) => void> = {
  paris(model) {
    latticeTower(model, {
      legs: [0, 15, 30, 45, 57, 72, 87, 102, 115], spire: [115, 134, 153, 172, 191, 210, 229, 248, 266, 280],
      outer: y => 59 * Math.exp(-y / 92) + 3.2 - y * .006, leg: y => 23 - y * .11, color: () => iron, beam: 3.4,
    });
    for (const [y, width, height, color] of [[57, 74, 6, iron], [63, 68, 3, bronze], [115, 42, 5, iron], [120, 37, 3, bronze], [281, 14, 5, iron]]) model.box([0, y, 0], [width, height, width], color);
    for (const side of [-1, 1]) {
      model.arch([0, 8, side * 45], 70, 44, 3.5, 3, 0, iron);
      model.arch([side * 45, 8, 0], 70, 44, 3.5, 3, Math.PI / 2, iron);
    }
    for (const [x, z] of corners) model.box([x * 50, 2, z * 50], [29, 6, 29], stone);
    model.round([0, 290, 0], 4, 6, 14, bronze, 8);
    model.rod([0, 296, 0], [0, 326, 0], 1.8, iron, 6, .6);
  },
  tokyo(model) {
    latticeTower(model, {
      legs: [0, 16, 32, 48, 64, 80, 98, 116], spire: [116, 133, 150, 163, 176, 189, 202, 215, 228, 241, 254, 268],
      outer: y => 50 * Math.exp(-y / 98) + 2 - y * .004, leg: y => 15 - y * .07,
      color: y => y > 150 && Math.floor((y - 150) / 26) % 2 === 0 ? snow : vermilion, beam: 3.6,
    });
    model.box([0, 12, 0], [58, 24, 58], steel);
    for (const y of [8, 15]) model.box([0, y, 0], [59.5, 2.4, 59.5], slate);
    // The two-storey main deck and the small top deck set it apart from its Paris cousin.
    for (const [y, width, height, color] of [[118, 44, 6, snow], [126, 48, 9, snow], [133, 44, 5, vermilion], [226, 19, 11, snow], [233, 15, 4, vermilion]]) model.box([0, y, 0], [width, height, width], color);
    model.box([0, 126, 0], [49, 4, 49], slate);
    model.box([0, 227, 0], [20, 4, 20], slate);
    model.rod([0, 266, 0], [0, 292, 0], 3, snow, 8, 2);
    model.rod([0, 292, 0], [0, 333, 0], 2, vermilion, 8, .7);
  },
  london(model) {
    model.box([0, 8, 0], [66, 16, 66], stone);
    model.box([0, 95, 0], [46, 170, 46], sand);
    for (const [x, z] of corners) {
      model.box([x * 22.5, 105, z * 22.5], [9, 200, 9], stone);
      model.round([x * 22.5, 216, z * 22.5], 0, 5.5, 22, bronze, 4);
    }
    for (const side of [-1, 1]) for (const offset of [-11.5, -4, 4, 11.5]) {
      model.box([offset, 98, side * 23.6], [2.6, 150, 1.6], marble);
      model.box([side * 23.6, 98, offset], [1.6, 150, 2.6], marble);
    }
    for (const y of [50, 88, 126, 163]) model.box([0, y, 0], [51, 3.5, 51], marble);
    model.box([0, 186, 0], [53, 42, 53], stone);
    for (const side of [-1, 1]) { clockFace(model, [0, 186, side * 26.5], "z", side); clockFace(model, [side * 26.5, 186, 0], "x", side); }
    model.box([0, 210, 0], [58, 6, 58], bronze);
    model.round([0, 227, 0], 13, 34, 30, slate, 4);
    model.box([0, 247, 0], [19, 12, 19], bronze);
    model.round([0, 273, 0], 0, 14, 42, slate, 4);
    model.rod([0, 292, 0], [0, 310, 0], 1.6, bronze, 6, .5);
  },
  rome(model) {
    model.round([0, 3, 0], 92, 97, 8, stone, 40, .8);
    const bays = 26, a = 80, b = 62;
    for (let row = 0; row < 4; row++) for (let bay = 0; bay < bays; bay++) {
      // The outer wall still stands on one side only; the rest is worn down a storey at a time.
      const ruin = bay / bays;
      if (row === 3 && (ruin < .42 || ruin > .9)) continue;
      if (row === 2 && (ruin < .3 || ruin > .96)) continue;
      const theta = ruin * Math.PI * 2 + .2, x = Math.cos(theta) * a, z = Math.sin(theta) * b;
      const turn = Math.atan2(a * Math.sin(theta), b * Math.cos(theta)) * -1 + Math.PI / 2;
      const width = Math.hypot(a * Math.sin(theta), b * Math.cos(theta)) * Math.PI * 2 / bays + .6;
      const y = 6 + row * 23;
      if (row < 3) model.arch([x, y, z], width, 19.5, width * .19, 9, turn, row % 2 ? stone : sand);
      else { model.box([x, y + 10, z], [width, 20, 8], stone, turn); model.box([x, y + 10, z], [3.4, 6, 9], clay, turn); }
      model.box([x, y + 21, z], [width + .6, 3.4, 11.5], marble, turn);
    }
    for (const [scale, height, color] of [[.8, 34, clay], [.66, 22, sand], [.53, 12, clay]]) for (const theta of around(24)) {
      model.box([Math.cos(theta) * a * scale, height / 2 + 4, Math.sin(theta) * b * scale], [20 * scale, height, 8], color, -theta + Math.PI / 2);
    }
    model.round([0, 8, 0], 38, 38, 5, sand, 28, .72);
  },
  "new-york"(model) {
    model.round([0, 5, 0], 62, 66, 12, stone, 11);
    model.box([0, 17, 0], [66, 14, 66], clay);
    model.round([0, 62, 0], 27, 37, 78, stone, 4);
    for (const y of [32, 78]) model.box([0, y, 0], [56 - y * .1, 5, 56 - y * .1], marble);
    for (const side of [-1, 1]) model.box([0, 88, side * 20], [24, 12, 2], clay);
    model.box([0, 103, 0], [46, 6, 46], marble);
    // The robe is a tapered body with folds standing out from it.
    model.round([0, 150, 0], 14, 23, 90, patina, 14, .84);
    for (const theta of around(12)) model.bar([Math.cos(theta) * 22, 106, Math.sin(theta) * 18], [Math.cos(theta) * 13, 190, Math.sin(theta) * 11], 5.5, verdigris, 3.5);
    model.bar([-14, 192, 8], [15, 140, 18], 9, verdigris, 6);
    model.oval([0, 196, 0], [17, 12, 13], verdigris);
    model.round([0, 209, 0], 6, 7, 12, verdigris, 10);
    model.oval([0, 222, 1], [9.5, 12, 10], verdigris);
    model.round([0, 230, 0], 12, 11, 5, patina, 14);
    for (let ray = 0; ray < 7; ray++) {
      const angle = ray / 6 * Math.PI;
      model.bar([Math.cos(angle) * 10, 231 + Math.sin(angle) * 3, 2], [Math.cos(angle) * 25, 234 + Math.sin(angle) * 19, 1], 3, verdigris, 1);
    }
    model.rod([-13, 198, 0], [-25, 240, 3], 6.5, verdigris, 10, 5);
    model.rod([-25, 238, 3], [-27, 268, 4], 4.6, verdigris, 10, 3.6);
    model.round([-27, 272, 4], 8, 4, 8, bronze, 12);
    model.oval([-27, 284, 4], [5.5, 11, 5.5], 0xffc95c);
    model.rod([14, 196, 4], [20, 168, 14], 6, verdigris, 10);
    model.box([17, 168, 19], [17, 29, 5], patina, -.25);
  },
  dubai(model) {
    // Three wings around a core, each stepping back in turn as the tower rises.
    const tiers = 13;
    for (let wing = 0; wing < 3; wing++) {
      const angle = wing / 3 * Math.PI * 2 + Math.PI / 2, dx = Math.cos(angle), dz = Math.sin(angle);
      for (let tier = 0; tier < tiers; tier++) {
        const reach = 37 - ((tier * 3 + wing) / (tiers * 3)) * 33;
        if (reach < 5) continue;
        const y = tier * 18.5, size = 9.5 - tier * .34;
        model.box([dx * reach / 2, y + 9, dz * reach / 2], [reach, 18.6, size * 1.7], tier % 2 ? glass : 0x78c0dd, -angle);
        model.round([dx * reach, y + 9, dz * reach], size, size, 18.6, tier % 2 ? steel : glass, 12);
        model.round([dx * reach, y + 18.4, dz * reach], size + .7, size + .7, 1.6, snow, 12);
      }
    }
    for (const [y, radius, height, color] of [[110, 10.5, 220, steel], [239, 8, 42, glass], [268, 5.6, 34, steel], [295, 3.6, 34, snow]]) model.round([0, y, 0], radius * .86, radius, height, color, 12);
    model.rod([0, 308, 0], [0, 352, 0], 2.2, snow, 8, .5);
    model.round([0, 2, 0], 58, 62, 6, stone, 24);
  },
  sydney(model) {
    model.box([0, 5, 2], [176, 12, 104], stone);
    model.box([0, 14, 2], [162, 8, 92], clay);
    for (let step = 0; step < 4; step++) model.box([-86 - step * 4, 8 - step * 2.4, 2], [10, 5, 74], marble);
    // Each shell is a slice of a sphere leaning out over its mouth, in two rows as on Bennelong Point.
    for (const [x, z, size, way] of [[-38, -22, 76, -1], [-6, -22, 98, -1], [28, -22, 72, -1], [60, -22, 46, 1], [-32, 26, 60, -1], [-6, 26, 76, -1], [22, 26, 56, -1], [48, 26, 36, 1]]) {
      model.shell([x, 18, z], size, way, snow, 0xe9dcc8);
    }
  },
  cairo(model) {
    // Courses of stone rather than smooth cones: the steps catch the light.
    const pyramid = (x: number, z: number, base: number, height: number, cap: boolean) => {
      const courses = Math.round(height / 6);
      for (let i = 0; i < courses; i++) {
        const size = base * (1 - i / courses);
        model.box([x, (i + .5) * height / courses, z], [size, height / courses + .2, size], cap && i > courses * .78 ? marble : i % 2 ? sand : stone);
      }
    };
    pyramid(-42, -22, 122, 88, false); pyramid(54, -34, 112, 82, true); pyramid(84, 42, 56, 38, false);
    for (const [x, z] of [[46, 56], [20, 62]]) pyramid(x, z, 24, 15, false);
    // The Sphinx, lying in front of them.
    model.box([-52, 7, 64], [50, 12, 18], sand); model.box([-24, 5, 70], [24, 6, 6], sand); model.box([-24, 5, 58], [24, 6, 6], sand);
    model.oval([-30, 21, 64], [9, 11, 8], stone); model.box([-32, 20, 64], [7, 18, 20], bronze);
  },
  rio(model) {
    // Corcovado first: the figure only reads as Rio when it stands on its peak.
    for (const [x, y, z, radius, height, color] of [[0, 24, 0, 74, 52, forest], [16, 44, -6, 48, 46, leaf], [-22, 30, 10, 42, 40, 0x4c7c40], [0, 66, 0, 27, 46, 0x77806a]]) model.round([x, y, z], radius * .42, radius, height, color, 9, .86);
    model.round([0, 92, 0], 20, 24, 10, stone, 12);
    model.round([0, 104, 0], 10, 14, 18, marble, 8);
    model.round([0, 152, 0], 12, 16, 84, marble, 14, .74);
    for (let fold = -2; fold <= 2; fold++) model.bar([fold * 6, 111, 10], [fold * 4, 178, 9], 3.4, snow);
    model.oval([0, 190, 0], [15, 11, 10], marble);
    for (const side of [-1, 1]) {
      model.bar([side * 8, 190, 0], [side * 58, 189, 0], 17, marble, 11);
      model.bar([side * 12, 182, 1], [side * 48, 180, 1], 9, snow, 6);
      model.oval([side * 63, 189, 0], [8, 4, 5], marble);
    }
    model.round([0, 203, 0], 5, 6, 8, marble, 10);
    model.oval([0, 214, 1], [8.5, 11, 9], marble);
  },
  "san-francisco"(model) {
    const orange = 0xe8593a;
    model.box([0, 34, 0], [300, 6, 24], orange); model.box([0, 38, 0], [300, 2, 20], slate);
    for (const side of [-1, 1]) {
      model.box([side * 82, 10, 0], [26, 22, 44], stone);
      for (const z of [-13, 13]) {
        for (const [y, width, height] of [[50, 13, 80], [112, 11, 46], [152, 9, 36]]) model.box([side * 82, y, z], [width, height, width], orange);
        model.box([side * 82, 172, z], [11, 5, 11], vermilion);
      }
      for (const y of [58, 92, 128, 164]) model.box([side * 82, y, 0], [8, 9, 27], orange);
      model.bar([side * 82, 10, -13], [side * 82, 30, 13], 5, orange); model.bar([side * 82, 10, 13], [side * 82, 30, -13], 5, orange);
      model.round([side * 158, 14, 0], 22, 40, 44, leaf, 8); model.round([side * 168, 10, 12], 14, 30, 30, forest, 7);
    }
    const cable = (x: number) => Math.abs(x) <= 82 ? 46 + 124 * (x / 82) ** 2 : 170 - (Math.abs(x) - 82) * 1.95;
    for (const z of [-13, 13]) {
      for (let x = -148; x < 148; x += 8) model.bar([x, cable(x), z], [x + 8, cable(x + 8), z], 3.6, orange);
      for (let x = -140; x <= 140; x += 10) if (Math.abs(Math.abs(x) - 82) > 4) model.bar([x, 37, z], [x, cable(x), z], 1.2, orange);
    }
  },
  singapore(model) {
    for (const [x, z] of [[-62, -8], [0, 0], [62, -8]]) {
      // Each tower is a pair of slabs leaning together.
      for (const side of [-1, 1]) model.bar([x, 0, z + side * 17], [x, 158, z + side * 7], 29, side > 0 ? glass : steel, 27);
      for (let y = 14; y < 156; y += 12) model.box([x, y, z], [30.5, 2, 62 - y * .16], snow);
    }
    model.panel([[-112, -14], [-70, -22], [0, -19], [78, -20], [118, -2], [78, 14], [0, 18], [-70, 12]], 9, marble, shape => shape.rotateX(Math.PI / 2).translate(0, 165, 2), 2);
    model.box([-6, 172, 0], [150, 3, 18], leaf); model.box([38, 173, 10], [92, 2.5, 6], glass);
    for (let x = -84; x < 90; x += 17) model.oval([x, 177, -4], [6, 5, 5], forest, 8);
    model.box([0, 3, 4], [196, 8, 66], stone);
  },
  bucharest(model) {
    model.round([0, 8, 0], 66, 70, 16, stone, 28);
    model.round([0, 42, 0], 56, 56, 56, marble, 28);
    for (const theta of around(18)) model.round([Math.cos(theta) * 57, 42, Math.sin(theta) * 57], 2.6, 3, 52, stone, 8);
    model.round([0, 73, 0], 60, 60, 7, stone, 28);
    model.oval([0, 78, 0], [51, 43, 51], slate, 28);
    for (const theta of around(12)) {
      model.round([Math.cos(theta) * 50, 83, Math.sin(theta) * 50], 6, 6, 12, marble, 10);
      const rib = (t: number): Point => [Math.cos(theta) * 52 * Math.cos(t), 78 + 44 * Math.sin(t), Math.sin(theta) * 52 * Math.cos(t)];
      for (let i = 0; i < 4; i++) model.bar(rib(.15 + i * .34), rib(.15 + (i + 1) * .34), 2.4, bronze);
    }
    model.round([0, 126, 0], 8, 10, 14, marble, 12); model.oval([0, 135, 0], [8, 7, 8], slate); model.rod([0, 140, 0], [0, 158, 0], 1.6, bronze, 6, .4);
    model.box([0, 7, 64], [96, 14, 42], stone);
    for (const x of [-38, -23, -8, 8, 23, 38]) { model.round([x, 37, 76], 3.6, 4.2, 48, marble, 12); model.box([x, 62, 76], [9, 4, 9], marble); }
    model.box([0, 67, 68], [94, 7, 32], stone);
    model.panel([[-49, 0], [0, 22], [49, 0]], 32, marble, shape => shape.translate(0, 70, 68));
  },
  lisbon(model) {
    model.panel([[-64, 40], [-64, -28], [30, -28], [64, 6], [30, 40]], 26, stone, shape => shape.rotateX(-Math.PI / 2).translate(0, 13, 8));
    for (let x = -56; x <= 24; x += 13) for (const z of [-32, 48]) model.box([x, 31, z * .82 + 1], [7, 10, 5], marble);
    for (const [x, z] of [[-58, -24], [-58, 36], [30, -24], [30, 36]]) { model.round([x, 30, z], 6, 6, 22, marble, 10); model.oval([x, 42, z], [6.5, 6, 6.5], stone); }
    model.box([-34, 74, 4], [54, 104, 54], marble);
    for (const y of [52, 88, 114]) model.box([-34, y, 4], [58, 4, 58], stone);
    for (let k = -1; k <= 1; k++) { model.arch([-34 + k * 16, 92, 32], 13, 19, 2.6, 4, 0, sand); model.box([-34 + k * 16, 66, 32], [5, 10, 2], ink); }
    model.box([-34, 88, 36], [44, 5, 12], marble);
    for (const [x, z] of corners) { model.round([-34 + x * 27, 122, 4 + z * 27], 6.5, 6, 26, marble, 10); model.oval([-34 + x * 27, 136, 4 + z * 27], [7, 8, 7], sand); }
    for (const offset of [-16, 0, 16]) for (const side of [-1, 1]) { model.box([-34 + offset, 121, 4 + side * 26], [9, 12, 4], stone); model.box([-34 + side * 26, 121, 4 + offset], [4, 12, 9], stone); }
    model.box([-34, 138, 4], [34, 34, 34], marble);
    for (const [x, z] of corners) { model.round([-34 + x * 16, 158, 4 + z * 16], 3.4, 3.4, 14, marble, 8); model.round([-34 + x * 16, 169, 4 + z * 16], 0, 4, 9, sand, 8); }
  },
  chengdu(model) {
    const fur = 0xfbf8f2;
    model.round([0, 3, 0], 74, 80, 8, leaf, 18);
    model.oval([0, 52, 0], [46, 47, 40], fur, 24); model.oval([0, 74, 2], [44, 24, 38], ink, 24); model.oval([0, 119, 6], [42, 37, 36], fur, 24);
    for (const side of [-1, 1]) {
      model.oval([side * 31, 149, 2], [14, 14, 9], ink); model.oval([side * 16, 122, 37], [10, 13, 6], ink); model.oval([side * 14, 124, 42.5], [3.4, 3.8, 2.4], snow, 10);
      model.rod([side * 38, 80, 10], [side * 16, 62, 44], 14, ink, 12, 11); model.oval([side * 14, 61, 46], [12, 11, 10], ink);
      model.oval([side * 36, 20, 30], [20, 17, 28], ink, 18); model.oval([side * 38, 22, 57], [12, 13, 4], 0x8c8490, 14);
    }
    model.oval([0, 108, 42], [9, 6, 5], ink); model.rod([-6, 40, 54], [24, 116, 46], 4, leaf, 8);
    for (const [x, y, turn] of [[30, 118, .5], [16, 124, -.4], [34, 104, .2]]) model.box([x, y, 46], [24, 2.6, 8], forest, turn);
    for (const [x, z, height] of [[-62, -30, 120], [-52, -46, 150], [60, -36, 134], [48, -52, 104]]) {
      for (let y = 6; y < height; y += 20) { model.round([x, y + 9, z], 4, 4.4, 18, leaf, 8); model.round([x, y + 19, z], 5, 5, 2, forest, 8); }
      for (const spin of [0, 1.3, 2.4]) model.box([x, height - 4, z], [38, 2, 8], forest, spin);
    }
  },
  cusco(model) {
    for (let terrace = 0; terrace < 6; terrace++) {
      const width = 178 - terrace * 19, depth = 118 - terrace * 14;
      model.box([0, 8 + terrace * 10, -terrace * 5], [width, 14, depth], 0x9c9078); model.box([0, 15.4 + terrace * 10, -terrace * 5], [width - 3, 2.4, depth - 3], leaf);
    }
    // Huayna Picchu behind the ruins.
    for (const [x, y, z, top, base, height, color] of [[-22, 96, -54, 5, 40, 128, forest], [4, 74, -56, 8, 34, 84, 0x4f7d42], [44, 66, -48, 6, 32, 66, forest], [-58, 58, -42, 6, 28, 52, 0x4f7d42]]) model.round([x, y, z], top, base, height, color, 7, .8);
    for (const [x, z, y] of [[-34, 2, 72], [-8, 6, 72], [18, -2, 72], [42, 6, 70], [-54, 22, 58], [58, 24, 48], [4, 34, 50]]) {
      model.box([x, y, z], [19, 13, 13], stone); model.box([x, y - 2, z + 6.7], [4, 8, 1], ink);
      for (const side of [-1, 1]) model.panel([[-7, 0], [0, 10], [7, 0]], 2.4, stone, shape => shape.rotateY(Math.PI / 2).translate(x + side * 8.6, y + 6, z));
    }
  },
  "cape-town"(model) {
    for (const [y, top, base, height, color] of [[12, 92, 116, 26, leaf], [34, 78, 92, 24, forest]]) model.round([0, y, 0], top, base, height, color, 12, .62);
    // The flat top, cut into buttresses, with its cloth of cloud.
    for (let k = 0; k < 11; k++) model.box([-75 + k * 15, 66 + (k % 3) * 1.5, -4 + (k % 2) * 4], [16, 56, 66 + (k * 7) % 9], k % 2 ? 0x9a8f80 : 0x877d70, .03 * (k % 3));
    model.box([0, 95, -4], [168, 4, 64], 0x8d9a68);
    model.round([-112, 34, 14], 4, 30, 78, 0x8f8473, 8); model.round([112, 28, 18], 15, 34, 52, leaf, 9);
    for (const [x, y, z, size] of [[-58, 102, 4, 24], [-26, 104, 8, 30], [12, 103, 6, 32], [48, 102, 10, 26], [70, 96, 20, 18], [-8, 94, 32, 20], [30, 92, 32, 17]]) model.oval([x, y, z], [size, 6.5, 14], snow);
  },
  auckland(model) {
    model.round([0, 8, 0], 38, 42, 16, slate, 20); model.round([0, 18, 0], 30, 33, 8, steel, 20);
    for (const theta of around(8)) model.bar([Math.cos(theta) * 26, 14, Math.sin(theta) * 26], [Math.cos(theta) * 9, 62, Math.sin(theta) * 9], 6, marble, 4);
    model.round([0, 104, 0], 8.5, 11, 172, marble, 18); model.round([0, 187, 0], 24, 11, 18, steel, 24);
    for (const [y, radius, height, color] of [[199, 29, 8, snow], [206, 30, 7, glass], [213, 29, 6, snow], [220, 25, 7, glass], [227, 22, 6, snow]]) model.round([0, y, 0], radius, radius, height, color, 24);
    model.round([0, 236, 0], 9, 18, 12, steel, 20); model.round([0, 258, 0], 6, 7, 34, snow, 12);
    for (const [y, radius] of [[272, 10], [286, 8]]) model.round([0, y, 0], radius, radius, 4, vermilion, 16);
    model.rod([0, 274, 0], [0, 340, 0], 3.4, snow, 8, .8);
  },
  "port-lockroy"(model) {
    model.round([0, 5, 0], 106, 116, 14, snow, 11, .72); model.round([-62, 12, -22], 26, 40, 16, snow, 8, .8);
    model.box([0, 34, 0], [116, 42, 52], ink);
    for (let y = 18; y < 54; y += 7) model.box([0, y, 0], [117.4, 1.2, 53.4], 0x475066);
    model.panel([[-33, 0], [0, 27], [33, 0], [33, 4], [0, 31], [-33, 4]], 124, vermilion, shape => shape.rotateY(Math.PI / 2).translate(0, 53, 0));
    model.panel([[-27, 0], [0, 23], [27, 0]], 115, ink, shape => shape.rotateY(Math.PI / 2).translate(0, 54, 0));
    model.box([24, 30, 27], [17, 34, 3], vermilion);
    for (const x of [-42, -16, 46]) { model.box([x, 38, 27], [17, 17, 3], vermilion); model.box([x, 38, 28.4], [12, 12, 2], glass); }
    model.round([-30, 80, -6], 4, 4, 20, slate, 8); model.rod([72, 8, 20], [72, 108, 20], 1.8, marble, 6); model.box([86, 99, 20], [28, 16, 1.6], 0x2b4fa0);
  },
  mcmurdo(model) {
    for (const [x, y, z, top, base, height, color] of [[0, 18, 0, 70, 108, 38, snow], [-4, 52, -4, 40, 74, 44, 0x8a7d78], [-4, 84, -6, 17, 42, 34, 0xa39389], [52, 34, 10, 18, 50, 40, 0x8a7d78], [-58, 32, 12, 14, 46, 30, snow]]) model.round([x, y, z], top, base, height, color, 8, .8);
    // The cross on Observation Hill, and huts at its foot.
    model.box([-4, 124, -6], [5, 52, 5], iron); model.box([-4, 136, -6], [27, 5, 5], iron);
    for (const [x, z, color] of [[-34, 62, vermilion], [-4, 68, slate], [26, 62, bronze], [54, 52, vermilion]]) { model.box([x, 20, z], [23, 16, 14], color); model.box([x, 29, z], [25, 3, 16], snow); }
  },
};

/** Earth radii per model unit. They are far larger than life, but Europe is crowded, so its towers stay slim. */
const sizes: Record<Slug, number> = {
  paris: .00072, london: .00062, rome: .00064, lisbon: .00078, bucharest: .00066, "new-york": .00088, tokyo: .0008, dubai: .00082, singapore: .0008, sydney: .00092,
  chengdu: .0009, "san-francisco": .00082, rio: .001, cusco: .0008, cairo: .00078, "cape-town": .0007, auckland: .0007, "port-lockroy": .0008, mcmurdo: .0008,
};

export function landmarkGeometry(slug: Slug) {
  const model = new Model();
  models[slug](model);
  return model.geometry(sizes[slug], .3);
}
