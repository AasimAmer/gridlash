import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';

const base = process.env.GAME_URL || 'http://localhost:5173';
const errors = [];
const observedReloads = [];
let sawAim = false;
const movement = new Set();
const b = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
const createPlayer = async (name) => {
  const p = await b.newPage({ viewport: { width: 1000, height: 640 } });
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errors.push(e.stack));
  if (name === 'Echo') {
    p.on('websocket', (ws) =>
      ws.on('framereceived', ({ payload }) => {
        if (typeof payload !== 'string' || !payload.startsWith('{')) return;
        const { type, detail } = JSON.parse(payload);
        if (type !== 'snapshot') return;
        const remote = detail.players.find((player) => player.name === 'Cypher');
        if (remote?.sprint > 0.6) movement.add('run');
        if (remote?.airborne && remote.y > 0.6) movement.add('jump');
        if (movement.has('jump') && remote?.y === 0 && !remote.airborne) movement.add('land');
        if (remote?.sliding) movement.add('slide');
        if (remote?.crouched) movement.add('duck');
        if (remote?.weapon === 'sniper' && remote.aim > 0.75) sawAim = true;
        if (remote?.weapon === 'sniper' && remote.reloadingUntil > detail.time) {
          observedReloads.push(remote.reloadingUntil - detail.time);
        }
      }),
    );
  }
  await p.goto(base);
  await p.locator('#profile').click();
  await p.fill('#callsign', name);
  await p.click('#confirm');
  await p.click('#multiplayer');
  return p;
};
try {
  const host = await createPlayer('Cypher');
  await host.click('#create-room');
  const code = await host.locator('.room-code strong').textContent();
  assert.match(code, /^[A-F0-9]{6}$/);
  const guest = await createPlayer('Echo');
  await guest.fill('#code', code);
  await guest.click('#join-room');
  await expect(host.locator('.team-list.red')).toContainText('Echo');
  await guest.click('#switch-team');
  await expect(host.locator('.team-list.blue')).toContainText('Echo');
  await expect(host.locator('#start-room')).toBeDisabled();
  await guest.click('#switch-team');
  await expect(host.locator('.team-list.red')).toContainText('Echo');
  await expect(host.locator('#start-room')).toBeEnabled();
  await host.selectOption('#room-map', 'relay');
  await expect(guest.locator('#room-map')).toHaveValue('relay');
  await host.click('#room-browse');
  await host.click('[data-map=foundry]');
  await host.click('#launch');
  await expect(guest.locator('#room-map')).toHaveValue('foundry');
  await host.click('#start-room');
  for (const p of [host, guest]) {
    await expect(p.locator('#hud')).toBeVisible();
    await expect(p.locator('#hud-map')).toContainText('FOUNDRY');
    await expect(p.locator('#match-goal')).toHaveText('FIRST TO 40');
  }
  console.log('Two independent browser sessions joined with the same code and map');
  await host.bringToFront();
  await host.keyboard.press('v');
  await expect(host.locator('#weapon-name')).toHaveText('K-01');
  await host.mouse.down({ button: 'right' });
  await host.keyboard.press('3');
  await expect(host.locator('#weapon-name')).toHaveText('SR-1');
  await expect(host.locator('#scope')).toBeVisible();
  await expect.poll(() => sawAim, { timeout: 2500 }).toBe(true);
  await host.mouse.down();
  await host.mouse.up();
  await expect(host.locator('#blue-score')).toHaveText('01');
  await expect(guest.locator('#red-score')).toHaveText('01');
  await expect(guest.locator('#health')).toHaveText('0');
  await host.mouse.up({ button: 'right' });
  await host.keyboard.press('r');
  await expect(host.locator('#reload-indicator')).toHaveText('RELOADING');
  await expect(host.locator('#ammo')).toHaveText('05');
  assert.ok(observedReloads.length > 1 && observedReloads[0] > observedReloads.at(-1));
  await expect(guest.locator('#health')).toHaveText('100');
  console.log('Networked hit, mirrored score, reload timing, death and respawn passed');
  await host.keyboard.down('ShiftLeft');
  await host.keyboard.down('d');
  await expect.poll(() => movement.has('run')).toBe(true);
  await host.keyboard.down('c');
  await expect.poll(() => movement.has('slide')).toBe(true);
  await host.keyboard.press('Space');
  await host.keyboard.up('c');
  await host.keyboard.up('ShiftLeft');
  await host.keyboard.up('d');
  await expect.poll(() => movement.has('land')).toBe(true);
  movement.delete('duck');
  await host.keyboard.down('c');
  await expect.poll(() => movement.has('duck')).toBe(true);
  await host.keyboard.up('c');
  console.log('Guest received sprint, slide, jump, landing and crouch states');
  await guest.close();
  await expect(host.locator('#outcome-title')).toHaveText('Victory');
  await expect(host.locator('#death-screen')).toBeHidden();
  await expect(host.locator('.outcome')).toContainText('opposing team left');
  await host.click('#again');
  await expect(host.locator('.room-code strong')).toHaveText(code);
  await host.click('#leave');
  await host.reload();
  await expect(host.locator('#profile-name')).toHaveText('Cypher');
  await host.click('[data-nav=stats]');
  await expect(host.locator('.summary-stats').first()).toContainText('1WINS');
  console.log('Return to room, saved stats and profile passed');
} finally {
  if (errors.length) console.error(errors);
  await b.close();
}
assert.deepEqual(errors, []);
