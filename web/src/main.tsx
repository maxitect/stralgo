import { setNonce } from 'get-nonce';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import './globals.css';
import { followAddress } from './title/overlay';

// For the style that stops a page scrolling behind a sheet, which the content security policy must know
const nonce = document.querySelector<HTMLMetaElement>('meta[property=csp-nonce]')?.nonce;
if (nonce) setNonce(nonce);

followAddress();
createRoot(document.getElementById('root')!).render(<App />);
