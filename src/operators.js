import {
  Scene,
  PerspectiveCamera,
  DirectionalLight,
  HemisphereLight,
  Vector3,
  Box3,
  Group,
  CanvasTexture,
  SRGBColorSpace,
} from 'three';
import { animateCharacter } from './locomotion.js';
import { createCharacter, createViewWeapon } from './models.js';
import { batchActor, setArenaLighting } from './batching.js';
import { WEAPON_IDS } from './config.js';

// Render the same meshes and animation chains as a match. The inspection
// stage borrows the existing WebGL context and never touches the active map.
function studioBackdrop() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 640;
  const c = canvas.getContext('2d');
  const g = c.createRadialGradient(512, 272, 28, 512, 310, 610);
  g.addColorStop(0, '#27344a');
  g.addColorStop(0.45, '#111826');
  g.addColorStop(1, '#05070c');
  c.fillStyle = g;
  c.fillRect(0, 0, 1024, 640);
  // Subtle horizon glow line matching the carbon-titanium hangar bay.
  const hz = c.createLinearGradient(0, 446, 0, 452);
  hz.addColorStop(0, 'rgba(54,232,255,0)');
  hz.addColorStop(0.5, 'rgba(217,255,46,0.22)');
  hz.addColorStop(1, 'rgba(54,232,255,0)');
  c.fillStyle = hz;
  c.fillRect(0, 446, 1024, 6);
  c.strokeStyle = 'rgba(200,226,255,0.06)';
  c.lineWidth = 1;
  for (let x = 0; x <= 1024; x += 64) c.strokeRect(x, 0, 0, 640);
  for (let y = 0; y <= 640; y += 64) c.strokeRect(0, y, 1024, 0);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

export function operatorStage(view) {
  const scene = new Scene();
  scene.environment = view.studioEnv || view.world.environment;
  scene.environmentIntensity = 0.5;
  scene.background = studioBackdrop();
  setArenaLighting('studio');
  scene.add(new HemisphereLight(0xeef4ff, 0x4b5c78, 0.72));
  for (const [color, intensity, x, y, z] of [
    [0xfffaf2, 2.35, 3.8, 5.2, -4.2],
    [0xd2e8ff, 2.2, -3.2, 3.0, 3.4],
    [0x8fb0dc, 0.9, 4.0, 0.8, 2.0],
  ]) {
    const light = new DirectionalLight(color, intensity);
    light.position.set(x, y, z);
    scene.add(light);
  }
  const camera = new PerspectiveCamera(29, 1, 0.02, 12);
  const models = ['blue', 'red'].map((team, i) => {
    const model = batchActor(createCharacter(team));
    const actor = {
      pos: new Vector3(),
      team,
      id: i + 1,
      yaw: 0,
      showcase: true,
      pitch: -0.035,
      health: 100,
      aimTime: 0,
      weapon: 'rifle',
    };
    view.remoteLoadout(model, actor.weapon);
    animateCharacter(model, actor, 0);
    for (let k = 0; k < 16; k++) animateCharacter(model, actor, 1 / 30);
    scene.add(model);
    return { model, actor };
  });
  function draw(dt, index, angle, zoom) {
    const canvas = view.gl.domElement;
    const height = 0.94 + zoom * 0.52;
    camera.aspect = canvas.width / canvas.height;
    camera.position.set(
      0,
      height + 0.09,
      -(4.17 - zoom * 2.19) * Math.max(1, (0.51 + zoom * 0.4) / camera.aspect),
    );
    camera.lookAt(0, height, 0);
    camera.updateProjectionMatrix();
    models.forEach(({ model, actor }, i) => {
      model.visible = i === index;
      if (model.visible) {
        model.rotation.y = angle;
        animateCharacter(model, actor, dt);
      }
    });
    view.gl.clear();
    view.gl.render(scene, camera);
  }
  return {
    draw,
    dispose: () => {
      scene.background.dispose();
      if (view.mapId) setArenaLighting(view.mapId);
    },
  };
}

export function inspectOperators(view, panel) {
  const canvas = view.gl.domElement;
  const stage = operatorStage(view);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let raf,
    last = performance.now(),
    team = 0,
    angle = 0.93,
    zoom = 1,
    goal = 1,
    grab;
  const frame = panel.querySelector('.operator-frame');
  frame.prepend(canvas);
  const teams = panel.querySelectorAll('[data-suit]');
  teams.forEach(
    (button, i) =>
      (button.onclick = () => {
        team = i;
        teams.forEach((b, k) => b.setAttribute('aria-pressed', k === team));
      }),
  );
  const focus = panel.querySelector('.suit-zoom');
  focus.onclick = () => {
    goal = 1 - goal;
    focus.textContent = goal ? 'Full body' : 'Close-up';
  };
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    grab = e.clientX;
  };
  canvas.onpointermove = (e) => {
    if (grab == null) return;
    angle -= ((e.clientX - grab) * 6) / frame.clientWidth;
    grab = e.clientX;
  };
  canvas.onlostpointercapture = () => {
    grab = null;
  };
  panel.onkeydown = (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      angle += e.key === 'ArrowLeft' ? 0.2 : -0.2;
    }
  };
  function render(now) {
    if (!panel.isConnected) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const w = frame.clientWidth,
      h = frame.clientHeight;
    if (w && h) {
      if (canvas.style.width !== w + 'px' || canvas.style.height !== h + 'px') view.gl.setSize(w, h);
      zoom = reduced ? goal : zoom + (goal - zoom) * (1 - Math.exp(-dt * 16));
      stage.draw(reduced ? 0 : dt, team, angle, zoom);
    }
    raf = requestAnimationFrame(render);
  }
  render(last);
  return () => {
    cancelAnimationFrame(raf);
    canvas.onpointerdown = canvas.onpointermove = canvas.onlostpointercapture = null;
    stage.dispose();
    canvas.remove();
    view.resize();
  };
}

// Luminous orbital aerospace steel hangar backdrop for the interactive 3D Arsenal showcase.
function armoryBackdrop() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 440;
  const c = canvas.getContext('2d');
  const g = c.createRadialGradient(512, 200, 32, 512, 220, 590);
  g.addColorStop(0, '#3e68a2');
  g.addColorStop(0.45, '#1d3866');
  g.addColorStop(1, '#102244');
  c.fillStyle = g;
  c.fillRect(0, 0, 1024, 440);
  c.strokeStyle = 'rgba(66,242,255,0.1)';
  c.lineWidth = 1;
  for (let x = 0; x <= 1024; x += 64) c.strokeRect(x, 0, 0, 440);
  for (let y = 0; y <= 440; y += 64) c.strokeRect(0, y, 1024, 0);
  // Subtle bright floor horizon strip grounding the weapon silhouette.
  const floor = c.createLinearGradient(0, 340, 0, 440);
  floor.addColorStop(0, 'rgba(66,242,255,0)');
  floor.addColorStop(1, 'rgba(66,242,255,0.14)');
  c.fillStyle = floor;
  c.fillRect(0, 340, 1024, 100);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function buildShowcaseProp(id) {
  const root = createViewWeapon(id);
  const holder = new Group();
  const {
    assembly,
    leftHand,
    rightHand,
    flash,
    trail,
    holo,
    bladeMat,
    heatMat,
    railCoreMat,
    railArcMat,
    muzzleCoreMat,
    muzzleCore,
    displays,
    oled,
  } = root.userData;
  flash?.removeFromParent();
  trail?.removeFromParent();
  if (id === 'hands') {
    holder.add(leftHand, rightHand, leftHand.userData.arm, rightHand.userData.arm);
    leftHand.position.set(-0.115, 0.012, -0.025);
    rightHand.position.set(0.115, -0.012, 0.025);
    leftHand.rotation.set(-0.38, -0.22, -0.28, 'YXZ');
    rightHand.rotation.set(-0.46, 0.22, 0.3, 'YXZ');
    for (const hand of [leftHand, rightHand]) {
      const arm = hand.userData.arm;
      arm.position.copy(hand.position);
      arm.position.y -= 0.044;
      arm.rotation.x = 1.18;
      arm.rotation.y = arm.userData.sign * 0.22;
      arm.scale.z = 0.48;
    }
  } else {
    holder.add(assembly);
    if (id === 'knife') holder.rotation.z = 1.18;
  }
  const bounds = new Box3().setFromObject(holder, true);
  const center = bounds.getCenter(new Vector3());
  const size = bounds.getSize(new Vector3());
  holder.position.sub(center);
  const pivot = new Group();
  pivot.add(holder);
  const radius = Math.max(0.18, Math.hypot(size.x, size.y, size.z) * 0.5);
  pivot.userData = {
    radius,
    holo,
    bladeMat,
    heatMat,
    railCoreMat,
    railArcMat,
    muzzleCoreMat,
    muzzleCore,
    displays,
    oled,
  };
  return pivot;
}

// Live interactive 3D rotating weapon showcase sharing ArenaView's WebGL 2 context.
export function inspectWeapons(view, frame, initialId = 'rifle') {
  const canvas = view.gl.domElement;
  const scene = new Scene();
  scene.environment = view.studioEnv || view.world.environment;
  scene.environmentIntensity = 0.95;
  scene.background = armoryBackdrop();
  scene.add(new HemisphereLight(0xd4ecff, 0x263854, 1.15));
  for (const [color, intensity, x, y, z] of [
    [0xfff8ee, 2.55, 3.2, 4.2, 3.5],
    [0x48dcff, 1.95, -3.5, 2.2, -2.8],
    [0x9ab8e8, 1.05, 0.5, -2.5, 2.5],
  ]) {
    const light = new DirectionalLight(color, intensity);
    light.position.set(x, y, z);
    scene.add(light);
  }
  const camera = new PerspectiveCamera(30, 2.4, 0.02, 12);
  const props = new Map();
  for (const id of WEAPON_IDS) {
    const prop = buildShowcaseProp(id);
    prop.visible = id === initialId;
    scene.add(prop);
    props.set(id, prop);
  }

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let active = initialId;
  let yaw = 0.85,
    pitch = 0.14,
    spinBoost = 0,
    elapsed = 0,
    grab = null,
    raf,
    last = performance.now();

  frame.prepend(canvas);
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    grab = { x: e.clientX, y: e.clientY };
  };
  canvas.onpointermove = (e) => {
    if (!grab) return;
    yaw += ((e.clientX - grab.x) * 5.2) / Math.max(160, frame.clientWidth);
    pitch = Math.max(-0.65, Math.min(0.65, pitch + ((e.clientY - grab.y) * 3.2) / Math.max(120, frame.clientHeight)));
    grab = { x: e.clientX, y: e.clientY };
  };
  canvas.onlostpointercapture = () => {
    grab = null;
  };

  function select(id) {
    if (!props.has(id)) return;
    active = id;
    for (const [k, p] of props) p.visible = k === id;
    yaw = id === 'hands' ? 0.15 : id === 'knife' ? 0.45 : 0.92;
    pitch = id === 'hands' ? 0.22 : 0.12;
    spinBoost = reduced ? 0 : 0.55;
  }
  select(initialId);

  function render(now) {
    if (!frame.isConnected) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    elapsed += dt;
    const w = frame.clientWidth,
      h = frame.clientHeight;
    if (w && h) {
      if (canvas.style.width !== w + 'px' || canvas.style.height !== h + 'px') view.gl.setSize(w, h);
      const prop = props.get(active);
      if (prop) {
        if (!reduced && !grab) {
          yaw += dt * (0.42 + spinBoost * 2.2);
          spinBoost *= Math.exp(-6.5 * dt);
        }
        prop.rotation.set(pitch, yaw, reduced ? 0 : Math.sin(elapsed * 1.4) * 0.035, 'YXZ');
        prop.position.y = reduced ? 0 : Math.sin(elapsed * 1.9) * 0.008;
        const {
          radius,
          holo,
          bladeMat,
          heatMat,
          railCoreMat,
          railArcMat,
          muzzleCoreMat,
          muzzleCore,
          displays,
          oled,
        } = prop.userData;
        if (holo) {
          holo.uniforms.uAim.value = 0.85;
          holo.uniforms.uAmmo.value = 1;
          if (holo.uniforms.uCharge) holo.uniforms.uCharge.value = active === 'railgun' ? 0.35 : 0;
          holo.uniforms.uTime.value = elapsed;
        }
        if (bladeMat) bladeMat.uniforms.uTime.value = elapsed;
        if (heatMat) {
          heatMat.uniforms.uHeat.value = 0.36 + 0.14 * Math.sin(elapsed * 2.2);
          heatMat.uniforms.uCharge.value = 0.22 + 0.12 * Math.sin(elapsed * 3.1);
          heatMat.uniforms.uTime.value = elapsed;
        }
        if (railCoreMat) {
          railCoreMat.uniforms.uCharge.value = 0.34 + 0.12 * Math.sin(elapsed * 2.4);
          railCoreMat.uniforms.uHeat.value = 0.12;
          railCoreMat.uniforms.uTime.value = elapsed;
        }
        if (railArcMat) {
          railArcMat.uniforms.uCharge.value = 0.38;
          railArcMat.uniforms.uHeat.value = 0.12;
          railArcMat.uniforms.uTime.value = elapsed;
        }
        if (muzzleCoreMat && muzzleCore) {
          muzzleCoreMat.uniforms.uCharge.value = 0.24;
          muzzleCoreMat.uniforms.uTime.value = elapsed;
          muzzleCore.scale.setScalar(0.32);
        }
        if (displays) for (const d of displays) d.uniforms.uTime.value = elapsed;
        if (oled) {
          oled.uniforms.uTime.value = elapsed;
          oled.uniforms.uMelee.value = active === 'hands' || active === 'knife' ? 1 : 0;
        }
        camera.aspect = w / h;
        const dist = radius * (camera.aspect > 1.8 ? 2.85 : 3.45);
        camera.position.set(0, 0.02, dist);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
      }
      view.gl.clear();
      view.gl.render(scene, camera);
    }
    raf = requestAnimationFrame(render);
  }
  render(last);

  return {
    select,
    dispose() {
      cancelAnimationFrame(raf);
      canvas.onpointerdown = canvas.onpointermove = canvas.onlostpointercapture = null;
      scene.background.dispose();
      for (const p of props.values()) {
        p.traverse((o) => {
          if (o.isMesh) {
            o.geometry?.dispose();
            if (o.userData.dynamic) o.material?.dispose();
          }
        });
      }
      canvas.remove();
      view.resize();
    },
  };
}
