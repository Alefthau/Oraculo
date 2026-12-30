import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/screens.css';
import './styles/metadata.css';
import './styles/reader.css';
import './styles/pdf-reader.css';
import './styles/comic-reader.css';
import './styles/shared.css';
import './styles/diary.css';
import './styles/cloud.css';
import './styles/tools.css';
import './styles/home.css';
import { App } from './app/App';
import { initInstallPrompt } from './pwa/installPrompt';
import { registerEpubReader } from './reader/epub/register';
import { registerPdfReader } from './reader/pdf/register';

initInstallPrompt();
registerEpubReader();
registerPdfReader();

const container = document.getElementById('root');
if (!container) {
  throw new Error('No se encontró el elemento #root en index.html');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
