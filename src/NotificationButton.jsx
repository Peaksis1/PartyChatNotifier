
import { useState } from "react";
import { doc, setDoc, serverTimestamp } from "firebase/firestore";

import { enableNotifications } from "./notifications";
import { db } from "./firebase";

function getDeviceId() {
    let deviceId = localStorage.getItem("ktbl_device_id");

    if (!deviceId) {
        deviceId = crypto.randomUUID();
        localStorage.setItem("ktbl_device_id", deviceId);
    }

    return deviceId;
}

export default function NotificationButton({ groupId, user }) {
    const [status, setStatus] = useState("");
    const [loading, setLoading] = useState(false);

    async function handleEnable() {
        try {
            if (!groupId || !user?.uid) {
                throw new Error("Group or user information is missing.");
            }

            setLoading(true);
            setStatus("Enabling notifications...");

            console.log("NOTIFICATION SETUP STARTING:", {
                groupId,
                uid: user.uid
            });

            const token = await enableNotifications();

            console.log("FCM TOKEN GENERATED SUCCESSFULLY");

            const deviceId = getDeviceId();

            const deviceRef = doc(
                db,
                "groups",
                groupId,
                "members",
                user.uid,
                "devices",
                deviceId
            );

            console.log("SAVING FCM DEVICE TOKEN:", {
                groupId,
                uid: user.uid,
                deviceId
            });

            await setDoc(deviceRef, {
                token,
                platform: navigator.userAgent,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            });

            console.log("FCM DEVICE TOKEN SAVED SUCCESSFULLY");

            setStatus("Notifications enabled on this device! 🎮");
        } catch (error) {
            console.error("NOTIFICATION SETUP ERROR:", error);
            setStatus(error.message || "Could not enable notifications.");
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="notification-button-wrapper">
            <button
                className="btn btn-secondary"
                onClick={handleEnable}
                disabled={loading}
            >
                {loading ? "Enabling..." : "🔔 Enable notifications"}
            </button>

            {status && (
                <p className="notification-status">{status}</p>
            )}
        </div>
    );
}
