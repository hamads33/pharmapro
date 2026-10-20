import type { BrowserWindowConstructorOptions } from 'electron';

/** Renderer origins that may talk to the main process. */
export function createTrustedUrlCheck(devServerUrl: string | undefined) {
  const devOrigin = devServerUrl ? new URL(devServerUrl).origin : null;
  return (url: string): boolean => {
    if (!url) return false;
    try {
      const parsed = new URL(url);
      if (devOrigin && parsed.origin === devOrigin) return true;
      return parsed.protocol === 'file:' && parsed.pathname.endsWith('/renderer/index.html');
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
