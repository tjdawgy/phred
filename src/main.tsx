import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { initRoute } from './router';
import './styles.css';

registerSW({ immediate: true });
initRoute(); // every launch opens Today, unless opened with a deep link

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
