import * as T from 'three';
import { COLORS } from './stations.js';

// Flat projected floor markings and camera-facing holograms share one cached atlas
// per station type across all maps so level switches never redraw canvases.
const stationTexCache = new Map();

function texture(kind, floor, size = 256) {
  const key = `${kind}:${floor ? 1 : 0}:${size}`;
  const cached = stationTexCache.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const sc = size / 256;
  ctx.translate(size * 0.5, size * 0.5);
  ctx.scale(sc, sc);
  const color = COLORS[kind];
  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  if (floor) {
    ctx.fillStyle = '#091839ea';
    ctx.beginPath();
    ctx.arc(0, 0, 103, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.setLineDash([20, 12]);
    ctx.beginPath();
    ctx.arc(0, 0, 87, 0, Math.PI * 2);
    ctx.stroke();
    if (kind === 'pad') {
      ctx.setLineDash([]);
      ctx.lineWidth = 12;
      ctx.strokeStyle = '#f6f0ff';
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.moveTo(-44, i * 30 + 12);
        ctx.lineTo(0, i * 30 - 9);
        ctx.lineTo(44, i * 30 + 12);
        ctx.stroke();
      }
    }
  } else {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      ctx.lineTo(Math.sin(a) * 85, Math.cos(a) * 85);
    }
    ctx.closePath();
    ctx.fillStyle = '#071939ec';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    if (kind === 'health') {
      ctx.fillRect(-14, -48, 28, 96);
      ctx.fillRect(-48, -14, 96, 28);
    } else {
      ctx.fill(new Path2D('M 2 -50 L 37 -50 L 8 -7 L 38 -7 L -25 57 L -10 11 L -38 11 Z'));
    }
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.userData = { shared: true };
  stationTexCache.set(key, tex);
  return tex;
}

const _dummy = new T.Object3D();
const _dirtyKinds = new Set();

export function installStations(map, texSize = 256) {
  const iconSize = texSize >= 256 ? 256 : 128;
  const materials = {};
  const geo = new T.PlaneGeometry(1, 1);
  const byKind = { pad: [], health: [], boost: [] };
  map.stations.forEach((s, i) => (byKind[s.kind] ??= []).push({ s, i }));

  const discMeshes = {};
  const discSlot = [];
  for (const [kind, list] of Object.entries(byKind)) {
    if (!list.length) continue;
    const mat = (materials[kind] = new T.MeshBasicMaterial({
      map: texture(kind, true, iconSize),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }));
    const inst = new T.InstancedMesh(geo, mat, list.length);
    inst.userData.moving = true;
    const scale = kind === 'pad' ? 3.44 : 1.94;
    list.forEach(({ s, i }, slot) => {
      _dummy.position.set(s.x, s.y + 0.052, s.z);
      _dummy.rotation.set(-Math.PI / 2, 0, s.z > 0 ? 0 : Math.PI);
      _dummy.scale.setScalar(scale);
      _dummy.updateMatrix();
      inst.setMatrixAt(slot, _dummy.matrix);
      discSlot[i] = { kind, slot, scale };
    });
    inst.instanceMatrix.needsUpdate = true;
    map.group.add(inst);
    discMeshes[kind] = inst;
  }

  let rippleInst = null;
  let rippleMat = null;
  const pads = byKind.pad;
  if (pads.length) {
    rippleMat = new T.MeshBasicMaterial({
      color: COLORS.pad,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
    });
    rippleInst = new T.InstancedMesh(new T.RingGeometry(0.94, 1, 28), rippleMat, pads.length);
    rippleInst.userData.moving = true;
    map.group.add(rippleInst);
  }

  const icons = map.stations.map((s) => {
    if (s.kind === 'pad') return null;
    const art = (materials[s.kind + 'Icon'] ??= new T.SpriteMaterial({
      map: texture(s.kind, false, iconSize),
      depthWrite: false,
    }));
    const icon = new T.Sprite(art);
    icon.scale.setScalar(1.26);
    icon.userData.moving = true;
    map.group.add(icon);
    return icon;
  });

  let lastAnimTime = -Infinity;

  return (time, ready) => {
    const stepAnim = time - lastAnimTime >= 1 / 30 || time < lastAnimTime;
    if (stepAnim) {
      lastAnimTime = time;
      const phase = (time * 1.25) % 1;
      if (rippleInst) {
        rippleMat.opacity = 0.82 * (1 - phase);
        const rScale = 1.27 - phase * 0.36;
        pads.forEach(({ s }, slot) => {
          _dummy.position.set(s.x, s.y + 0.12 + phase * 0.71, s.z);
          _dummy.rotation.set(-Math.PI / 2, 0, 0);
          _dummy.scale.setScalar(rScale);
          _dummy.updateMatrix();
          rippleInst.setMatrixAt(slot, _dummy.matrix);
        });
        rippleInst.instanceMatrix.needsUpdate = true;
      }
    }
    _dirtyKinds.clear();
    map.stations.forEach((s, i) => {
      const icon = icons[i];
      if (!icon) return;
      const show = !(ready[i] > time);
      const toggled = icon.visible !== show;
      if (toggled) {
        icon.visible = show;
        const info = discSlot[i];
        if (info) {
          _dummy.position.set(s.x, s.y + 0.052, s.z);
          _dummy.rotation.set(-Math.PI / 2, 0, s.z > 0 ? 0 : Math.PI);
          _dummy.scale.setScalar(show ? info.scale : 0);
          _dummy.updateMatrix();
          discMeshes[info.kind].setMatrixAt(info.slot, _dummy.matrix);
          _dirtyKinds.add(info.kind);
        }
      }
      if (show && (stepAnim || toggled)) {
        icon.position.set(s.x, s.y + 1.04 + 0.1 * Math.sin(3 * time + i), s.z);
      }
    });
    for (const kind of _dirtyKinds) discMeshes[kind].instanceMatrix.needsUpdate = true;
  };
}
