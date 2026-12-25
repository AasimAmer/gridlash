// Render the game's own key art and vector wordmark at the two portals' target sizes.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage();
  await page.goto(process.env.GAME_URL || 'http://localhost:5173');
  const logo = await page.locator('h1 svg').evaluate((el) => el.outerHTML);
  for (const [portal, slots] of Object.entries({
    CrazyGames: [
      [1920, 1080, 'Landscape'],
      [800, 1200, 'Portrait'],
      [800, 800, 'Square'],
    ],
    Y8: [
      [1920, 1080, 'Landscape'],
      [1080, 1920, 'Portrait'],
      [760, 570, 'Game-card'],
    ],
  })) {
    const folder = 'final/' + portal + '/Media';
    mkdirSync(folder, { recursive: true });
    for (const [w, h, slot] of slots) {
      const wide = w / h > 1.5;
      for (const art of portal === 'Y8' ? ['elimination', 'overdrive', 'survival'] : ['elimination']) {
        const pos = { elimination: 64, overdrive: 69, survival: 73 }[art];
        await page.setViewportSize({ width: w, height: h });
        const url = new URL(art + '.jpg', page.url()).href;
        await page.setContent(`<style>
         body{margin:0;background:#051237}
         img,main{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:${pos}% center}
         main{background:${wide ? 'linear-gradient(90deg,#0710298c,transparent 47%)' : 'linear-gradient(0deg,#020b27ed,#041738a6 17%,transparent 40%)'}}
         svg{position:absolute;left:${wide ? 5 : 10}%;width:${wide ? 37 : 80}%;color:white;filter:drop-shadow(0 .45vw .6vw #030c2780);${wide ? 'top:50%;transform:translateY(-50%)' : 'bottom:10%'}}
       </style><img src="${url}"><main>${logo}</main>`);
        await page.evaluate(async () => {
          const svg = document.querySelector('svg');
          svg.querySelector('path').remove();
          svg.setAttribute('viewBox', '69 0 409 64');
          await document.images[0].decode();
        });
        await page.screenshot({ path: folder + '/' + slot + '-' + art + '.jpg', quality: 97 });
      }
    }
  }
} finally {
  await browser.close();
}
