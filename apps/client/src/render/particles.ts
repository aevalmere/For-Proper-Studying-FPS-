// Paint droplets: one instanced mesh with simple ballistic motion, for splashes where
// balls land and the big burst when someone is splatted. Purely visual.

import * as THREE from 'three';
import type { Vec3 } from '@splat/shared';

const MAX = 360;
const GRAVITY = 900;
const STRIDE = 9; // pos, vel, size, age, life
const m = new THREE.Matrix4();
const q = new THREE.Quaternion();
const p = new THREE.Vector3();
const s = new THREE.Vector3();

export class Droplets {
  readonly mesh: THREE.InstancedMesh;
  private readonly data = new Float32Array(MAX * STRIDE);
  private cursor = 0;
  private live = 0;
  private readonly geo = new THREE.IcosahedronGeometry(1, 1);
  private readonly mat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  constructor() {
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    m.makeScale(0, 0, 0);
    for (let i = 0; i < MAX; i++) this.mesh.setMatrixAt(i, m);
  }

  burst(at: Vec3, normal: Vec3, color: THREE.Color, count: number, speed: number, size: number): void {
    for (let k = 0; k < count; k++) {
      const i = this.cursor;
      this.cursor = (i + 1) % MAX;
      const o = i * STRIDE;
      const d = this.data;
      const sp = speed * (0.35 + Math.random() * 0.9);
      d[o] = at.x;
      d[o + 1] = at.y;
      d[o + 2] = at.z;
      d[o + 3] = (normal.x * 0.8 + (Math.random() - 0.5) * 1.7) * sp;
      d[o + 4] = (normal.y * 0.8 + (Math.random() - 0.3) * 1.5) * sp;
      d[o + 5] = (normal.z * 0.8 + (Math.random() - 0.5) * 1.7) * sp;
      d[o + 6] = size * (0.5 + Math.random());
      d[o + 7] = 0;
      d[o + 8] = 0.35 + Math.random() * 0.45;
      this.mesh.setColorAt(i, color);
    }
    this.live = 1;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  update(dt: number): void {
    if (!this.live) return;
    let alive = 0;
    const d = this.data;
    for (let i = 0; i < MAX; i++) {
      const o = i * STRIDE;
      const life = d[o + 8]!;
      if (life <= 0) continue;
      const age = (d[o + 7]! += dt);
      d[o + 4]! -= GRAVITY * dt;
      d[o]! += d[o + 3]! * dt;
      d[o + 1]! += d[o + 4]! * dt;
      d[o + 2]! += d[o + 5]! * dt;
      const done = age >= life || d[o + 1]! < 0;
      const k = done ? 0 : d[o + 6]! * (1 - (age / life) * (age / life));
      if (done) d[o + 8] = 0;
      else alive++;
      p.set(d[o]!, d[o + 1]!, d[o + 2]!);
      s.set(k, k, k);
      this.mesh.setMatrixAt(i, m.compose(p, q, s));
    }
    this.live = alive;
    this.mesh.count = alive ? MAX : 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geo.dispose();
    this.mat.dispose();
  }
}
