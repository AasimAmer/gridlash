// Platform & GPU capability profile used to pick non-degrading rendering paths
// (e.g. avoiding Adreno/Mali RGBA16F MSAA GMEM spills on Android via inline FXAA).
export function detectPlatformPerf(gl = null, env = {}) {
  const nav = env.navigator ?? globalThis.navigator;
  const ua = String(env.userAgent ?? nav?.userAgent ?? '');
  const platform = String(nav?.platform ?? '');
  const maxTouch = Number(nav?.maxTouchPoints ?? 0);
  const coarse =
    typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia('(pointer: coarse)').matches : false;

  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouch > 1);
  const isMobile = isAndroid || isIOS || (coarse && maxTouch > 0);

  let gpuRenderer = String(env.gpuRenderer ?? '');
  if (!gpuRenderer && gl?.getContext) {
    try {
      const ctx = gl.getContext();
      const dbg = ctx.getExtension?.('WEBGL_debug_renderer_info');
      if (dbg) gpuRenderer = String(ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
    } catch {}
  }

  const isAdreno = /Adreno/i.test(gpuRenderer);
  const isMali = /\bMali\b|Immortalis/i.test(gpuRenderer);
  const isAppleGpu = /Apple\s*GPU|Apple\s*M\d|Apple\s*A\d/i.test(gpuRenderer);

  return {
    isAndroid,
    isIOS,
    isMobile,
    gpuRenderer,
    isAdreno,
    isMali,
    isAppleGpu,
    // On Android (ANGLE -> OpenGL ES / Vulkan on Adreno/Mali), multisampled HalfFloatType
    // FBOs spill out of tile GMEM to DRAM. Use samples: 0 + zero-pass inline FXAA instead.
    useFboMsaa: !isAndroid,
    mobileShadowCap: 1536,
    maxAnisotropy: isMobile ? 4 : 8,
    // Pace Android >75Hz displays down to a locked 60 FPS when sustained frame times > 13.5ms
    // so devices stay cool instead of thermally oscillating between 45 and 105 FPS.
    enableThermalHalfSync: isAndroid,
  };
}
