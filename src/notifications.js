
import {
    getMessaging,
    getToken,
    isSupported
} from "firebase/messaging";

import app from "./firebase";

export async function enableNotifications() {
    try {
        console.log("NOTIFICATION SETUP: Checking browser support...");

        if (!("serviceWorker" in navigator)) {
            throw new Error("This browser does not support service workers.");
        }

        if (!("Notification" in window)) {
            throw new Error("Notifications are not supported by this browser.");
        }

        const supported = await isSupported();

        console.log("FIREBASE MESSAGING SUPPORTED:", supported);

        if (!supported) {
            throw new Error(
                "Firebase notifications are not supported on this device/browser."
            );
        }

        if (!import.meta.env.VITE_FIREBASE_VAPID_KEY) {
            throw new Error("Missing VAPID key in .env.local.");
        }

        let permission = Notification.permission;

        if (permission !== "granted") {
            permission = await Notification.requestPermission();
        }

        console.log("NOTIFICATION PERMISSION:", permission);

        if (permission !== "granted") {
            throw new Error("Notification permission was not granted.");
        }

        console.log("REGISTERING FIREBASE SERVICE WORKER...");

        const registration = await navigator.serviceWorker.register(
            "/firebase-messaging-sw.js",
            {
                scope: "/"
            }
        );

        console.log("SERVICE WORKER REGISTRATION:", {
            scope: registration.scope,
            active: !!registration.active,
            installing: !!registration.installing,
            waiting: !!registration.waiting
        });

        // Wait until the service worker is activated.
        const readyRegistration = await navigator.serviceWorker.ready;

        console.log("SERVICE WORKER READY:", {
            scope: readyRegistration.scope,
            active: !!readyRegistration.active
        });

        if (!readyRegistration.active) {
            throw new Error("Service Worker did not become active.");
        }

        const messaging = getMessaging(app);

        console.log("GENERATING FCM TOKEN...");

        const token = await getToken(messaging, {
            vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY,
            serviceWorkerRegistration: readyRegistration
        });

        if (!token) {
            throw new Error("Could not generate a notification token.");
        }

        console.log("FCM TOKEN GENERATED SUCCESSFULLY");

        return token;

    } catch (error) {
        console.error("NOTIFICATION SETUP FAILED:", error);
        throw error;
    }
}
