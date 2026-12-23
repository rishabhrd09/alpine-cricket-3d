import * as THREE from 'three';
import { GeoBuilder, rgb } from '../src/world/geo.ts';
import { glass, surface, type SurfaceKind } from '../src/world/materials.ts';
import type { LabContext } from './lab.ts';

/** One wall panel, one roof slope and one bevelled block per surface kind. */
export default function surfaces({ engine }: LabContext): void {
  const kinds: [SurfaceKind, string][] = [['weatherboard', '#e9e4d6'], ['boards', '#8a6a4a'], ['timber', '#a07a50'], ['schist', '#9a948a'], ['slate', '#59616b'], ['corrugated', '#7c2f27'], ['plaster', '#e6dcc8'], ['concrete', '#a9a59c'], ['gravel', '#a79e8e'], ['brick', '#9a5138'], ['canvas', '#e8e2d2'], ['metal', '#2f4a3c'], ['flagstone', '#9b978e']];
  const g = new GeoBuilder();
  g.box(0, -0.05, 0, 40, 0.1, 40, { color: rgb('#5d7a3c') });
  engine.scene.add(g.mesh(surface('plain'), 'floor'));
  kinds.forEach(([k, c], i) => {
    const b = new GeoBuilder();
    b.color = rgb(c);
    b.push((i % 7) * 2.6 - 7.8, 0, i < 7 ? 0 : -4.4, 0);
    b.box(0, 1, 0, 2.2, 2, 0.2, { bevel: 0.01 });
    b.quad([-1.1, 2, 0.35], [1.1, 2, 0.35], [1.1, 3, -0.9], [-1.1, 3, -0.9]);
    b.box(0.3, 0.3, 1, 0.6, 0.6, 0.6, { bevel: 0.025, yaw: 0.5 });
    b.cyl(-0.6, 0, 0.8, 1, 0.2, 0.16, 20);
    engine.scene.add(b.mesh(surface(k), k));
  });
  const w = new GeoBuilder();
  w.box(7.8, 1, -4.4, 2.2, 2, 0.1);
  engine.scene.add(w.mesh(glass(), 'glass'));
  void THREE;
}
