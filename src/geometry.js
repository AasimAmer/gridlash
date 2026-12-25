import * as THREE from 'three';

// All models are original geometry. A common palette keeps the simulation readable.
const palette = {
  graphite: new THREE.MeshStandardMaterial({ color: 0x18222b, roughness: 0.47, metalness: 0.55 }),
  joint: new THREE.MeshStandardMaterial({ color: 0x101922, roughness: 0.76, metalness: 0.15 }),
  ceramic: new THREE.MeshStandardMaterial({ color: 0xdce5e6, roughness: 0.38, metalness: 0.34 }),
  silver: new THREE.MeshStandardMaterial({ color: 0x91a6ad, roughness: 0.28, metalness: 0.75 }),
  blue: new THREE.MeshStandardMaterial({ color: 0x176bb8, roughness: 0.35, metalness: 0.37 }),
  red: new THREE.MeshStandardMaterial({ color: 0xd92f3f, roughness: 0.42, metalness: 0.24 }),
  blueDark: new THREE.MeshStandardMaterial({ color: 0x14466e, roughness: 0.5, metalness: 0.3 }),
  redDark: new THREE.MeshStandardMaterial({ color: 0x7e1a2a, roughness: 0.5, metalness: 0.3 }),
  cyan: new THREE.MeshStandardMaterial({
    color: 0x93f7f5,
    emissive: 0x30d3e2,
    emissiveIntensity: 2,
    roughness: 0.25,
  }),
  redLight: new THREE.MeshStandardMaterial({
    color: 0xff9a99,
    emissive: 0xff304a,
    emissiveIntensity: 1.6,
    roughness: 0.3,
  }),
  glass: new THREE.MeshStandardMaterial({
    color: 0x5cd2dc,
    emissive: 0x0b6476,
    emissiveIntensity: 0.45,
    metalness: 0.65,
    roughness: 0.1,
  }),
};

const geometryCache = new Map();
const unitSphere = new THREE.SphereGeometry(1, 16, 12);
const unitCylinder = new THREE.CylinderGeometry(1, 1, 1, 12);
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const up = new THREE.Vector3(0, 1, 0);

function box(parent, size, position, material = palette.graphite, round = false) {
  let geometry = unitBox;
  if (round) {
    const key = size.join(',');
    if (!geometryCache.has(key)) {
      const [w, h, d] = size;
      const b = Math.min(w, h, d) * 0.12;
      const shape = new THREE.Shape();
      shape.moveTo(-w / 2 + b, -h / 2);
      shape.lineTo(w / 2 - b, -h / 2);
      shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + b);
      shape.lineTo(w / 2, h / 2 - b);
      shape.quadraticCurveTo(w / 2, h / 2, w / 2 - b, h / 2);
      shape.lineTo(-w / 2 + b, h / 2);
      shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - b);
      shape.lineTo(-w / 2, -h / 2 + b);
      shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + b, -h / 2);
      const g = new THREE.ExtrudeGeometry(shape, {
        depth: d - 2 * b,
        bevelEnabled: true,
        bevelThickness: b,
        bevelSize: b * 0.5,
        bevelSegments: 1,
        steps: 1,
        curveSegments: 2,
      });
      g.translate(0, 0, -d / 2 + b);
      geometryCache.set(key, g);
    }
    geometry = geometryCache.get(key);
  }
  const mesh = new THREE.Mesh(geometry, material);
  if (!round) mesh.scale.set(...size);
  mesh.position.set(...position);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function oval(parent, size, position, material) {
  const mesh = new THREE.Mesh(unitSphere, material);
  mesh.scale.set(...size);
  mesh.position.set(...position);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function rod(parent, start, end, radius, material, radiusZ = radius) {
  const a = new THREE.Vector3(...start),
    b = new THREE.Vector3(...end);
  const mesh = new THREE.Mesh(unitCylinder, material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(up, b.sub(a).normalize());
  mesh.scale.set(radius, new THREE.Vector3(...start).distanceTo(new THREE.Vector3(...end)), radiusZ);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function pivot(parent, xyz) {
  const group = new THREE.Group();
  group.position.set(...xyz);
  parent.add(group);
  return group;
}

// Angular plates follow a soft underlying mannequin, rather than floating boxes.
function plate(parent, outline, depth, position, material, bevel = 0.012, bevelSegments = 2) {
  const shape = new THREE.Shape();
  outline.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: depth - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments,
    curveSegments: 2,
    steps: 1,
  });
  geometry.translate(0, 0, -depth / 2 + bevel);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...position);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function limb(parent, start, end, width, thickness, material) {
  const a = new THREE.Vector3(...start),
    b = new THREE.Vector3(...end);
  const center = a.clone().add(b).multiplyScalar(0.5);
  const mesh = oval(parent, [width, a.distanceTo(b) * 0.57, thickness], center.toArray(), material);
  mesh.quaternion.setFromUnitVectors(up, b.sub(a).normalize());
  return mesh;
}

export { box, oval, plate, rod, limb, pivot, palette };
