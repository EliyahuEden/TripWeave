import * as THREE from "three";
import { Model, type Outline } from "./model";

const white = 0xf8fbff, belly = 0xc9d8e8, navy = 0x1c4fa8, aqua = 0x53dbf6, dark = 0x22324a;

/** A twin-engine airliner, nose towards +z and one unit long. */
export function aircraftGeometry() {
  const model = new Model();
  const turned = (profile: Outline, color: number, segments: number, move: [number, number, number] = [0, 0, 0]) => {
    const geometry = new THREE.LatheGeometry(profile.map(([radius, station]) => new THREE.Vector2(radius, station)), segments);
    model.part(geometry.rotateX(Math.PI / 2), color, move);
  };
  turned([[.001, -.5], [.012, -.48], [.03, -.42], [.048, -.33], [.058, -.22], [.06, -.1], [.06, .28], [.056, .36], [.046, .42], [.03, .465], [.012, .492], [.001, .5]], white, 20);
  model.oval([0, -.028, .04], [.05, .04, .3], belly, 14);
  const flat = (points: Outline, thickness: number, color: number, place: (geometry: THREE.BufferGeometry) => void) =>
    model.panel(points, thickness, color, geometry => { geometry.rotateX(Math.PI / 2); place(geometry); });
  for (const side of [-1, 1]) {
    const mirror = (points: Outline) => points.map(([x, z]) => [side * x, z] as [number, number]);
    flat(mirror([[.04, .15], [.13, .085], [.44, -.12], [.455, -.165], [.42, -.165], [.17, -.075], [.04, -.06]]), .014, belly, geometry => geometry.rotateZ(side * .09).translate(0, -.022, 0));
    flat(mirror([[.02, -.34], [.165, -.445], [.17, -.475], [.14, -.478], [.02, -.44]]), .01, belly, geometry => geometry.rotateZ(side * .08).translate(0, .012, 0));
    // Winglets, engines and the window line.
    model.panel([[-.12, 0], [-.168, 0], [-.205, .062], [-.182, .064]], .007, aqua, geometry => geometry.rotateY(-Math.PI / 2).translate(side * .447, .02, 0));
    const engine: [number, number, number] = [side * .165, -.062, .07];
    turned([[.014, -.085], [.026, -.06], [.034, -.02], [.035, .05], [.031, .068]], navy, 14, engine);
    turned([[.031, .064], [.034, .07], [.029, .076], [.026, .07]], white, 14, engine);
    model.part(new THREE.CircleGeometry(.029, 14), dark, [engine[0], engine[1], engine[2] + .067]);
    model.box([engine[0], -.035, .045], [.01, .045, .085], belly);
    model.box([side * .0575, .016, .03], [.006, .009, .6], dark);
  }
  model.panel([[-.28, .04], [-.43, .205], [-.485, .205], [-.455, .02]], .014, navy, geometry => geometry.rotateY(-Math.PI / 2));
  model.panel([[-.365, .13], [-.43, .205], [-.485, .205], [-.474, .13]], .016, aqua, geometry => geometry.rotateY(-Math.PI / 2));
  model.box([0, .034, .425], [.05, .016, .022], dark);
  return model.geometry(1);
}
