/**
 * Builds the home page globe's textures. Run from apps/web:
 *   node scripts/build-globe-textures.mjs <equirectangular-earth-image>
 * The source is NASA's Blue Marble Next Generation mosaic (public domain, https://svs.gsfc.nasa.gov/2915). The 4096 px copy
 * used here is in git history: `git show c0b6ad7^:apps/web/public/earth-detail.webp > earth.webp`.
 * The clouds are generated noise, not a real weather photograph.
 */
import sharp from "sharp";

const source = process.argv[2];
if (!source) throw new Error("Pass the path of an equirectangular Earth image.");
const out = new URL("../public/globe/", import.meta.url);
const file = name => decodeURIComponent(new URL(name, out).pathname).replace(/^\/([A-Z]:)/i, "$1");
const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

async function earth() {
  const width = 4096, height = 2048;
  const { data } = await sharp(source).resize(width, height).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const water = Buffer.alloc(width * height);
  for (let i = 0; i < water.length; i++) {
    const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
    // Every sea and lake in the source has almost no red, shallow teal ones included; the darkest forest has plenty.
    water[i] = 255 * (1 - smooth(9, 19, r)) * (1 - smooth(60, 110, Math.max(g, b)));
  }
  // Blurring the mask at two sizes gives a distance to the coast: the shelf is lighter than the deep ocean.
  const blur = async sigma => (await sharp(water, { raw: { width, height, channels: 1 } }).blur(sigma).extractChannel(0).raw().toBuffer());
  const [near, far] = [await blur(5), await blur(34)];
  const deep = [7, 38, 92], open = [13, 70, 138], shelf = [44, 140, 182];
  const result = Buffer.alloc(data.length);
  for (let i = 0; i < water.length; i++) {
    const latitude = Math.abs(0.5 - Math.floor(i / width) / height) * 2;
    const sea = water[i] / 255, coast = 1 - near[i] / 255, basin = 1 - far[i] / 255;
    const pixel = [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
    const light = pixel[0] * .2126 + pixel[1] * .7152 + pixel[2] * .0722;
    for (let c = 0; c < 3; c++) {
      let ocean = mix(deep[c], open[c], clamp(basin * 2.4 + (1 - latitude) * .28));
      ocean = mix(ocean, shelf[c], smooth(.06, .6, coast) * .8);
      // Land: lifted out of the satellite's dark exposure, with more colour between forest, steppe and desert.
      const vivid = clamp((light + (pixel[c] - light) * 1.28) / 255);
      const land = 255 * Math.pow(vivid, .74) * 1.02 + [3, 5, 0][c];
      result[i * 3 + c] = clamp(mix(land, ocean, sea), 0, 255);
    }
  }
  const image = sharp(result, { raw: { width, height, channels: 3 } });
  await image.clone().webp({ quality: 74, effort: 6 }).toFile(file("earth-4k.webp"));
  await image.clone().resize(2048, 1024, { kernel: "lanczos3" }).webp({ quality: 76, effort: 6 }).toFile(file("earth-2k.webp"));
}

// Three-dimensional value noise sampled on the sphere, so the clouds have no seam and no stretched poles.
const hash = (x, y, z) => { let h = (x * 374761393 + y * 668265263 + z * 1274126177) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
function noise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const ease = t => t * t * t * (t * (t * 6 - 15) + 10);
  const u = ease(x - xi), v = ease(y - yi), w = ease(z - zi);
  const row = (dy, dz) => mix(hash(xi, yi + dy, zi + dz), hash(xi + 1, yi + dy, zi + dz), u);
  return mix(mix(row(0, 0), row(1, 0), v), mix(row(0, 1), row(1, 1), v), w);
}
function fbm(x, y, z, octaves) {
  let sum = 0, amplitude = .5, total = 0;
  for (let i = 0; i < octaves; i++) { sum += noise(x, y, z) * amplitude; total += amplitude; amplitude *= .54; x = x * 2.03 + 7.1; y = y * 2.03 + 3.7; z = z * 2.03 + 11.3; }
  return sum / total;
}

async function clouds() {
  const width = 2048, height = 1024;
  const result = Buffer.alloc(width * height);
  for (let j = 0; j < height; j++) {
    const lat = (0.5 - (j + .5) / height) * Math.PI;
    for (let i = 0; i < width; i++) {
      const lon = (i + .5) / width * Math.PI * 2;
      const x = Math.cos(lat) * Math.cos(lon), y = Math.sin(lat), z = Math.cos(lat) * Math.sin(lon);
      // Wind: weather is drawn out along the parallels and folded by a slower field.
      const wx = fbm(x * 2.1 + 5, y * 3.6, z * 2.1, 4) - .5, wy = fbm(x * 2.1, y * 3.6 + 9, z * 2.1, 4) - .5, wz = fbm(x * 2.1, y * 3.6, z * 2.1 + 4, 4) - .5;
      const body = fbm(x * 2.5 + wx * 3.1, y * 5.4 + wy * 2.2, z * 2.5 + wz * 3.1, 7);
      const wisps = fbm(x * 9 + wx * 8, y * 17 + wy * 6, z * 9 + wz * 8, 5);
      // More cloud near the equator and the two storm belts, less over the dry subtropics.
      const degrees = Math.abs(lat) * 180 / Math.PI;
      const belt = .055 * Math.exp(-((degrees - 4) ** 2) / 60) + .085 * Math.exp(-((degrees - 54) ** 2) / 260) - .05 * Math.exp(-((degrees - 25) ** 2) / 110);
      result[j * width + i] = 255 * Math.pow(smooth(.52, .8, body * .8 + wisps * .2 + belt), 1.15);
    }
  }
  const image = sharp(result, { raw: { width, height, channels: 1 } });
  await image.clone().webp({ quality: 60, effort: 6 }).toFile(file("clouds-2k.webp"));
  await image.clone().resize(1024, 512).webp({ quality: 60, effort: 6 }).toFile(file("clouds-1k.webp"));
}

await earth();
await clouds();
