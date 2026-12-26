// A player character: a round-bodied kid in a helmet and goggles with a paint tank on
// their back. The body is the hit capsule itself (same radius and height), so what
// you see is what a ball hits. Paint taken climbs the body from the feet, which
// doubles as the opponent's health bar.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Combatant, WeaponId } from '@splat/shared';

const INK = 0x241c3d;
const CREAM = 0xfff1d6;
const HEIGHT = 72;
const RADIUS = 16;

function tint(g: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return g;
}

/** Faces -Z, feet at the origin. */
function bodyGeometry(color: THREE.Color): THREE.BufferGeometry {
  const body = tint(new THREE.CapsuleGeometry(RADIUS, HEIGHT - RADIUS * 2, 8, 22).translate(0, HEIGHT / 2, 0), color);
  // helmet above the brow, trousers below the belt
  const pos = body.getAttribute('position');
  const col = body.getAttribute('color') as THREE.BufferAttribute;
  const helmet = new THREE.Color(CREAM);
  const pants = color.clone().multiplyScalar(0.42);
  for (let t = 0; t < pos.count; t += 3) {
    const y = (pos.getY(t) + pos.getY(t + 1) + pos.getY(t + 2)) / 3;
    const c = y > 57 ? helmet : y < 15 ? pants : null;
    if (c) for (let k = 0; k < 3; k++) col.setXYZ(t + k, c.r, c.g, c.b);
  }
  const dark = color.clone().multiplyScalar(0.6);
  return merge([
    body,
    tint(new THREE.BoxGeometry(27, 11, 9).translate(0, 50, -11.5), INK), // goggles
    tint(new THREE.BoxGeometry(22, 6.5, 2).translate(0, 50.5, -16), 0x9fe8ff),
    tint(new THREE.BoxGeometry(6, 2, 1).translate(-5, 52, -17), 0xffffff),
    tint(new THREE.TorusGeometry(16.3, 1.6, 6, 22).rotateX(Math.PI / 2).translate(0, 57, 0), dark), // helmet rim
    tint(new THREE.CylinderGeometry(6.5, 6.5, 22, 12).translate(0, 34, 17), dark), // paint tank
    tint(new THREE.SphereGeometry(6.5, 12, 8).translate(0, 45, 17), CREAM),
    tint(new THREE.SphereGeometry(4.6, 10, 8).translate(15, 29, -9), CREAM), // hands
    tint(new THREE.SphereGeometry(4.6, 10, 8).translate(7, 28, -19), CREAM),
  ]);
}

function markerGeometry(weapon: WeaponId, color: THREE.Color): THREE.BufferGeometry {
  const len = weapon === 'splatter' ? 20 : weapon === 'lobber' ? 13 : 16;
  const r = weapon === 'splatter' ? 1.5 : weapon === 'lobber' ? 3.2 : 2.3;
  return merge([
    tint(new THREE.BoxGeometry(5, 6, 15).translate(0, 0, -2), INK),
    tint(new THREE.CylinderGeometry(r, r, len, 10).rotateX(Math.PI / 2).translate(0, 1, -9 - len / 2), CREAM),
    tint(new THREE.SphereGeometry(5, 12, 8).translate(0, 7, -1), color),
    tint(new THREE.BoxGeometry(3, 7, 4).translate(0, -5, 2), INK),
  ]);
}

const FOOT = (): THREE.BufferGeometry => tint(new THREE.SphereGeometry(6, 10, 6).scale(1, 0.7, 1.45).translate(0, 3.5, -3), INK);

function sprite(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, seeThrough = false): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Sprite(new THREE.SpriteMaterial({ map, depthWrite: false, depthTest: !seeThrough }));
}

function nameplate(name: string, hex: string): THREE.Sprite {
  const s = sprite(256, 64, (g) => {
    g.font = '700 40px "Rubik Variable", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 11;
    g.strokeStyle = '#241c3d';
    g.strokeText(name, 128, 34);
    g.fillStyle = hex;
    g.fillText(name, 128, 34);
  });
  s.scale.set(56, 14, 1);
  return s;
}

function bookSprite(): THREE.Sprite {
  const s = sprite(128, 128, (g) => {
    g.fillStyle = '#241c3d';
    g.beginPath();
    g.roundRect(8, 26, 112, 80, 14);
    g.fill();
    g.fillStyle = '#fff1d6';
    g.fillRect(18, 36, 43, 58);
    g.fillRect(67, 36, 43, 58);
    g.fillStyle = '#b9a98c';
    for (let i = 0; i < 4; i++) {
      g.fillRect(25, 46 + i * 11, 29, 4);
      g.fillRect(74, 46 + i * 11, 29, 4);
    }
  });
  s.scale.set(24, 24, 1);
  return s;
}

function pingSprite(hex: string): THREE.Sprite {
  const s = sprite(
    64,
    64,
    (g) => {
      g.translate(32, 32);
      g.rotate(Math.PI / 4);
      g.fillStyle = '#241c3d';
      g.fillRect(-19, -19, 38, 38);
      g.fillStyle = hex;
      g.fillRect(-13, -13, 26, 26);
    },
    true,
  );
  s.renderOrder = 900;
  return s;
}

interface BodyUniforms {
  uPaint: { value: THREE.Color };
  uFill: { value: number };
}

/** Lambert, with paint of another color covering everything below a wobbly line. */
function bodyMaterial(u: BodyUniforms): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x000000 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBody = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBody;\nuniform vec3 uPaint;\nuniform float uFill;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float a = atan(vBody.x, vBody.z);
        float line = uFill * 76.0 + (sin(a * 3.0) * 2.6 + sin(a * 7.0 + 1.3) * 1.7) * step(0.001, uFill);
        diffuseColor.rgb = mix(diffuseColor.rgb, uPaint, step(vBody.y, line) * step(0.001, uFill));`,
      );
  };
  return mat;
}

const shadowGeo = new THREE.CircleGeometry(17, 20).rotateX(-Math.PI / 2);
const shadowMat = new THREE.MeshBasicMaterial({ color: 0x1b1530, transparent: true, opacity: 0.3, depthWrite: false });

export class Avatar {
  readonly root = new THREE.Group();
  private readonly spin = new THREE.Group();
  private readonly feet: THREE.Mesh[] = [];
  private readonly gun: THREE.Mesh;
  private readonly name: THREE.Sprite;
  private readonly book = bookSprite();
  private readonly ping: THREE.Sprite;
  private readonly shadow = new THREE.Mesh(shadowGeo, shadowMat);
  private readonly uniforms: BodyUniforms = { uPaint: { value: new THREE.Color() }, uFill: { value: 0 } };
  private readonly mat: THREE.MeshLambertMaterial;
  private readonly gunMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  private stride = 0;
  private flash = 0;
  private kick = 0;
  private squash = 1;
  private lowered = 1;
  private yaw = 0;

  constructor(readonly who: Combatant, hex: string, color: THREE.Color) {
    this.mat = bodyMaterial(this.uniforms);
    const body = new THREE.Mesh(bodyGeometry(color), this.mat);
    body.castShadow = true;
    this.gun = new THREE.Mesh(markerGeometry(who.brain?.weapon ?? 'splatter', color), this.gunMat);
    this.gun.position.set(11, 31, -12);
    this.spin.add(body, this.gun);
    for (const x of [-8, 8]) {
      const f = new THREE.Mesh(FOOT(), this.gunMat);
      f.position.x = x;
      this.feet.push(f);
      this.spin.add(f);
    }
    this.name = nameplate(who.name, hex);
    this.ping = pingSprite(hex);
    this.ping.visible = this.book.visible = false;
    this.shadow.position.y = 0.6;
    this.shadow.renderOrder = 4;
    this.root.add(this.spin, this.name, this.book, this.ping, this.shadow);
  }

  onHit(paint: THREE.Color): void {
    this.flash = 1;
    this.uniforms.uPaint.value.copy(paint);
  }

  onShot(): void {
    this.kick = 1;
  }

  /** `showName`: teammates always, opponents only up close. */
  render(alpha: number, dt: number, time: number, camera: THREE.Vector3, showName: boolean, radar: boolean): void {
    const c = this.who;
    // pop in on respawn, collapse into a puddle when splatted
    this.squash += ((c.alive ? 1 : 0) - this.squash) * (1 - Math.exp(-dt * (c.alive ? 12 : 22)));
    this.root.visible = this.squash > 0.03;
    if (!this.root.visible) return;

    const a = c.prev.pos;
    const b = c.state.pos;
    const x = a.x + (b.x - a.x) * alpha;
    const y = a.y + (b.y - a.y) * alpha + c.state.stepOffset;
    const z = a.z + (b.z - a.z) * alpha;
    this.root.position.set(x, y, z);
    let dy = (c.yaw - this.yaw) % (Math.PI * 2);
    if (dy > Math.PI) dy -= Math.PI * 2;
    if (dy < -Math.PI) dy += Math.PI * 2;
    this.yaw += dy * (1 - Math.exp(-dt * 20));
    this.spin.rotation.y = this.yaw;

    const speed = Math.hypot(c.state.vel.x, c.state.vel.z);
    const run = Math.min(1, speed / 250);
    this.stride += speed * dt * 0.062;
    const air = c.state.onGround ? 0 : 1;
    this.feet.forEach((f, i) => {
      const ph = this.stride + i * Math.PI;
      f.position.z = Math.sin(ph) * 11 * run * (1 - air);
      f.position.y = Math.max(0, Math.cos(ph)) * 6 * run * (1 - air) - air * 3;
    });
    this.lowered += ((c.state.ducked ? 0.5 : 1) - this.lowered) * (1 - Math.exp(-dt * 18));
    const bob = 1 + Math.abs(Math.sin(this.stride)) * 0.035 * run;
    const wide = 1 + (1 - this.squash) * 1.6;
    this.spin.scale.set(wide, this.lowered * this.squash * bob, wide);

    this.kick *= Math.exp(-dt * 16);
    this.gun.rotation.x = c.pitch + this.kick * 0.25;
    this.gun.position.z = -12 + this.kick * 4;
    this.gun.visible = !c.studying;

    this.flash = Math.max(0, this.flash - dt * 7);
    const guard = c.protect > 0 || c.shield > 0 ? 0.18 + 0.14 * Math.sin(time * 9) : 0;
    this.mat.emissive.setScalar(Math.min(0.8, this.flash * 0.6 + guard));
    const fill = c.meter.paint / 100;
    this.uniforms.uFill.value += (fill - this.uniforms.uFill.value) * (1 - Math.exp(-dt * 14));
    if (fill === 0 && this.uniforms.uFill.value < 0.01) this.uniforms.uFill.value = 0;

    const top = HEIGHT * this.lowered + 14;
    const dist = Math.hypot(camera.x - x, camera.y - y, camera.z - z);
    this.name.position.y = top;
    this.name.visible = showName && c.alive;
    const k = Math.max(1, dist / 700); // stay readable far away
    this.name.scale.set(56 * k, 14 * k, 1);
    this.book.visible = c.studying && c.alive;
    this.book.position.y = top + 20 + Math.sin(time * 3) * 2;
    this.ping.visible = radar && c.alive;
    this.ping.position.y = top + 6;
    const ps = Math.max(12, dist * 0.028);
    this.ping.scale.set(ps, ps, 1);
  }

  dispose(): void {
    this.root.removeFromParent();
    this.spin.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const s of [this.name, this.book, this.ping]) {
      s.material.map?.dispose();
      s.material.dispose();
    }
    this.mat.dispose();
    this.gunMat.dispose();
  }
}
