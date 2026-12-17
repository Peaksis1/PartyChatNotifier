
import {
    doc,
    setDoc,
    updateDoc,
    serverTimestamp
} from "firebase/firestore";

import { db } from "./firebase";

export async function sendPing(groupId, user, nickname, message) {
    const activityRef = doc(
        db,
        "groups",
        groupId,
        "activity",
        "current"
    );

    console.log("SEND PING STARTING:", {
        groupId,
        uid: user?.uid,
        nickname
    });

    await setDoc(activityRef, {
        message,
        senderUid: user.uid,
        senderNickname: nickname,
        createdAt: serverTimestamp(),
        responses: {}
    });

    console.log("PING SAVED SUCCESSFULLY");

    // Send push notifications through Cloudflare.
    try {
        const apiUrl = import.meta.env.VITE_KTBL_API_URL;

        if (!apiUrl) {
            throw new Error("Missing VITE_KTBL_API_URL.");
        }

        const idToken = await user.getIdToken();

        console.log("CALLING NOTIFICATION WORKER:", {
            groupId
        });

        const response = await fetch(`${apiUrl}/notify`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${idToken}`
            },
            body: JSON.stringify({
                groupId,
                eventType: "ping"
            })
        });

        const result = await response.json();

        if (!response.ok) {
            console.error("NOTIFICATION WORKER FAILED:", {
                status: response.status,
                result
            });
        } else {
            console.log("NOTIFICATION WORKER RESPONSE:", result);
        }
    } catch (error) {
        console.error("PUSH NOTIFICATION ERROR:", error);
    }
}

export async function respondToPing(groupId, user, responseText) {
    const activityRef = doc(
        db,
        "groups",
        groupId,
        "activity",
        "current"
    );

    console.log("RESPOND TO PING STARTING:", {
        groupId,
        uid: user?.uid,
        response: responseText
    });

    await updateDoc(activityRef, {
        [`responses.${user.uid}`]: responseText
    });

    console.log("RESPONSE SAVED SUCCESSFULLY");

    // Notify other group members after the response is saved.
    try {
        const apiUrl = import.meta.env.VITE_KTBL_API_URL;

        if (!apiUrl) {
            throw new Error("Missing VITE_KTBL_API_URL.");
        }

        const idToken = await user.getIdToken();

        console.log("CALLING NOTIFICATION WORKER FOR RESPONSE:", {
            groupId,
            uid: user.uid
        });

        const notificationResponse = await fetch(`${apiUrl}/notify`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${idToken}`
            },
            body: JSON.stringify({
                groupId,
                eventType: "response",
                response: responseText
            })
        });

        const result = await notificationResponse.json();

        if (!notificationResponse.ok) {
            console.error("RESPONSE NOTIFICATION WORKER FAILED:", {
                status: notificationResponse.status,
                result
            });
        } else {
            console.log("RESPONSE NOTIFICATION WORKER RESPONSE:", result);
        }
    } catch (error) {
        console.error("RESPONSE PUSH NOTIFICATION ERROR:", error);
    }
}
