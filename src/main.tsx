import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { tryRecoverFromChunkError } from './utils/lazyWithRetry';
import { initRustDataEngine } from './engine/rustDataEngine';

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    tryRecoverFromChunkError();
  });
  void initRustDataEngine();
}

createRoot(document.getElementById('root')!).render(<App />);
