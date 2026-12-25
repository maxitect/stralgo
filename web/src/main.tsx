import { setNonce } from 'get-nonce';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import './globals.css';

// For the style that stops a page scrolling behind a sheet, which the content security policy must know
const nonce = document.querySelector<HTMLMetaElement>('meta[property=csp-nonce]')?.nonce;
if (nonce) setNonce(nonce);

createRoot(document.getElementById('root')!).render(<App />);
