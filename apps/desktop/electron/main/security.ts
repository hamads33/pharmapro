import type { BrowserWindowConstructorOptions } from 'electron';

/** Renderer origins that may talk to the main process. */
export function createTrustedUrlCheck(devServerUrl: string | undefined, rendererFileUrl?: string) {
  const devOrigin = devServerUrl ? new URL(devServerUrl).origin : null;
  return (url: string): boolean => {
    if (!url) return false;
    try {
      const parsed = new URL(url);
      if (devOrigin && devOrigin !== 'null') return parsed.origin === devOrigin;
      parsed.hash = '';
      parsed.search = '';
      return parsed.protocol === 'file:' && parsed.href === rendererFileUrl;
    } catch {
      return false;
    }
  };
}

/** Locked-down renderer: no Node, isolated context, OS sandbox, no webviews (PRD §8). */
export function secureWebPreferences(
  preloadPath: string,
): BrowserWindowConstructorOptions['webPreferences'] {
  return {
    preload: preloadPath,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    spellcheck: false,
    navigateOnDragDrop: false,
  };
}
