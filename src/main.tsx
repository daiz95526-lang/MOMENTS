import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/fonts-core.css';
import './styles/global.css';
import { App } from './App';

// Public-network-first font budget (Phase 09.2-C-R1):
// `fonts-core.css` loads only Inter Variable (Latin) + the single compact 472-glyph
// `Noto Serif SC` core WOFF2 subset. Body CJK uses crisp zero-network OS fonts
// (PingFang SC / Microsoft YaHei) so extended CJK WOFF2 slices (1.75 MB / 32+ requests)
// never flood HTTP/2 or starve route chunks, hero photography, or 3D Earth textures.

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
