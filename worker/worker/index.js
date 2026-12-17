
const PROJECT_ID = "ktbl-d67d8";
const FIREBASE_ISSUER = `https://securetoken.google.com/${PROJECT_ID}`;
const FIREBASE_CERTS =
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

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

    const signatureBase64 = btoa(
        String.fromCharCode(...new Uint8Array(signature))
    )
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");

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

        // Verify the sender is a member.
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

        // Read the latest activity.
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
            // Only notify for the actual latest ping written by this sender.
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
            // Verify this exact response was saved by this user.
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

        // Get all group members.
        const members = await firestoreList(
            `groups/${encodeURIComponent(groupId)}/members`,
            accessToken
        );

        let sent = 0;
        let failed = 0;

        // Send to every registered device except the sender's.
        for (const member of members) {
            const memberUid = member.name.split("/").pop();

            if (memberUid === uid) {
                continue;
            }

            const devices = await firestoreList(
                `groups/${encodeURIComponent(groupId)}` +
                `/members/${encodeURIComponent(memberUid)}/devices`,
                accessToken
            );

            for (const device of devices) {
                const token = getString(device, "token");

                if (!token) {
                    continue;
                }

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

        if (url.pathname !== "/notify") {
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

        return handleNotification(request, env, origin);
    }
};
