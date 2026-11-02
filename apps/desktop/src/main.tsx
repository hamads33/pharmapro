import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrandingProvider } from './lib/branding';
import { App } from './App';
import './styles.css';
import { applyTheme } from './lib/theme';

applyTheme();
window
  .matchMedia?.('(prefers-color-scheme: dark)')
  .addEventListener?.('change', () => applyTheme());

const root = document.getElementById('root');
if (!root) throw new Error('Root element missing');
createRoot(root).render(
  <StrictMode>
    <BrandingProvider>
      <App />
    </BrandingProvider>
  </StrictMode>,
);
