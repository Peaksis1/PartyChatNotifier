
/* Handle notification clicks */
self.addEventListener("notificationclick", event => {
    event.notification.close();

    const targetUrl = event.notification.data?.url || "/";

    event.waitUntil(
        clients.matchAll({
            type: "window",
            includeUncontrolled: true
        }).then(async clientList => {
            for (const client of clientList) {
                if (client.url === targetUrl && "focus" in client) {
                    return client.focus();
                }
            }

            if (clientList.length > 0) {
                const client = clientList[0];
                if ("navigate" in client) {
                    await client.navigate(targetUrl);
                }
                if ("focus" in client) {
                    return client.focus();
                }
            }

            return clients.openWindow(targetUrl);
        })
    );
});

/* Firebase compatibility SDK */
importScripts(
    "https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js"
);

importScripts(
    "https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js"
);

/* Firebase configuration */
firebase.initializeApp({
    apiKey: "AIzaSyDQwSMbpHi2R2r9OYowpOMKYDZ2NAIivFE",
    authDomain: "ktbl-d67d8.firebaseapp.com",
    projectId: "ktbl-d67d8",
    storageBucket: "ktbl-d67d8.firebasestorage.app",
    messagingSenderId: "1042170518479",
    appId: "1:1042170518479:web:a39aacb432d4d677aa50ba"
});

const messaging = firebase.messaging();

/* Handle background messages */
messaging.onBackgroundMessage(payload => {
    console.log("Background message received:", payload);

    // FCM displays notification payloads automatically.
    // This fallback is for data-only messages sent by older workers.
    if (payload.notification) return;

    const title =
        payload.data?.title || payload.notification?.title || "KTBL 🎮";

    const body =
        payload.data?.body ||
        payload.notification?.body ||
        "Someone is ready to play!";

    const options = {
        body,
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        data: {
            url: payload.data?.url || "/",
            groupId: payload.data?.groupId || null
        }
    };

    self.registration.showNotification(title, options);
});
