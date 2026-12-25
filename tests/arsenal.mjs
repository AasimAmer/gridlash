// Bake an inventory view of the actual 3D equipment, keeping the lobby WebGL-free.
import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { WEAPON_IDS } from '../src/config.js';
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 480, height: 200 } });
  await page.route('http://localhost:5173/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }),
  );
  await page.goto('http://localhost:5173/');
  const results = await page.evaluate(async (ids) => {
    const { ArenaView } = await import('/src/render.js');
    const view = new ArenaView();
    const scene = view.overlay;
    const { createViewWeapon } = await import('/src/models.js');
    const { WebGLRenderer, OrthographicCamera, Box3, Vector3, Group, ACESFilmicToneMapping } =
      await import('/node_modules/three/build/three.module.js');
    const images = [];
    const gl = new WebGLRenderer({ antialias: true, alpha: true });
    gl.toneMapping = ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.08;
    gl.setSize(480, 200);
    for (const id of ids) {
      const root = createViewWeapon(id),
        group = new Group();
      const {
        assembly,
        leftHand,
        rightHand,
        flash,
        trail,
        holo,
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
      if (holo) {
        holo.uniforms.uAim.value = 0.7;
        holo.uniforms.uAmmo.value = 1;
        if (holo.uniforms.uCharge) holo.uniforms.uCharge.value = id === 'railgun' ? 0.45 : 0;
      }
      if (heatMat) {
        heatMat.uniforms.uHeat.value = 0.42;
        heatMat.uniforms.uCharge.value = 0.2;
      }
      if (railCoreMat) {
        railCoreMat.uniforms.uCharge.value = 0.48;
        railCoreMat.uniforms.uTime.value = 0.5;
      }
      if (railArcMat) {
        railArcMat.uniforms.uCharge.value = 0.55;
        railArcMat.uniforms.uTime.value = 0.5;
      }
      if (muzzleCoreMat && muzzleCore) {
        muzzleCoreMat.uniforms.uCharge.value = 0.35;
        muzzleCore.scale.setScalar(0.38);
      }
      if (displays) for (const d of displays) d.uniforms.uAmmo.value = 1;
      if (oled) {
        oled.uniforms.uAmmo.value = 1;
        oled.uniforms.uMelee.value = id === 'hands' || id === 'knife' ? 1 : 0;
      }
      if (id === 'hands') {
        group.add(leftHand, rightHand, leftHand.userData.arm, rightHand.userData.arm);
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
        group.add(assembly);
        if (id === 'knife') {
          group.rotation.z = 1.24;
          group.rotation.y = 0.42;
        } else group.rotation.y = 1.18;
      }
      group.rotateOnWorldAxis(new Vector3(1, 0, 0), 0.27);
      group.rotateOnWorldAxis(new Vector3(0, 0, 1), -0.105);
      scene.add(group);
      const bounds = new Box3().setFromObject(group, true);
      group.position.sub(bounds.getCenter(new Vector3()));
      const size = bounds.getSize(new Vector3()),
        width = Math.max(size.x, size.y * 2.4) * 0.55;
      const cam = new OrthographicCamera(-width, width, width / 2.4, -width / 2.4, 0.01, 10);
      cam.position.z = 3;
      gl.clear();
      gl.render(scene, cam);
      images.push(gl.domElement.toDataURL('image/webp', 0.95).split(',')[1]);
      scene.remove(group);
    }
    return images;
  }, WEAPON_IDS);
  for (const [i, id] of WEAPON_IDS.entries())
    await writeFile('public/' + id + '.webp', Buffer.from(results[i], 'base64'));
} finally {
  await browser.close();
}
