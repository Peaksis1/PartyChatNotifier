
import {
    browserLocalPersistence,
    setPersistence,
    signInWithCustomToken,
    signOut
} from "firebase/auth";

import { auth } from "./firebase";

const API_URL = import.meta.env.VITE_KTBL_API_URL;

async function authenticate(endpoint, username, password) {
    if (!API_URL) {
        throw new Error("Missing VITE_KTBL_API_URL.");
    }

    console.log("AUTH REQUEST STARTING:", {
        endpoint,
        username: username.trim().toLowerCase()
    });

    const response = await fetch(`${API_URL}/auth/${endpoint}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            username,
            password
        })
    });

    const result = await response.json();

    if (!response.ok) {
        console.error("AUTH REQUEST FAILED:", {
            endpoint,
            status: response.status,
            result
        });

        throw new Error(result.error || "Authentication failed.");
    }

    await setPersistence(auth, browserLocalPersistence);

    const credential = await signInWithCustomToken(
        auth,
        result.customToken
    );

    console.log("AUTHENTICATION SUCCESS:", {
        uid: credential.user.uid
    });

    return credential.user;
}

export function registerAccount(username, password) {
    return authenticate("register", username, password);
}

export function loginAccount(username, password) {
    return authenticate("login", username, password);
}

export async function logoutAccount() {
    console.log("LOGGING OUT USER:", auth.currentUser?.uid);
    await signOut(auth);
}
