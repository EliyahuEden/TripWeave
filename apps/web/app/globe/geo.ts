import * as THREE from "three";

/** Everything in the scene is measured in Earth radii. */
export type Place = { lat: number; lon: number };
const radians = Math.PI / 180;
export const north = new THREE.Vector3(0, 1, 0);

/** The unit vector of a place, matching how three.js wraps an equirectangular texture around a sphere. */
export function toVector({ lat, lon }: Place, target = new THREE.Vector3()) {
  const ring = Math.cos(lat * radians);
  return target.set(ring * Math.cos(lon * radians), Math.sin(lat * radians), -ring * Math.sin(lon * radians));
}

/** Turns the globe so that a place faces the camera (+z), always with north up. */
export function facing({ lat, lon }: Place, target = new THREE.Quaternion()) {
  return target.setFromEuler(new THREE.Euler(lat * radians, -Math.PI / 2 - lon * radians, 0, "XYZ"));
}

/** A frame standing on the surface: x is east, y is up and z is south. */
export function standing(normal: THREE.Vector3, target = new THREE.Quaternion()) {
  const east = new THREE.Vector3().crossVectors(north, normal).normalize();
  return target.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, normal, new THREE.Vector3().crossVectors(east, normal)));
}

/** The shorter way round between two longitudes, so a turn never goes the long way. */
export const turn = (from: number, to: number) => ((to - from + 540) % 360 + 360) % 360 - 180;

/** A step along the great circle between two unit vectors. */
export function greatCircle(from: THREE.Vector3, to: THREE.Vector3, t: number, target: THREE.Vector3) {
  const angle = from.angleTo(to);
  if (angle < 1e-5) return target.copy(from);
  const a = Math.sin((1 - t) * angle) / Math.sin(angle), b = Math.sin(t * angle) / Math.sin(angle);
  return target.set(from.x * a + to.x * b, from.y * a + to.y * b, from.z * a + to.z * b).normalize();
}
