import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { icon } from '../src/ui.js';
const folder = 'final/Y8/Achievements';
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 64, height: 64 } });
  for (const [name, symbol, color] of [
    ['First-Win', 'trophy', '#ffc330'],
    ['On-a-Roll', 'bolt', '#0dcfe5'],
    ['Last-Standing', 'waves', '#ff344f'],
    ['Overdrive', 'timer', '#ba65ff'],
  ]) {
    await page.setContent(`<style>
body{margin:0;display:grid;place-items:center;background:linear-gradient(120deg,#112956,#060b22);color:#fff}
main{display:grid;place-items:center;position:relative;width:64px;height:64px;background:radial-gradient(${color}55, transparent 82%)}
main:before {content:"";position:absolute;inset:3px;clip-path:polygon(50% 0,95% 24%,95% 76%,50% 100%,5% 76%,5% 24%,50% 0,50% 5%,10% 27%,10% 73%,50% 95%,90% 73%,90% 27%,50% 5%);background:${color}}
svg{width:35px;height:35px;stroke-width:1.9;filter:drop-shadow(0 1px 3px ${color})}
</style><main>${icon(symbol)}</main>`);
    await page.screenshot({ path: folder + '/' + name + '.png' });
  }
} finally {
  await browser.close();
}
