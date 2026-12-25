// Platform & GPU capability profile used to pick non-degrading rendering paths
// (e.g. avoiding Adreno/Mali & weak integrated Windows RGBA16F MSAA spills via inline FXAA,
// and capping RGBA16F FBO MSAA to 2x on desktop to cut bandwidth 50% with crisp edges).
export function detectPlatformPerf(gl = null, env = {}) {
  const nav = env.navigator ?? globalThis.navigator;
  const ua = String(env.userAgent ?? nav?.userAgent ?? '');
  const platform = String(nav?.platform ?? '');
  const maxTouch = Number(nav?.maxTouchPoints ?? 0);
  const coarse =
    typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia('(pointer: coarse)').matches : false;

  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouch > 1);
  const isWindows = /Windows/i.test(ua);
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
  const isDiscreteGpu = /\b(RTX|GTX|RX\s*\d|Radeon Pro|Quadro|Arc\s*[AB]|TITAN|GeForce)\b/i.test(gpuRenderer);
  const isSoftwareGpu = /SwiftShader|llvmpipe|Microsoft Basic|Software/i.test(gpuRenderer);
  const isWeakIntegratedGpu =
    !isDiscreteGpu &&
    /Intel\(R\)\s*(UHD|HD)\s*Graphics|Intel\s*(UHD|HD)\s*Graphics|AMD\s*Radeon\(TM\)\s*Graphics/i.test(
      gpuRenderer,
    );
  const isIntegratedGpu =
    !isDiscreteGpu && (isWeakIntegratedGpu || /Intel|Iris|Vega|Radeon\s*Graphics/i.test(gpuRenderer));

  const useFboMsaa = !isAndroid && !isSoftwareGpu && !isWeakIntegratedGpu;
  const fboSamples = useFboMsaa ? 2 : 0;
  const shadowCap = isMobile || isIntegratedGpu || isSoftwareGpu ? 1536 : 2048;

  return {
    isAndroid,
    isIOS,
    isWindows,
    isMobile,
    gpuRenderer,
    isAdreno,
    isMali,
    isAppleGpu,
    isDiscreteGpu,
    isIntegratedGpu,
    isWeakIntegratedGpu,
    isSoftwareGpu,
    // On Android (Adreno/Mali) and weak integrated/software Windows GPUs, multisampled HalfFloatType
    // FBOs stall memory bandwidth / spill tile GMEM. Use samples: 0 + zero-pass inline FXAA instead.
    // On desktop discrete/Apple/iOS GPUs, cap at 2x MSAA (never 4x on RGBA16F).
    useFboMsaa,
    fboSamples,
    shadowCap,
    mobileShadowCap: 1536,
    maxAnisotropy: isMobile ? 4 : isIntegratedGpu ? 4 : 8,
    // Pace Android >75Hz displays down to a locked 60 FPS when sustained frame times > 13.5ms
    // so devices stay cool instead of thermally oscillating between 45 and 105 FPS.
    enableThermalHalfSync: isAndroid,
  };
}
