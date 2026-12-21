import { installSarabanApiShim } from './saraban/apiShim';
installSarabanApiShim();

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const mountNode = document.getElementById('surveys-root') || document.getElementById('saraban-root') || document.getElementById('root');
if (mountNode) {
  createRoot(mountNode).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
