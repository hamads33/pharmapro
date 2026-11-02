import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrandingProvider } from './lib/branding';
import { App } from './App';
import './styles.css';
import { applyCachedTheme } from './lib/themes';
import { AppearanceProvider } from './lib/appearance';

// Before first paint: the last theme this computer showed (no flash on start).
applyCachedTheme();

const root = document.getElementById('root');
if (!root) throw new Error('Root element missing');
createRoot(root).render(
  <StrictMode>
    <AppearanceProvider>
      <BrandingProvider>
        <App />
      </BrandingProvider>
    </AppearanceProvider>
  </StrictMode>,
);
