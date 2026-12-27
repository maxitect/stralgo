import type { Context } from 'hono';

// The service worker of the notifications (SPEC §8.3). It keeps no page and no answer: it shows what is pushed and
// opens the notification centre when that is tapped. Every push shows a notification, since a phone takes the
// permission away from a site whose push shows none. They carry no tag, so that none takes the place of one not read;
// the notification centre clears them
const script = `self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('push', (event) => {
  let title = 'Something new is waiting for you.';
  try {
    title = event.data.json().title || title;
  } catch {
    // Shown with the words above
  }
  event.waitUntil(self.registration.showNotification(title, { icon: '/icons/icon-192.png' }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow('/notifications'));
});
`;

/** Served from the root, so that it may take notifications for every page. A browser asks again for each new copy. */
export const serviceWorker = (c: Context) =>
  c.body(script, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
