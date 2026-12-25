import * as THREE from 'three';
import { muzzleFlash } from './effects.js';
import { animateMelee, animateKick, animateCharge, animateInspect, animateThrow, edgeTrail } from './actions.js';

import { box, plate, rod, pivot, palette } from './geometry.js';
import { makeHand, alignCuff, poseFingers } from './gloves.js';
import { suits, helmetShell, torsoShell, legShell, armShell } from './armor.js';
import { createEquipment, createKnife } from './equipment.js';
import { animateSway } from './sway.js';
import { animateDraw, aimPose, equipGesture } from './draw.js';
import { animateReload, reloadWeight } from './reloads.js';

/** A 1.9 m segmented training mannequin, feet at y=0, facing local -Z. */
export function createCharacter(team = 'red', lod = 0) {
  const root = new THREE.Group();
  const body = pivot(root, [0, 0, 0]);
  // Each chain has its own pivot in character space. The torso can track
  // a target while the pelvis and feet turn into the line of travel.
  const spine = pivot(root, [0, 0.94, 0]);
  const upper = pivot(spine, [0, -0.94, 0]);
  const suit = suits[team];
  const light = suit.halo;
  torsoShell(body, upper, suit, lod);
  const neck = pivot(root, [0, 1.55, 0]);
  const helmet = pivot(neck, [0, -1.55, -0.014]);
  const head = helmetShell(helmet, suit, lod);
  for (const mesh of helmet.children) mesh.userData.isHead = true;

  const legs = [],
    calves = [],
    feet = [],
    arms = [],
    forearms = [];
  const carry = pivot(root, [0.103, 1.225, -0.28]);
  for (const side of [-1, 1]) {
    const leg = pivot(root, [side * 0.119, 0.88, 0]);
    const calf = pivot(root, [side * 0.119, 0.48, 0]);
    const foot = pivot(root, [side * 0.119, 0.106, 0]);
    legShell(leg, calf, foot, side, suit, lod);
    legs.push(leg);
    calves.push(calf);
    feet.push(foot);

    const arm = pivot(root, [side * 0.266, 1.436, 0.012]);
    const forearm = pivot(root, [side * 0.29, 1.17, 0]);
    const hand = pivot(carry, side < 0 ? [-0.028, -0.043, -0.145] : [0, -0.065, 0.105]);
    armShell(arm, forearm, hand, side, suit, lod);
    arms.push(arm);
    forearms.push(forearm);
  }
  // Realistic full-length tactical sci-fi carbine (~0.92 m) harmonizing with the AR-30.
  const gun = pivot(carry, [0, 0, 0]);
  const sidePlate = (outline, width, x, mat, bevel = 0.004) => {
    const m = plate(gun, outline, width, [x, 0, 0], mat, bevel);
    m.rotation.y = Math.PI / 2;
    return m;
  };
  // Full dark-gunmetal lower receiver, extended handguard & tactical buttstock
  sidePlate(
    [
      [-0.36, -0.056],
      [-0.36, 0.038],
      [-0.16, 0.042],
      [-0.08, 0.054],
      [0.16, 0.054],
      [0.4, 0.036],
      [0.43, 0.012],
      [0.41, -0.028],
      [0.2, -0.036],
      [0.1, -0.05],
      [-0.07, -0.046],
      [-0.15, -0.058],
      [-0.29, -0.056],
    ],
    0.052,
    0,
    palette.graphite,
    0.005,
  );
  // Satin tactical off-white angular upper receiver & handguard shroud
  sidePlate(
    [
      [-0.33, 0.016],
      [-0.3, 0.042],
      [-0.14, 0.046],
      [-0.06, 0.032],
      [0.09, 0.05],
      [0.28, 0.05],
      [0.41, 0.026],
      [0.4, -0.004],
      [0.19, -0.008],
      [0.07, -0.018],
      [-0.08, 0.004],
      [-0.27, 0.01],
    ],
    0.062,
    0,
    palette.ceramic,
    0.005,
  );
  // Full top Picatinny rail, hooded reflex sight & ported tactical muzzle compensator (optimized low-poly)
  box(gun, [0.028, 0.014, 0.3], [0, 0.056, -0.15], palette.graphite);
  sidePlate(
    [
      [-0.02, 0.054],
      [0.01, 0.096],
      [0.11, 0.096],
      [0.135, 0.054],
    ],
    0.04,
    0,
    palette.graphite,
    0.004,
  );
  box(gun, [0.026, 0.022, 0.062], [0, 0.076, -0.06], palette.glass);
  box(gun, [0.008, 0.008, 0.006], [0, 0.076, -0.03], light);
  // Angled tactical grip, foregrip & curved 30-round box magazine
  box(gun, [0.04, 0.115, 0.054], [0, -0.085, 0.1], palette.graphite).rotation.x = 0.24;
  box(gun, [0.042, 0.138, 0.086], [0, -0.096, -0.042], palette.graphite).rotation.x = -0.2;
  box(gun, [0.034, 0.064, 0.038], [0, -0.05, -0.24], palette.graphite).rotation.x = 0.18;
  for (const s of [-1, 1]) {
    box(gun, [0.005, 0.016, 0.31], [s * 0.032, 0.002, -0.125], palette.graphite);
    for (let k = 0; k < 5; k++)
      box(gun, [0.005, 0.015, 0.009], [s * 0.0325, 0.022, -0.18 - k * 0.03], palette.graphite);
    box(gun, [0.004, 0.038, 0.007], [s * 0.022, -0.098, -0.04], light).rotation.x = -0.2;
    box(gun, [0.004, 0.006, 0.12], [s * 0.033, 0.038, -0.22], light);
  }
  // Extended fluted barrel & ported muzzle brake
  rod(gun, [0, 0.008, -0.4], [0, 0.008, -0.53], 0.016, palette.silver);
  box(gun, [0.036, 0.034, 0.072], [0, 0.008, -0.555], palette.graphite);
  rod(gun, [0, 0.008, -0.515], [0, 0.008, -0.528], 0.022, palette.silver);
  root.userData = {
    body,
    spine,
    upper,
    neck,
    helmet,
    head,
    legs,
    calves,
    feet,
    arms,
    forearms,
    carry,
    hands: carry.children.slice(0, 2),
    gun,
    team,
  };
  return root;
}

/**
 * Camera child, barrel along -Z. animateViewWeapon owns the full transform.
 * userData.muzzle is a local Vector3; use group.localToWorld(muzzle.clone()).
 * Reload uses -1 for idle or 0..1 progress; draw is 0 on entry, 1 at rest.
 */
export function createViewWeapon(id) {
  const root = new THREE.Group();
  const assembly = pivot(root, [0, 0, 0]);
  let magazine = null,
    slide = null,
    holo = null,
    bladeMat = null,
    heatMat = null,
    railCoreMat = null,
    railArcMat = null,
    muzzleCoreMat = null,
    muzzleCore = null,
    extraParts = null,
    displays = [];
  let muzzle = new THREE.Vector3(0, 0.025, -0.6);
  let rightHand, leftHand;
  let aimY = -0.145;
  if (id === 'hands') {
    // Orthodox boxing high guard: lead left fist slightly higher & extended, rear right power hand tucked closer to jaw.
    rightHand = makeHand(root, 'right', [0.224, -0.146, -0.408], true);
    leftHand = makeHand(root, 'left', [-0.215, -0.122, -0.508], true);
    rightHand.rotation.set(-0.46, 0.44, 0.3, 'YXZ');
    rightHand.userData.baseRotation.copy(rightHand.rotation);
    leftHand.rotation.set(-0.38, -0.42, -0.28, 'YXZ');
    leftHand.userData.baseRotation.copy(leftHand.rotation);
    muzzle.set(-0.1, -0.05, -0.3);
  } else if (id === 'knife') {
    rightHand = makeHand(root, 'right', [0, -0.12, 0.05]);
    leftHand = makeHand(root, 'left', [-0.22, -0.186, -0.54], true);
    ({ bladeMat } = createKnife(assembly));
    muzzle.set(0, 0.49, 0);
  } else {
    const model = createEquipment(assembly, id);
    ({ slide, magazine, aimY } = model);
    holo = model.holo || null;
    heatMat = model.heatMat || null;
    railCoreMat = model.railCoreMat || null;
    railArcMat = model.railArcMat || null;
    muzzleCoreMat = model.muzzleCoreMat || null;
    muzzleCore = model.muzzleCore || null;
    extraParts = model.extraParts || null;
    displays = model.displays || [];
    const small = id === 'pistol';
    rightHand = makeHand(root, 'right', small ? [0.039, -0.082, 0.138] : [0.039, -0.095, 0.174]);
    leftHand = makeHand(
      root,
      'left',
      small
        ? [-0.049, -0.1, 0.104]
        : id === 'marksman'
          ? [-0.018, -0.072, -0.285]
          : id === 'sniper'
            ? [-0.022, -0.084, -0.325]
            : id === 'shotgun'
              ? [-0.018, -0.08, -0.335]
              : id === 'railgun'
                ? [-0.02, -0.084, -0.285]
                : [-0.022, -0.084, -0.255],
    );
    if (small) {
      // Modern high-thumbs-forward two-handed combat pistol grip (zero hand clipping!):
      // Firing right hand sits high under the tang wrapping from +X; canted support left hand
      // locks forward on the -X grip panel and wraps cleanly outside the right knuckles.
      rightHand.rotation.set(-0.1, 1.48, -1.42, 'YXZ');
      rightHand.userData.baseRotation.copy(rightHand.rotation);
      leftHand.rotation.set(-0.08, -1.36, 1.44, 'YXZ');
      leftHand.userData.baseRotation.copy(leftHand.rotation);
    } else {
      // Ergonomic long-gun grip: right hand wraps cleanly around pistol grip from +X;
      // left support hand cradles UNDERNEATH the handguard (palm up-right, thumb forward-left,
      // wrist aligned straight along the forearm with zero sideways kink!).
      rightHand.rotation.set(-0.14, 1.48, -1.34, 'YXZ');
      rightHand.userData.baseRotation.copy(rightHand.rotation);
      leftHand.rotation.set(0.89, -2.56, 1.1, 'YXZ');
      leftHand.userData.baseRotation.copy(leftHand.rotation);
    }
    muzzle.set(0, small ? 0.042 : id === 'shotgun' ? 0.058 : id === 'railgun' ? 0.044 : 0.021, model.tip);
  }
  const flash = muzzleFlash(id);
  flash.position.copy(muzzle);
  assembly.add(flash);
  root.userData = {
    id,
    assembly,
    magazine,
    slide,
    leftHand,
    rightHand,
    muzzle,
    flash,
    aimY,
    holo,
    bladeMat,
    heatMat,
    railCoreMat,
    railArcMat,
    muzzleCoreMat,
    muzzleCore,
    extraParts,
    ...(extraParts || {}),
    displays,
    oled: leftHand.userData.arm?.userData.oled || null,
  };
  if (id === 'knife') {
    root.userData.trail = edgeTrail();
    root.add(root.userData.trail);
  }
  if (magazine) magazine.userData.basePosition = magazine.position.clone();
  if (slide) slide.userData.basePosition = slide.position.clone();
  if (extraParts) {
    for (const part of Object.values(extraParts)) {
      if (part) part.userData.basePosition = part.position.clone();
    }
  }
  root.traverse((child) => {
    if (child.isMesh) {
      child.frustumCulled = false;
      child.castShadow = false;
      child.receiveShadow = false;
    }
  });
  root.position.set(0.26, -0.22, -0.68);
  return root;
}

/** Start each frame at rest, then layer aim, shot response and the selected animation. */
export function animateViewWeapon(
  group,
  {
    time = 0,
    move = 0,
    gait,
    aim = 0,
    shotAge = Infinity,
    shotCount = 0,
    attack = 0,
    reload = -1,
    draw = 1,
    equipAge = Infinity,
    equipFrom = null,
    melee = 0,
    ammo = 1,
    charge = 0,
    charging = false,
    overhold = 0,
    heat = 0,
    shotCharge = 1,
    inspect = 0,
    throwAge = Infinity,
  } = {},
) {
  const data = group.userData;
  if (!data.assembly) return;
  const { id, magazine, slide, leftHand, rightHand, holo, bladeMat, displays, oled, extraParts } = data;
  const ads = THREE.MathUtils.clamp(aim, 0, 1);
  const ammoRatio = ammo < 0 ? 1 : THREE.MathUtils.clamp(ammo, 0, 1);
  const chg = THREE.MathUtils.clamp(charge, 0, 1);
  const ht = THREE.MathUtils.clamp(heat, 0, 1);
  // Update live holographic reflex reticle, vibro-blade pulse, firearm ammo bars & gauntlet OLED!
  if (holo) {
    holo.uniforms.uAim.value = ads;
    holo.uniforms.uAmmo.value = ammoRatio;
    if (holo.uniforms.uCharge) holo.uniforms.uCharge.value = chg;
    holo.uniforms.uTime.value = time;
  }
  if (bladeMat) {
    bladeMat.uniforms.uTime.value = time;
  }
  if (displays?.length) {
    for (const d of displays) {
      d.uniforms.uAmmo.value = ammoRatio;
      d.uniforms.uTime.value = time;
      d.uniforms.uReload.value = reload;
    }
  }
  if (oled) {
    oled.uniforms.uAmmo.value = ammoRatio;
    oled.uniforms.uTime.value = time;
    oled.uniforms.uReload.value = reload;
    oled.uniforms.uMelee.value = magazine ? 0 : 1;
  }
  const motion = gait
    ? 0
    : THREE.MathUtils.clamp(move, 0, 1.5) * (1 - ads * 0.85) * (1 - 0.4 * reloadWeight(reload));
  if (magazine) aimPose(group, ads, time, motion);
  else group.rotation.set(0, 0, 0, 'YXZ');
  for (const hand of [leftHand, rightHand]) {
    poseFingers(hand);
    hand.position.copy(hand.userData.basePosition);
    hand.rotation.copy(hand.userData.baseRotation);
    if (hand.userData.elbowOffset) hand.userData.elbowOffset.set(0, 0, 0);
  }
  if (magazine) {
    magazine.position.copy(magazine.userData.basePosition);
    magazine.rotation.set(0, 0, 0);
  }
  if (extraParts) {
    for (const part of Object.values(extraParts)) {
      if (part) {
        part.position.copy(part.userData.basePosition);
        part.rotation.set(0, 0, 0);
      }
    }
  }
  if (slide) {
    slide.position.copy(slide.userData.basePosition);
    slide.rotation.set(0, 0, 0);
    animateKick(group, shotAge, shotCount, ads, shotCharge);
  } else {
    group.position.set(0, 0, 0);
    animateMelee(data, time, motion, melee, attack, gait, draw, equipAge, equipFrom);
  }

  if (magazine) animateReload(group, reload);
  if (magazine) animateCharge(group, chg, charging, overhold, ht, time, ads);
  animateDraw(group, draw, ads, reload, shotAge);
  equipGesture(group, equipAge, equipFrom, ads, reload, shotAge, melee, gait);
  animateSway(group, gait, ads, reload, draw, shotAge, melee);
  if (inspect > 0 && ads < 0.05 && reload < 0 && melee <= 0 && draw >= 0.99 && !(gait?.sprint > 0.15)) {
    animateInspect(group, inspect, time);
  }
  animateThrow(group, throwAge);
  alignCuff(group, rightHand);
  alignCuff(group, leftHand);
}
