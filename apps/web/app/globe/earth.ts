import * as THREE from "three";

export type Quality = { texture: string; clouds: string | null; segments: number; stars: number };

/** Light comes from the upper left in front of the globe and stays there while the Earth turns under it. */
export const sunDirection = new THREE.Vector3(-.62, .6, .62).normalize();

function surface(map: THREE.Texture, clouds: THREE.Texture | null, cloudTurn: { value: number }) {
  // The red channel doubles as a relief map: the sea has none, and deserts and snow stand above forest.
  const material = new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 1.6, roughness: 1 });
  material.onBeforeCompile = shader => {
    shader.uniforms.sun = { value: sunDirection };
    if (clouds) { shader.uniforms.cloudMap = { value: clouds }; shader.uniforms.cloudTurn = cloudTurn; }
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        uniform vec3 sun; float sea;
        ${clouds ? "uniform sampler2D cloudMap; uniform float cloudTurn;" : ""}`)
      .replace("#include <map_fragment>", `#include <map_fragment>
        sea = smoothstep(.04, .16, diffuseColor.b - diffuseColor.r) * (1. - smoothstep(.3, .6, diffuseColor.r));
        ${clouds ? "diffuseColor.rgb *= 1. - .42 * texture2D(cloudMap, vMapUv + vec2(cloudTurn + .004, .005)).r;" : ""}`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(.96, .46, sea);")
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
        // Warm light on blue water turns mauve; the sea answers with its own colour.
        reflectedLight.directSpecular *= mix(vec3(1.), vec3(.5, .85, 1.2), sea);`)
      .replace("#include <opaque_fragment>", `
        // Air between the eye and the ground: thickest at the edge, bright on the day side.
        vec3 eye = normalize(vViewPosition);
        float edge = pow(1. - clamp(dot(normalize(vNormal), eye), 0., 1.), 3.2);
        float day = smoothstep(-.35, .75, dot(normalize(vNormal), normalize((viewMatrix * vec4(sun, 0.)).xyz)));
        outgoingLight += edge * mix(vec3(.05, .07, .26), vec3(.16, .56, .95), day) * .85;
        outgoingLight = mix(outgoingLight, outgoingLight * vec3(.5, .68, 1.12), (1. - day) * .55);
        #include <opaque_fragment>`);
  };
  return material;
}

/** A halo computed from how close each line of sight passes to the planet, so it fades evenly at any camera distance. */
function atmosphere() {
  const material = new THREE.ShaderMaterial({
    uniforms: { sun: { value: sunDirection } },
    vertexShader: "varying vec3 place; void main() { vec4 p = modelMatrix * vec4(position, 1.); place = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }",
    fragmentShader: `uniform vec3 sun; varying vec3 place;
      void main() {
        vec3 ray = normalize(place - cameraPosition);
        vec3 nearest = cameraPosition + ray * max(0., -dot(cameraPosition, ray));
        float height = max(0., length(nearest) - 1.);
        float day = smoothstep(-.75, .8, dot(normalize(nearest), sun));
        float glow = exp(-height * 34.) * .75 + exp(-height * 10.) * .24;
        glow *= 1. - smoothstep(.15, .235, height);
        vec3 tint = mix(vec3(.38, .34, .98), vec3(.28, .74, 1.), day);
        gl_FragColor = vec4(tint, glow * mix(.22, 1., day));
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(1.24, 64, 40), material);
}

function weather(map: THREE.Texture, segments: number) {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, alphaMap: map, transparent: true, opacity: .82, roughness: 1, depthWrite: false });
  return new THREE.Mesh(new THREE.SphereGeometry(1.011, segments, Math.round(segments * .6)), material);
}

function starfield(count: number) {
  const positions = new Float32Array(count * 3), shades = new Float32Array(count * 3);
  // A fixed sequence instead of Math.random: the sky is the same on every visit and in every screenshot.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    const z = random() * 2 - 1, angle = random() * Math.PI * 2, ring = Math.sqrt(1 - z * z), light = .12 + random() ** 5 * .8;
    positions.set([ring * Math.cos(angle) * 40, z * 40, ring * Math.sin(angle) * 40], i * 3);
    shades.set([light * .82, light * .93, light], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(shades, 3));
  return new THREE.Points(geometry, new THREE.PointsMaterial({
    size: 1.7, sizeAttenuation: false, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
}

/** Decodes off the main thread, so a 4096 px map does not freeze the page while it loads. */
async function texture(url: string, color: boolean, anisotropy: number, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Could not load ${url}`);
  const bitmap = await createImageBitmap(await response.blob(), { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const result = new THREE.Texture(bitmap);
  result.flipY = false;
  result.wrapS = THREE.RepeatWrapping;
  if (color) result.colorSpace = THREE.SRGBColorSpace;
  result.anisotropy = anisotropy;
  result.needsUpdate = true;
  return result;
}

export async function createEarth(quality: Quality, anisotropy: number, signal: AbortSignal) {
  const [map, cloudMap] = await Promise.all([
    texture(quality.texture, true, anisotropy, signal),
    quality.clouds ? texture(quality.clouds, false, 2, signal) : null,
  ]);
  const cloudTurn = { value: 0 };
  const ground = new THREE.Mesh(new THREE.SphereGeometry(1, quality.segments, Math.round(quality.segments * .6)), surface(map, cloudMap, cloudTurn));
  ground.receiveShadow = true;
  const clouds = cloudMap ? weather(cloudMap, quality.segments) : null;
  return {
    ground, clouds, halo: atmosphere(), stars: starfield(quality.stars),
    drift(seconds: number) {
      // Starts where the opening view has clear skies over Europe.
      cloudTurn.value = (.37 - seconds * .00022) % 1;
      if (clouds) clouds.rotation.y = -cloudTurn.value * Math.PI * 2;
    },
    dispose() {
      for (const item of [map, cloudMap]) { (item?.image as ImageBitmap | undefined)?.close(); item?.dispose(); }
    },
  };
}
