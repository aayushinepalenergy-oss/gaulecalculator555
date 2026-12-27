/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging-compat.js');

(function initGauleFcmServiceWorker() {
  try {
    const url = new URL(self.location.href);
    const params = url.searchParams;
    const config = {
      apiKey: params.get('apiKey') || '',
      authDomain: params.get('authDomain') || '',
      projectId: params.get('projectId') || '',
      storageBucket: params.get('storageBucket') || '',
      messagingSenderId: params.get('messagingSenderId') || '',
      appId: params.get('appId') || '',
    };

    if (!config.apiKey || !config.projectId || !config.messagingSenderId || !config.appId) {
      return;
    }

    if (!firebase.apps.length) {
      firebase.initializeApp(config);
    }

    const messaging = firebase.messaging();
    messaging.onBackgroundMessage(function (payload) {
      const data = (payload && payload.data) || {};
      const notif = (payload && payload.notification) || {};
      const title = notif.title || data.title || 'GAULE Calculator';
      const body = notif.body || data.message || 'You have a new notification.';

      return self.registration.showNotification(title, {
        body: body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: data.notificationId || 'gaule-notification',
        data: {
          notificationId: data.notificationId || '',
          conversationId: data.conversationId || data.ticketId || '',
          relatedModule: data.relatedModule || 'home',
        },
      });
    });
  } catch {
    // Graceful no-op when messaging config is absent
  }
})();

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const targetQuery = data.conversationId
    ? '/?notification_ticket=' + encodeURIComponent(String(data.conversationId))
    : '/?open_notifications=1';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (clientList) {
        for (var i = 0; i < clientList.length; i += 1) {
          var client = clientList[i];
          if ('focus' in client) {
            if ('navigate' in client && data.conversationId) {
              return client.navigate(targetQuery).then(function (c) {
                return c ? c.focus() : undefined;
              });
            }
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetQuery);
        }
        return undefined;
      })
  );
});
