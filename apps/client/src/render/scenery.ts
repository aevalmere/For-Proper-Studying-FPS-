// Dressing that turns the arena brushes into a school courtyard: floor courts, wall
// caps, crate bands, windows, chalkboards and a sky. All of it is paint on existing
// faces, so collision, sight lines and hit volumes are untouched. Two extra draw calls.

import * as THREE from 'three';
import type { MapBrush, MapDef } from '@splat/shared';

const INK = 0x2d3f5e;
const WHITE = 0xfffaf0;
const COURT = 0x5aa899;
const TRACK = 0xcf7358;
const TILE = 0xc7b997;
const GLASS = 0x8fc9e8;
const GLASS_LIT = 0xffe3a0;

function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number): MapBrush {
  return { shape: { kind: 'box', min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } }, color };
}

/** Painted areas, under the team markings. */
export function sceneryBrushes(map: MapDef): MapBrush[] {
  const out: MapBrush[] = [];
  // middle: a sports court with lines
  out.push(box(-1124, -1, -640, 1124, 0, 640, COURT));
  const line = (x0: number, z0: number, x1: number, z1: number) => out.push(box(x0, -1, z0, x1, 0, z1, WHITE));
  line(-1100, -616, 1100, -610);
  line(-1100, 610, 1100, 616);
  line(-1100, -616, -1094, 616);
  line(1094, -616, 1100, 616);
  line(-3, -616, 3, 616);
  for (const s of [-1, 1]) {
    line(Math.min(s * 700, s * 706), -230, Math.max(s * 700, s * 706), 230);
    line(Math.min(s * 706, s * 1094), -230, Math.max(s * 706, s * 1094), -224);
    line(Math.min(s * 706, s * 1094), 224, Math.max(s * 706, s * 1094), 230);
  }
  // south: running track lanes
  out.push(box(-1124, -1, 656, 1124, 0, 1024, TRACK));
  for (let z = 700; z < 930; z += 56) line(-1124, z, 1124, z + 4);
  // north corridor: checkered tiles
  for (let i = 0; i < 18; i++) for (let k = 0; k < 3; k++) {
    if ((i + k) % 2) out.push(box(-1124 + i * 125, -1, -1024 + k * 122.6, -1124 + (i + 1) * 125, 0, -1024 + (k + 1) * 122.6, TILE));
  }

  for (const b of map.brushes) {
    const { min, max } = b.shape;
    const tags = b.tags ?? [];
    if (tags.includes('crate')) {
      out.push(box(min.x, max.y - 6, min.z, max.x, max.y, max.z, 0xb87a35), box(min.x, 0, min.z, max.x, 6, max.z, 0xb87a35));
    } else if (tags.includes('wall') && !tags.includes('outer') && max.y <= 160) {
      out.push(box(min.x, max.y - 12, min.z, max.x, max.y, max.z, INK));
    } else if (tags.includes('ledge') || tags.includes('platform') || tags.includes('catwalk')) {
      out.push(box(min.x, max.y - 5, min.z, max.x, max.y, max.z, WHITE));
    }
  }

  // school walls: skirting, windows, roof line. Depth 2 is inside the wall brush.
  const facade = (put: (a0: number, y0: number, a1: number, y1: number, c: number) => void, half: number) => {
    put(-half, 0, half, 40, INK);
    put(-half, 492, half, 512, INK);
    for (let a = -half + 128; a + 96 <= half; a += 256) {
      put(a - 8, 262, a + 136, 432, WHITE);
      const lit = Math.abs(Math.round(a * 7)) % 5 === 0;
      for (const [x, y] of [[0, 270], [66, 270], [0, 350], [66, 350]] as const) put(a + x, y, a + x + 62, y + 74, lit ? GLASS_LIT : GLASS);
    }
  };
  facade((a0, y0, a1, y1, c) => out.push(box(a0, y0, -1026, a1, y1, -1024, c)), 1536);
  facade((a0, y0, a1, y1, c) => out.push(box(-1538, y0, a0, -1536, y1, a1, c)), 1024);
  facade((a0, y0, a1, y1, c) => out.push(box(1536, y0, a0, 1538, y1, a1, c)), 1024);
  out.push(box(-1536, 372, 1024, 1536, 384, 1026, INK), box(-1536, 0, 1024, -1504, 40, 1026, INK), box(-1408, 0, 1024, 1408, 40, 1026, INK));
  return out;
}

const BOARDS: { draw(g: CanvasRenderingContext2D): void; pos: [number, number, number]; yaw: number }[] = [
  {
    pos: [0, 178, -1023],
    yaw: 0,
    draw(g) {
      g.font = '64px "Rubik Wet Paint", system-ui';
      g.fillText('Splatcademy', 40, 90);
      g.font = '500 34px "Rubik Variable", system-ui';
      g.fillText('Right answers = more paint', 40, 160);
      g.fillText('Q  opens your notebook', 40, 210);
    },
  },
  {
    pos: [-760, 178, -1023],
    yaw: 0,
    draw(g) {
      g.font = '500 54px "Rubik Variable", system-ui';
      g.fillText('y = mx + b', 40, 80);
      g.beginPath();
      g.moveTo(330, 40);
      g.lineTo(330, 220);
      g.lineTo(480, 220);
      g.moveTo(335, 205);
      g.lineTo(470, 70);
      g.stroke();
      g.font = '500 40px "Rubik Variable", system-ui';
      g.fillText('a² + b² = c²', 40, 190);
    },
  },
  {
    pos: [760, 178, -1023],
    yaw: 0,
    draw(g) {
      g.font = '500 50px "Rubik Variable", system-ui';
      g.fillText('H₂O', 60, 90);
      g.fillText('CO₂ + light', 60, 180);
      for (const [x, y, r] of [[400, 120, 34], [360, 165, 18], [440, 165, 18]] as const) {
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.stroke();
      }
    },
  },
  {
    pos: [0, 260, 1023],
    yaw: Math.PI,
    draw(g) {
      g.font = '500 44px "Rubik Variable", system-ui';
      g.fillText("They're  there  their", 40, 90);
      g.font = '500 34px "Rubik Variable", system-ui';
      g.fillText('One of these is a place.', 40, 170);
    },
  },
];

/** Four chalkboards from one texture, one draw call. */
export function buildChalkboards(): THREE.Mesh {
  const W = 512;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W * 2;
  canvas.height = H * 2;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const paint = () => {
    const g = canvas.getContext('2d')!;
    BOARDS.forEach((b, i) => {
      g.save();
      g.translate((i % 2) * W, Math.floor(i / 2) * H);
      g.fillStyle = '#b87a35';
      g.fillRect(0, 0, W, H);
      g.fillStyle = '#2b4a45';
      g.fillRect(12, 12, W - 24, H - 24);
      g.strokeStyle = g.fillStyle = '#f5efdf';
      g.lineWidth = 5;
      g.lineCap = 'round';
      b.draw(g);
      g.restore();
    });
    tex.needsUpdate = true;
  };
  paint();
  void document.fonts?.ready.then(paint);

  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  BOARDS.forEach((b, i) => {
    const c = Math.cos(b.yaw) * 150;
    const u = (i % 2) / 2;
    const v = 1 - Math.floor(i / 2) / 2;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      pos.push(b.pos[0] + sx * c, b.pos[1] + sy * 75, b.pos[2]);
      uv.push(u + (sx > 0 ? 0.5 : 0), v - (sy > 0 ? 0 : 0.5));
    }
    idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  mesh.renderOrder = 2;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** Afternoon sky with a few soft clouds, painted once into an equirectangular texture. */
export function skyTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 1024;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 280);
  grad.addColorStop(0, '#3d8fdb');
  grad.addColorStop(0.6, '#8fcdf2');
  grad.addColorStop(1, '#ffe9c4');
  g.scale(2, 2);
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 512);
  // clouds are drawn solid on their own layer, then blended once: no overlap rings
  const layer = document.createElement('canvas');
  layer.width = 2048;
  layer.height = 1024;
  const cg = layer.getContext('2d')!;
  cg.scale(2, 2);
  cg.fillStyle = '#fffdf6';
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 13; i++) {
    const x = (i + 0.15 + rnd() * 0.7) * (1024 / 13);
    const y = 120 + rnd() * 90;
    const w = 14 + rnd() * 20;
    for (let k = 0; k < 7; k++) {
      const px = x + (k - 3) * w * 0.5;
      const r = w * (0.62 - Math.abs(k - 3) * 0.13) * (0.75 + rnd() * 0.5);
      // drawn three times so clouds wrap around the seam
      for (const o of [-1024, 0, 1024]) {
        // flat-bottomed puffs
        cg.beginPath();
        cg.ellipse(px + o, y, r, r * 0.8, 0, Math.PI, Math.PI * 2);
        cg.ellipse(px + o, y, r, r * 0.16, 0, 0, Math.PI);
        cg.fill();
      }
    }
  }
  g.globalAlpha = 0.88;
  g.drawImage(layer, 0, 0, 1024, 512);
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
