# Gridlash

An HTML5 arena FPS for desktop and touch screens. Play solo against red training units or host private matches for two to eight players. The game uses Three.js, WebGL 2 and Web Audio. All models and arenas are generated from code. The lobby illustration, [mode artwork](docs/mode-art.md) and pre-rendered equipment and arena views are bundled with the game.

## Publisher packages

[Gridlash submission guide](final/Release.md) · [Listing text and controls](final/Store-copy.md)

Run `npm run release` to rebuild both clients with WebRTC peer hosting. A six-character room ID uses free PeerJS signaling. Direct LAN uses manual pairing without a broker. For both options the host must stay connected. See [pairing instructions](final/Release.md#rooms-and-rebuilds). To preview the same multiplayer menu locally, use `npm run dev:peer` and open http://127.0.0.1:5198.

## Play locally

Use Node 20.19+ or Node 22.12+ and npm. In the project folder, run these once dependencies need installing.

```sh
npm ci
npm start
```

Open [the lobby](http://localhost:5173). One command starts the web client on port 5173 and the room service on 2567. Ctrl+C stops both. To play on a LAN, open the Network URL printed by Vite on the other computer and use the same room ID.

| Mode | Objective |
| --- | --- |
| Elimination | Score 40 kills before the bots reach 40. Respawns restore your starting loadout. |
| Gun Circuit | Complete three six-weapon rotations. Every kill changes your weapon, and death keeps your current stage. |
| Survival | Clear eight waves of two to nine bots. Later waves bring in reinforcements, keeping at most six bots active. Health and ammo refill between waves. A death ends the run. |
| [Overdrive](public/overdrive.jpg) | Earn at least 1,500 points in 90 seconds. The last 15 seconds count double. |
| Versus | Create a room, give a friend the six-character ID and start with at least one player on each team. First to 40 wins. Players can rematch in the same room. |

### Overdrive score challenges

An elimination earns 100 points, or 125 for a headshot. Chain eliminations less than seven seconds apart for up to 4× points. At 4×, movement speeds up for the remaining chain. Death resets the multiplier. The clock continues through respawns and stops while paused. You have the full 90 seconds to improve your score even after reaching the target. **Stats** shows your best scores for the current difficulty on each map.

Select **Copy challenge** on the [results screen](docs/vector-overdrive.jpg) after scoring points. Your friend can paste the message or its code into **Multiplayer** and choose **Play challenge**. They play solo against bots on the same map and difficulty and must beat your score. Selecting **Play again** retries the same challenge. Codes contain a map, difficulty and score for friendly competition. They carry no account details and have no verification or ranking.

### Arenas

[Watch the original central routes](docs/vector-arenas.mp4). The extended arenas add staging areas, raised flanks and a ramp at each end. Grid measures 48 × 72 m, Relay 48 × 68 m and Foundry 52 × 80 m. The nearest opening bot starts 52 m, 50 m and 56 m away respectively. Later reinforcements draw from positions ranked by distance, cover and spacing.

| Arena | Elevated routes | Ground routes |
| --- | --- | --- |
| [Grid](public/grid.jpg) | Four ramps connect the two side decks and a 3.6 m skybridge. | Pass below the crossing through the blue supports or loop around the galleries. |
| [Relay](public/relay.jpg) | Four staggered ramps lead to a 3.55 m loop around the violet reactor. | Follow the columns under the loop or take the outer passages. |
| [Foundry](public/foundry.jpg) | Eight ramps lead to 1.9 m service terraces and 3.25 m machine banks linked beneath the cranes. | Run the central underpass or follow the side ducts between the two levels. |

The arrows on the minimap and overhead layouts point uphill. Cyan shading marks elevated routes. On the minimap, a small chevron above or below a player marker indicates a difference in elevation.

Each map has four of each station. A green cross restores up to 40 HP. A gold bolt increases movement speed by 22% for eight seconds. Walk over either to collect it. Pickups return after 16 seconds and are shared in Versus. A purple pad launches you about five meters upward. Step away and return to launch again.

### Combat and results

[Hit confirmation](docs/vector-action.jpg) and [the elimination sweep](docs/vector-dissolve.jpg) use distinct colors for hits and final blows. A [respawn countdown](docs/vector-respawn.jpg) shows who eliminated you and when you return. Survival ends on death. Completed matches show a [victory](docs/vector-victory.jpg) or [defeat](docs/vector-defeat.jpg) with the reason, score or waves cleared, performance and XP. These example captures use staged matches in the game renderer.

### Operators

Select **Operators** in the lobby to inspect the [player and bot](docs/vector-operators.jpg). Drag or use the arrow keys to rotate. **Full body** and **Close-up** change the framing. The viewer uses the same rig and armor as gameplay. Solo opponents wear red. In Versus, blue always identifies your side and red the opposing side.

With the development server running, `node tests/operators.mjs` renders both characters, checks their animation transforms in each arena and refreshes the comparison image and team portraits.

### Solo bots and first-person animation

[Watch bot routes and equipment changes](docs/vector-routes-swaps.mp4). Grid and Relay use an overhead camera with each bot’s current movement decision. The final Foundry sequence shows equipment changes in slow motion. The preview uses a stationary observer with damage disabled. Run `node tests/routesPreview.mjs` with the development server running to record it again.

Bots share sightings, investigate approximate sound locations and search elsewhere after losing contact. They evaluate ground routes, side approaches and upper decks, giving preference to ramps teammates have left open. A cover choice needs a concealed position and a way to peek. Their crouch changes the visible pose, sight height and hit volume together.

The first-person bracers have raised cobalt panels, white inlays and inset lighting. Switching to empty hands brings the knuckles together. The wrists and fingers relax independently when idle. The knife enters from a different angle after empty hands, and each gun has a distinct settling motion. These gestures yield to aiming, attacks and reloads.

### Setting up a match

Choose **Play solo** to launch the current setup. The separate **Multiplayer** button opens a [room and challenge menu](docs/vector-multiplayer.jpg). The host chooses an arena and a cap of one to four players per team. The host can start as soon as each team has a player. Share the six-character ID or copy an invite link where supported. Guests can paste either in the join field. In the [private lobby](docs/vector-room.jpg), you can switch to any side with an open slot before play starts. If your connection drops, choose **Rejoin room** while another player is still there. On the dedicated service the host role transfers when the host disconnects. In browser-hosted rooms the match ends when the host leaves. The room map and challenges leave your saved solo setup intact. Open either illustrated panel to browse all five modes or all three arenas. Your mode and map are saved when you return to the lobby or start a match. Use **Ground view** for a second camera angle and **View layout** to see the opening positions for the selected mode. The layout also appears in the pause menu.

The arrow keys cycle through cards. With a card focused, Enter advances from mode to map, then launches the match or opens room setup. Escape closes the current view. The solo options let you change bot difficulty and pick a starting loadout or inspect the Gun Circuit sequence. In Versus the host previews maps and applies the choice to everyone in the room.

## Controls

On a phone or tablet, turn the device sideways for the widest view. Drag the [movement stick](docs/gridlash-touch.jpg) to walk or run. Push above its outer ring to sprint and hold crouch to slide. Swipe the open area to look. Drag the large fire button to track while shooting, or use the second fire button while aiming with the other thumb. Tap the crosshair to aim, the double arrows to swap or a weapon in the bottom row to equip it. Hold the chart for scores. The pause button opens the match menu.

Open **Controls** on a touch device to change look speed, button size, stick side, hold or toggle aiming, and the second fire button. Tap **Apply** to save. New mobile profiles start with Performance graphics.

Open [Controls](docs/vector-controls.jpg) in the lobby or match menu. Choose a slot and press a key or mouse button. The wheel can trigger discrete actions. Assign up to three inputs per action. Delete clears an alternate. Escape cancels capture and remains available to leave pointer lock. Select **Apply controls** to save. **Reset defaults** also needs **Apply controls**.

Sprint, then hold crouch to [slide](docs/vector-slide.jpg). Steer gently while sliding. Release crouch to stand, jump to break out or keep holding to finish in a crouch.

| Input | Action |
| --- | --- |
| WASD, Shift, Space, C or Ctrl | Move, sprint, jump, crouch |
| Shift while moving, then hold C, Ctrl or X | Slide |
| Mouse, left click, right click | Look, attack, aim |
| 1 / 2 / 3 / 4 | Pistol, automatic rifle, sniper, marksman rifle |
| 5 or V / 6 | Knife, bare hands |
| Wheel, Q, R | Cycle, quick swap, reload |
| Tab, Escape or P | Scoreboard, match menu |

Hold left click to fire the automatic rifle or chain alternating knife swings and punches. The other guns use single taps. Melee hits register as the hand or blade reaches its target. Switching interrupts a reload. When pointer capture is unavailable, drag to turn. Opening the match menu pauses solo play. A network match continues for everyone.

Use Settings for sensitivity, vertical field of view, sound, difficulty and graphics. The performance preset lowers rendering resolution on high-density screens and disables dynamic shadows. Stats track completed rounds and XP. Local play saves in the browser.

## Player movement

[Watch the six sprint poses, jumps, crouches and landings](docs/vector-movement.mp4). Hold Shift to sprint and C or Ctrl to crouch. Space works up to 145 ms before landing or 78 ms after stepping off an edge. Releasing a direction brakes quickly on the ground and preserves momentum in the air. Full aim removes stride sway.

The controller in `src/movement.js` measures distance after collision resolution to synchronize footsteps and hand motion. The six first-person poses are in `src/sway.js`. The room server relays sprint and airborne states for third-person animation.

## Switching and aiming

[Watch the four draws at normal speed and quarter speed](docs/vector-handling.mp4). Press V for the knife and Q to return to the previous slot. Holding right-click through the switch starts aiming during the draw. The knife-to-gun delay is 65 ms, and other swaps take 85 ms before input can take effect. The remaining hand motion can finish while you play. Existing weapon cooldowns still apply on the room server.

The timing and camera transitions live in `src/handling.js`. The pose curves live in `src/draw.js`. Deploy the updated room server alongside the client to sync Versus aim poses and quick draws.

## Reload animations

[Watch the four reloads with game audio](docs/vector-reloads.mp4). The P-12 has a quick palm catch, the AR-30 has a heavier cell swap and fingertip tap, the DMR-14 spins an amber disc, and the SR-1 rolls sideways for a right-handed exchange. The clips run at match speed.

The procedural models live in `src/equipment.js`. The hand poses, scene props and sound cues follow one animation clock using each weapon's existing duration in `src/config.js`. Edit first-person motion in `src/reloads.js`, finger joints in `src/gloves.js`, sound in `src/audio.js` and Versus avatar motion in `src/locomotion.js`. Run `node tests/reloadPreview.mjs` against the local development server to regenerate the video.

## Sound

[Listen to the 20-second stereo preview](docs/vector-sound.wav) with headphones. The first 11 seconds cycle through the P-12, AR-30, DMR-14 and SR-1, including reloads. Knife and glove sounds lead into body hits, head hits and eliminations. Local steps change from ground to metal at 15 seconds. At 16 seconds a bot approaches from the left and crosses to the right.

In **Settings**, **Other Footsteps** adjusts bots and remote players from 0 to 150% independently of your own steps. Master volume and platform mute apply to the entire mix. Raised walkways and ramps above 0.06 game units use the metallic sound. Each step stays at the foot contact point as you move. The camera sets the listening direction, with headphone spatialization on supported browsers and stereo panning as a fallback. Walls reduce volume and high frequencies.

The game synthesizes and caches original effects in `src/soundDesign.js`. `src/audio.js` handles playback, spatial cues and room reflections. The preview WAV is outside the game package.

## Build and verification

- `npm run build` produces a relative-path HTML5 client in `dist/`.
- `npm run package` also archives the contents of `dist/` to `gridlash-html5.zip` with index.html at the archive root. It also builds `gridlash-room-server.zip` for separate hosting. Requires the zip command.
- `npm test` checks reload motion and cancellation, glove joints, mode progression, collision, navigation, room rules with real WebSocket clients and platform adapters with simulated SDKs.
- With `npm start` running, `node tests/audio.mjs` renders stereo checks in Chrome for distance, turning, cover, crouching, simultaneous steps and mute. Append `--preview` to regenerate the WAV.
- With `npm start` running, use `npm run test:menu`, `npm run test:solo` and `npm run test:online` for the Chrome browser smoke tests. Set `GAME_URL` for a different client URL.
- With `npm run dev:peer` running, use `node tests/touch.mjs` for multitouch gestures, slide and layout checks, `node tests/touch-tap.mjs` for Chromium and WebKit touch, and `node tests/results.mjs` for simulated SDK breaks at victory and defeat. These checks use local browser sessions. Test on a physical phone before release.
- With the default development server running, `node tests/combat.mjs` checks effects and match results. `node tests/traversal.mjs` checks rebinding, persistence, opening distances, slides and pickups. Set `SNAP=1` to capture frames in /tmp.
- Run `node tests/overdrive.mjs` against the development server to check scoring, records, portal layouts and challenge replay. Run `node tests/portal.mjs` to exercise a simulated CrazyGames SDK with the local room server.
- The image generators in tests/thumbnails.mjs and tests/arsenal.mjs use the local development server and Chrome to render previews from the game geometry.

## Hosting

The static client zip and the Node room server are separate deliverables. Deploy the updated server and client together to enforce team size limits and use matching ramp and deck geometry. The included Dockerfile runs the room service with a default port of 2567. A public dedicated deployment needs a reachable secure WebSocket service. The peer release works without one. Set `VITE_MULTIPLAYER_URL` before building. For portal-specific builds use `VITE_PLATFORM=crazygames` or `VITE_PLATFORM=y8`, with `VITE_Y8_APP_ID` and `VITE_Y8_GAME_ID` for Y8. The [hosting and SDK guide](docs/PLATFORMS.md) explains invite links, account saves, publisher settings and verification limits.
