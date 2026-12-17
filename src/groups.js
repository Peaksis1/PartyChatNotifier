
import {
    collection,
    doc,
    writeBatch,
    serverTimestamp,
    getDoc,
    setDoc
} from "firebase/firestore";

import { db } from "./firebase";

function generateInviteCode() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));

    return Array.from(bytes)
        .map(byte => byte.toString(16).padStart(2, "0"))
        .join("");
}

export async function createGroup(user, groupName, nickname) {
    const groupRef = doc(collection(db, "groups"));
    const memberRef = doc(db, "groups", groupRef.id, "members", user.uid);
    const inviteCode = generateInviteCode();
    const inviteRef = doc(db, "inviteCodes", inviteCode);

    // Private index entry for this user's group list.
    const userGroupRef = doc(
        db,
        "userGroups",
        user.uid,
        "groups",
        groupRef.id
    );

    const batch = writeBatch(db);

    batch.set(groupRef, {
        name: groupName,
        ownerUid: user.uid,
        createdAt: serverTimestamp()
    });

    batch.set(memberRef, {
        nickname,
        joinedAt: serverTimestamp()
    });

    batch.set(inviteRef, {
        groupId: groupRef.id,
        groupName,
        createdBy: user.uid,
        createdAt: serverTimestamp()
    });

    batch.set(userGroupRef, {
        groupId: groupRef.id,
        name: groupName,
        inviteCode,
        joinedAt: serverTimestamp()
    });

    console.log("CREATE GROUP: sending Firestore batch...", {
        groupId: groupRef.id,
        ownerUid: user.uid,
        inviteCode
    });

    try {
        await batch.commit();
        console.log("CREATE GROUP: Firestore batch committed successfully!");
        console.log("CREATE GROUP: USER GROUP INDEX CREATED:", groupRef.id);
    } catch (error) {
        console.error("CREATE GROUP: BATCH FAILED:", error);
        throw error;
    }

    return {
        groupId: groupRef.id,
        inviteCode
    };
}

export async function joinGroup(user, inviteCode, nickname) {
    const cleanCode = inviteCode.trim();
    const cleanNickname = nickname.trim();

    console.log("JOIN DIAGNOSTICS:", {
        uid: user.uid,
        inviteCode: cleanCode,
        nickname: cleanNickname,
        nicknameLength: cleanNickname.length
    });

    const inviteRef = doc(db, "inviteCodes", cleanCode);
    const inviteSnap = await getDoc(inviteRef);

    if (!inviteSnap.exists()) {
        throw new Error("Invalid invitation link.");
    }

    const inviteData = inviteSnap.data();
    const groupId = inviteData.groupId;

    console.log("Invitation found. Group ID:", groupId);

    const memberRef = doc(
        db,
        "groups",
        groupId,
        "members",
        user.uid
    );

    try {
        await setDoc(memberRef, {
            nickname: cleanNickname,
            inviteCode: cleanCode,
            joinedAt: serverTimestamp()
        });

        console.log("MEMBER CREATED SUCCESSFULLY");
    } catch (err) {
        console.error("MEMBER CREATION FAILED:", err);
        throw err;
    }

    // Add the group to the user's private group index.
    const userGroupRef = doc(
        db,
        "userGroups",
        user.uid,
        "groups",
        groupId
    );

    try {
        await setDoc(userGroupRef, {
            groupId,
            name: inviteData.groupName || "Gaming group",
            inviteCode: cleanCode,
            joinedAt: serverTimestamp()
        });

        console.log("JOIN GROUP: USER GROUP INDEX CREATED:", groupId);
    } catch (err) {
        console.error("JOIN GROUP: INDEX CREATION FAILED:", err);
        throw err;
    }

    return {
        groupId,
        groupName: inviteData.groupName || "Gaming group"
    };
}

// Migrate a group created or joined before the group index existed.
export async function migrateLegacyGroup(user, groupId) {
    if (!user || !groupId) return false;

    console.log("GROUP MIGRATION: CHECKING LEGACY GROUP:", {
        uid: user.uid,
        groupId
    });

    const memberRef = doc(
        db,
        "groups",
        groupId,
        "members",
        user.uid
    );

    const groupRef = doc(db, "groups", groupId);

    const [memberSnap, groupSnap] = await Promise.all([
        getDoc(memberRef),
        getDoc(groupRef)
    ]);

    if (!memberSnap.exists() || !groupSnap.exists()) {
        console.log("GROUP MIGRATION: LEGACY MEMBERSHIP NOT FOUND");
        return false;
    }

    const memberData = memberSnap.data();
    const groupData = groupSnap.data();

    const userGroupRef = doc(
        db,
        "userGroups",
        user.uid,
        "groups",
        groupId
    );

    await setDoc(userGroupRef, {
        groupId,
        name: groupData.name || "Gaming group",
        inviteCode: memberData.inviteCode ||
            localStorage.getItem("ktblInviteCode") ||
            "",
        joinedAt: memberData.joinedAt || serverTimestamp()
    });

    console.log("GROUP MIGRATION: LEGACY GROUP INDEXED:", groupId);

    return true;
}
