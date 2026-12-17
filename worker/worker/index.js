
const PROJECT_ID = "ktbl-d67d8";
const FIREBASE_ISSUER = `https://securetoken.google.com/${PROJECT_ID}`;
const FIREBASE_CERTS =
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

const PASSWORD_ITERATIONS = 100000;

function jsonResponse(data, status = 200, origin = "*") {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization",
            "Cache-Control": "no-store"
        }
    });
}

function base64UrlEncode(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = "";

    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary)
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
}

function base64UrlEncodeBytes(bytes) {
    let binary = "";

    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary)
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
}

function base64UrlDecode(value) {
    const base64 = value
        .replace(/-/g, "+")
        .replace(/_/g, "/");

    const padded = base64.padEnd(
        Math.ceil(base64.length / 4) * 4,
        "="
    );

    return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

function decodeJwtPart(value) {
    return JSON.parse(
        new TextDecoder().decode(base64UrlDecode(value))
    );
}

function pemToArrayBuffer(pem) {
    const base64 = pem
        .replace(/-----BEGIN PRIVATE KEY-----/g, "")
        .replace(/-----END PRIVATE KEY-----/g, "")
        .replace(/\s/g, "");

    return base64UrlDecode(
        base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
    );
}

async function getGoogleAccessToken(serviceAccount) {
    const now = Math.floor(Date.now() / 1000);

    const header = {
        alg: "RS256",
        typ: "JWT"
    };

    const claims = {
        iss: serviceAccount.client_email,
        scope: "https://www.googleapis.com/auth/cloud-platform",
        aud: "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + 3600
    };

    const unsignedToken =
        `${base64UrlEncode(JSON.stringify(header))}.` +
        `${base64UrlEncode(JSON.stringify(claims))}`;

    const privateKey = await crypto.subtle.importKey(
        "pkcs8",
        pemToArrayBuffer(serviceAccount.private_key),
        {
            name: "RSASSA-PKCS1-v1_5",
            hash: "SHA-256"
        },
        false,
        ["sign"]
    );

    const signature = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        privateKey,
        new TextEncoder().encode(unsignedToken)
    );

    const signatureBase64 = base64UrlEncodeBytes(
        new Uint8Array(signature)
    );

    const assertion = `${unsignedToken}.${signatureBase64}`;

    const response = await fetch(
        "https://oauth2.googleapis.com/token",
        {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({
                grant_type:
                    "urn:ietf:params:oauth:grant-type:jwt-bearer",
                assertion
            })
        }
    );

    const result = await response.json();

    if (!response.ok) {
        console.error("GOOGLE OAUTH ERROR:", result);
        throw new Error("Could not authenticate with Google.");
    }

    return result.access_token;
}

async function verifyFirebaseToken(idToken) {
    const parts = idToken.split(".");

    if (parts.length !== 3) {
        throw new Error("Invalid Firebase ID token.");
    }

    const header = decodeJwtPart(parts[0]);
    const claims = decodeJwtPart(parts[1]);

    if (
        claims.aud !== PROJECT_ID ||
        claims.iss !== FIREBASE_ISSUER ||
        !claims.sub ||
        !header.kid
    ) {
        throw new Error("Invalid Firebase token claims.");
    }

    const now = Math.floor(Date.now() / 1000);

    if (
        claims.exp <= now ||
        claims.iat > now + 300 ||
        claims.auth_time > now + 300
    ) {
        throw new Error("Firebase token has expired or is invalid.");
    }

    const certResponse = await fetch(FIREBASE_CERTS);

    if (!certResponse.ok) {
        throw new Error("Could not retrieve Firebase public keys.");
    }

    const certs = await certResponse.json();
    const jwk = certs.keys.find(key => key.kid === header.kid);

    if (!jwk) {
        throw new Error("Firebase signing key not found.");
    }

    const publicKey = await crypto.subtle.importKey(
        "jwk",
        jwk,
        {
            name: "RSASSA-PKCS1-v1_5",
            hash: "SHA-256"
        },
        false,
        ["verify"]
    );

    const valid = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        publicKey,
        base64UrlDecode(parts[2]),
        new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );

    if (!valid) {
        throw new Error("Firebase token signature is invalid.");
    }

    return claims.sub;
}

async function firestoreGet(path, accessToken) {
    const url =
        `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}` +
        `/databases/(default)/documents/${path}`;

    const response = await fetch(url, {
        headers: {
            Authorization: `Bearer ${accessToken}`
        }
    });

    if (response.status === 404) {
        return null;
    }

    if (!response.ok) {
        const error = await response.text();
        console.error("FIRESTORE GET ERROR:", error);
        throw new Error("Could not read Firestore document.");
    }

    return response.json();
}

async function firestoreList(path, accessToken) {
    const documents = [];
    let pageToken = "";

    do {
        const url = new URL(
            `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}` +
            `/databases/(default)/documents/${path}`
        );

        url.searchParams.set("pageSize", "100");

        if (pageToken) {
            url.searchParams.set("pageToken", pageToken);
        }

        const response = await fetch(url, {
            headers: {
                Authorization: `Bearer ${accessToken}`
            }
        });

        if (!response.ok) {
            const error = await response.text();
            console.error("FIRESTORE LIST ERROR:", error);
            throw new Error("Could not list Firestore documents.");
        }

        const result = await response.json();

        documents.push(...(result.documents || []));
        pageToken = result.nextPageToken || "";
    } while (pageToken);

    return documents;
}

function getString(document, field) {
    return document?.fields?.[field]?.stringValue || "";
}

function getInteger(document, field) {
    const value = document?.fields?.[field]?.integerValue;
    const parsed = Number(value);

    return Number.isSafeInteger(parsed) ? parsed : null;
}

function getResponseValue(activity, uid) {
    return activity?.fields?.responses?.mapValue?.fields?.[uid]?.stringValue || "";
}

async function sendFcmMessage(token, title, body, groupId, accessToken) {
    const response = await fetch(
        `https://fcm.googleapis.com/v1/projects/${PROJECT_ID}/messages:send`,
        {
            method: "POST",
            headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                message: {
                    token,
                    notification: {
                        title,
                        body
                    },
                    data: {
                        title,
                        body,
                        groupId
                    },
                    webpush: {
                        headers: {
                            TTL: "86400"
                        }
                    }
                }
            })
        }
    );

    const result = await response.json();

    if (!response.ok) {
        console.error("FCM SEND ERROR:", {
            status: response.status,
            result
        });

        return false;
    }

    console.log("FCM MESSAGE SENT:", result.name);
    return true;
}

function bytesToBase64(bytes) {
    let binary = "";

    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary);
}

async function hashPassword(password, saltBytes, iterations = PASSWORD_ITERATIONS) {
    if (
        !Number.isInteger(iterations) ||
        iterations < 1 ||
        iterations > PASSWORD_ITERATIONS
    ) {
        throw new Error("Invalid password hashing configuration.");
    }

    const passwordKey = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(password),
        "PBKDF2",
        false,
        ["deriveBits"]
    );

    const hash = await crypto.subtle.deriveBits(
        {
            name: "PBKDF2",
            salt: saltBytes,
            iterations,
            hash: "SHA-256"
        },
        passwordKey,
        256
    );

    return new Uint8Array(hash);
}

function constantTimeEqual(a, b) {
    if (a.length !== b.length) return false;

    let difference = 0;

    for (let i = 0; i < a.length; i++) {
        difference |= a[i] ^ b[i];
    }

    return difference === 0;
}

async function firestoreCreate(collectionName, documentId, fields, accessToken) {
    const url =
        `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}` +
        `/databases/(default)/documents/${collectionName}` +
        `?documentId=${encodeURIComponent(documentId)}`;

    const response = await fetch(url, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({ fields })
    });

    if (!response.ok) {
        const error = await response.text();

        console.error("FIRESTORE CREATE ERROR:", {
            collectionName,
            documentId,
            status: response.status,
            error
        });

        if (
            response.status === 409 ||
            error.includes("ALREADY_EXISTS")
        ) {
            throw new Error("USERNAME_TAKEN");
        }

        throw new Error("Could not create account data.");
    }

    return response.json();
}

async function firestoreDelete(path, accessToken) {
    const url =
        `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}` +
        `/databases/(default)/documents/${path}`;

    const response = await fetch(url, {
        method: "DELETE",
        headers: {
            Authorization: `Bearer ${accessToken}`
        }
    });

    if (!response.ok && response.status !== 404) {
        console.error("FIRESTORE DELETE ERROR:", await response.text());
    }
}

async function createCustomToken(serviceAccount, uid) {
    const now = Math.floor(Date.now() / 1000);

    const header = {
        alg: "RS256",
        typ: "JWT"
    };

    const claims = {
        iss: serviceAccount.client_email,
        sub: serviceAccount.client_email,
        aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
        iat: now,
        exp: now + 3600,
        uid
    };

    const unsignedToken =
        `${base64UrlEncode(JSON.stringify(header))}.` +
        `${base64UrlEncode(JSON.stringify(claims))}`;

    const privateKey = await crypto.subtle.importKey(
        "pkcs8",
        pemToArrayBuffer(serviceAccount.private_key),
        {
            name: "RSASSA-PKCS1-v1_5",
            hash: "SHA-256"
        },
        false,
        ["sign"]
    );

    const signature = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        privateKey,
        new TextEncoder().encode(unsignedToken)
    );

    const encodedSignature = base64UrlEncodeBytes(
        new Uint8Array(signature)
    );

    return `${unsignedToken}.${encodedSignature}`;
}

function normalizeUsername(value) {
    return typeof value === "string"
        ? value.trim().toLowerCase()
        : "";
}

function validateCredentials(username, password) {
    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
        return "Username must be 3–20 characters using letters, numbers or underscores.";
    }

    if (
        typeof password !== "string" ||
        password.length < 8 ||
        password.length > 128
    ) {
        return "Password must be between 8 and 128 characters.";
    }

    return null;
}

async function handleRegister(request, env, origin) {
    let body;

    try {
        body = await request.json();
    } catch {
        return jsonResponse({ error: "Invalid request." }, 400, origin);
    }

    const username = normalizeUsername(body.username);
    const password = body.password;

    const validationError = validateCredentials(username, password);

    if (validationError) {
        return jsonResponse({ error: validationError }, 400, origin);
    }

    let serviceAccount;
    let accessToken;
    let uid;
    let usernameCreated = false;

    try {
        serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);

        if (serviceAccount.project_id !== PROJECT_ID) {
            throw new Error("Service account belongs to the wrong project.");
        }

        accessToken = await getGoogleAccessToken(serviceAccount);

        console.log("ACCOUNT REGISTRATION STARTING:", { username });

        uid = crypto.randomUUID().replace(/-/g, "");

        const salt = crypto.getRandomValues(new Uint8Array(16));
        const passwordHash = await hashPassword(
            password,
            salt,
            PASSWORD_ITERATIONS
        );

        await firestoreCreate(
            "usernames",
            username,
            {
                uid: { stringValue: uid },
                username: { stringValue: username }
            },
            accessToken
        );

        usernameCreated = true;

        await firestoreCreate(
            "accounts",
            uid,
            {
                username: { stringValue: username },
                salt: { stringValue: bytesToBase64(salt) },
                passwordHash: { stringValue: bytesToBase64(passwordHash) },
                iterations: {
                    integerValue: String(PASSWORD_ITERATIONS)
                },
                createdAt: {
                    timestampValue: new Date().toISOString()
                }
            },
            accessToken
        );

        const customToken = await createCustomToken(serviceAccount, uid);

        console.log("ACCOUNT REGISTRATION SUCCESS:", { username, uid });

        return jsonResponse({ customToken }, 201, origin);
    } catch (error) {
        console.error("ACCOUNT REGISTRATION ERROR:", error);

        if (usernameCreated && accessToken) {
            await firestoreDelete(
                `usernames/${encodeURIComponent(username)}`,
                accessToken
            );
        }

        if (error.message === "USERNAME_TAKEN") {
            return jsonResponse(
                { error: "That username is already taken." },
                409,
                origin
            );
        }

        return jsonResponse(
            { error: "Could not create your account. Please try again." },
            500,
            origin
        );
    }
}

async function handleLogin(request, env, origin) {
    let body;

    try {
        body = await request.json();
    } catch {
        return jsonResponse({ error: "Invalid request." }, 400, origin);
    }

    const username = normalizeUsername(body.username);
    const password = body.password;

    const validationError = validateCredentials(username, password);

    if (validationError) {
        return jsonResponse(
            { error: "Invalid username or password." },
            401,
            origin
        );
    }

    try {
        const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);

        if (serviceAccount.project_id !== PROJECT_ID) {
            throw new Error("Service account belongs to the wrong project.");
        }

        const accessToken = await getGoogleAccessToken(serviceAccount);

        console.log("ACCOUNT LOGIN ATTEMPT:", { username });

        const usernameDoc = await firestoreGet(
            `usernames/${encodeURIComponent(username)}`,
            accessToken
        );

        if (!usernameDoc) {
            return jsonResponse(
                { error: "Invalid username or password." },
                401,
                origin
            );
        }

        const uid = getString(usernameDoc, "uid");

        const account = await firestoreGet(
            `accounts/${encodeURIComponent(uid)}`,
            accessToken
        );

        if (!account) {
            return jsonResponse(
                { error: "Invalid username or password." },
                401,
                origin
            );
        }

        const storedIterations = getInteger(account, "iterations");

        if (
            !storedIterations ||
            storedIterations < 1 ||
            storedIterations > PASSWORD_ITERATIONS
        ) {
            console.error("INVALID STORED PASSWORD ITERATIONS:", {
                username,
                storedIterations
            });

            throw new Error("Invalid password hashing configuration.");
        }

        const salt = Uint8Array.from(
            atob(getString(account, "salt")),
            char => char.charCodeAt(0)
        );

        const storedHash = Uint8Array.from(
            atob(getString(account, "passwordHash")),
            char => char.charCodeAt(0)
        );

        const submittedHash = await hashPassword(
            password,
            salt,
            storedIterations
        );

        if (!constantTimeEqual(storedHash, submittedHash)) {
            console.log("ACCOUNT LOGIN FAILED: Invalid password", { username });

            return jsonResponse(
                { error: "Invalid username or password." },
                401,
                origin
            );
        }

        const customToken = await createCustomToken(serviceAccount, uid);

        console.log("ACCOUNT LOGIN SUCCESS:", { username, uid });

        return jsonResponse({ customToken }, 200, origin);
    } catch (error) {
        console.error("ACCOUNT LOGIN ERROR:", error);

        return jsonResponse(
            { error: "Login failed. Please try again." },
            500,
            origin
        );
    }
}

async function handleNotification(request, env, origin) {
    const authHeader = request.headers.get("Authorization") || "";

    if (!authHeader.startsWith("Bearer ")) {
        return jsonResponse(
            { error: "Missing authentication token." },
            401,
            origin
        );
    }

    const idToken = authHeader.substring(7);

    let uid;

    try {
        uid = await verifyFirebaseToken(idToken);
    } catch (error) {
        console.error("FIREBASE AUTH ERROR:", error);

        return jsonResponse(
            { error: "Authentication failed." },
            401,
            origin
        );
    }

    let body;

    try {
        body = await request.json();
    } catch {
        return jsonResponse(
            { error: "Invalid JSON body." },
            400,
            origin
        );
    }

    const { groupId } = body;
    const eventType = body.eventType || "ping";

    if (
        typeof groupId !== "string" ||
        groupId.length === 0 ||
        groupId.length > 128
    ) {
        return jsonResponse(
            { error: "Invalid group ID." },
            400,
            origin
        );
    }

    if (!["ping", "response"].includes(eventType)) {
        return jsonResponse(
            { error: "Invalid notification event type." },
            400,
            origin
        );
    }

    if (
        eventType === "response" &&
        (typeof body.response !== "string" ||
            body.response.length === 0 ||
            body.response.length > 500)
    ) {
        return jsonResponse(
            { error: "Invalid response." },
            400,
            origin
        );
    }

    try {
        const serviceAccount = JSON.parse(
            env.FIREBASE_SERVICE_ACCOUNT_JSON
        );

        if (serviceAccount.project_id !== PROJECT_ID) {
            throw new Error("Service account belongs to the wrong project.");
        }

        const accessToken =
            await getGoogleAccessToken(serviceAccount);

        console.log("NOTIFICATION REQUEST:", {
            uid,
            groupId,
            eventType
        });

        const senderMember = await firestoreGet(
            `groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(uid)}`,
            accessToken
        );

        if (!senderMember) {
            return jsonResponse(
                { error: "You are not a member of this group." },
                403,
                origin
            );
        }

        const activity = await firestoreGet(
            `groups/${encodeURIComponent(groupId)}/activity/current`,
            accessToken
        );

        if (!activity) {
            return jsonResponse(
                { error: "No matching activity found." },
                409,
                origin
            );
        }

        let title;
        let message;

        if (eventType === "ping") {
            if (getString(activity, "senderUid") !== uid) {
                return jsonResponse(
                    { error: "No matching ping found." },
                    409,
                    origin
                );
            }

            const senderNickname =
                getString(activity, "senderNickname") || "Someone";

            message =
                getString(activity, "message") || "is ready to play!";

            title = `${senderNickname} is online 🎮`;
        } else {
            const savedResponse = getResponseValue(activity, uid);

            if (savedResponse !== body.response) {
                return jsonResponse(
                    { error: "No matching response found." },
                    409,
                    origin
                );
            }

            const responderNickname =
                getString(senderMember, "nickname") || "Someone";

            title = `${responderNickname} responded 🎮`;
            message = body.response;

            console.log("VERIFIED GROUP RESPONSE:", {
                groupId,
                uid,
                responderNickname,
                response: message
            });
        }

        // =====================================
        // NOTIFICATION RECIPIENT DIAGNOSTICS
        // =====================================

        const members = await firestoreList(
            `groups/${encodeURIComponent(groupId)}/members`,
            accessToken
        );

        console.log("NOTIFICATION MEMBERS FOUND:", {
            groupId,
            senderUid: uid,
            memberCount: members.length,
            memberUids: members.map(member => member.name.split("/").pop())
        });

        let sent = 0;
        let failed = 0;

        for (const member of members) {
            const memberUid = member.name.split("/").pop();

            console.log("CHECKING NOTIFICATION MEMBER:", {
                memberUid,
                isSender: memberUid === uid
            });

            if (memberUid === uid) {
                console.log("SKIPPING SENDER:", memberUid);
                continue;
            }

            const devicesPath =
                `groups/${encodeURIComponent(groupId)}` +
                `/members/${encodeURIComponent(memberUid)}/devices`;

            console.log("FETCHING DEVICES:", {
                memberUid,
                devicesPath
            });

            const devices = await firestoreList(
                devicesPath,
                accessToken
            );

            console.log("DEVICES FOUND:", {
                memberUid,
                deviceCount: devices.length,
                devices: devices.map(device => ({
                    deviceId: device.name.split("/").pop(),
                    hasToken: Boolean(getString(device, "token")),
                    platform: getString(device, "platform")
                }))
            });

            for (const device of devices) {
                const token = getString(device, "token");

                if (!token) {
                    console.log("SKIPPING DEVICE: TOKEN MISSING", {
                        memberUid,
                        deviceId: device.name.split("/").pop()
                    });
                    continue;
                }

                console.log("ATTEMPTING FCM DELIVERY:", {
                    memberUid,
                    deviceId: device.name.split("/").pop()
                });

                const success = await sendFcmMessage(
                    token,
                    title,
                    message,
                    groupId,
                    accessToken
                );

                if (success) {
                    sent++;
                } else {
                    failed++;
                }
            }
        }

        console.log("NOTIFICATION RESULT:", {
            groupId,
            senderUid: uid,
            eventType,
            sent,
            failed
        });

        return jsonResponse(
            {
                success: true,
                eventType,
                sent,
                failed
            },
            200,
            origin
        );
    } catch (error) {
        console.error("NOTIFICATION WORKER ERROR:", error);

        return jsonResponse(
            { error: error.message || "Notification sending failed." },
            500,
            origin
        );
    }
}

export default {
    async fetch(request, env) {
        const origin = request.headers.get("Origin") || "*";

        if (request.method === "OPTIONS") {
            return jsonResponse({ ok: true }, 200, origin);
        }

        const url = new URL(request.url);

        const allowedRoutes = [
            "/notify",
            "/auth/register",
            "/auth/login"
        ];

        if (!allowedRoutes.includes(url.pathname)) {
            return jsonResponse(
                { error: "Not found." },
                404,
                origin
            );
        }

        if (request.method !== "POST") {
            return jsonResponse(
                { error: "Method not allowed." },
                405,
                origin
            );
        }

        if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) {
            console.error("Missing FIREBASE_SERVICE_ACCOUNT_JSON secret.");

            return jsonResponse(
                { error: "Worker is not configured." },
                500,
                origin
            );
        }

        if (url.pathname === "/auth/register") {
            return handleRegister(request, env, origin);
        }

        if (url.pathname === "/auth/login") {
            return handleLogin(request, env, origin);
        }

        return handleNotification(request, env, origin);
    }
};
