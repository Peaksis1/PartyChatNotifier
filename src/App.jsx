
import { useEffect, useState } from "react";

import {
  onAuthStateChanged,
  signInAnonymously
} from "firebase/auth";

import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query
} from "firebase/firestore";

import NotificationButton from "./NotificationButton";
import { auth, db } from "./firebase";
import {
  createGroup,
  joinGroup,
  migrateLegacyGroup
} from "./groups";
import { sendPing, respondToPing } from "./activity";

import "./App.css";

function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const [nickname, setNickname] = useState("");
  const [groupName, setGroupName] = useState("");

  const [inviteCode, setInviteCode] = useState(
    new URLSearchParams(window.location.search).get("invite") || ""
  );

  const [inviteInfo, setInviteInfo] = useState({
    status: "idle",
    groupName: ""
  });

  const [userGroups, setUserGroups] = useState([]);
  const [groupsLoading, setGroupsLoading] = useState(true);

  const [activeGroupId, setActiveGroupId] = useState(
    () => localStorage.getItem("ktblGroupId") || ""
  );

  const [view, setView] = useState("group");

  const [group, setGroup] = useState(null);
  const [members, setMembers] = useState([]);
  const [activity, setActivity] = useState(null);

  const [pingMessage, setPingMessage] = useState("");
  const [responseText, setResponseText] = useState("");

  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  // Firebase anonymous authentication
  useEffect(() => {
    return onAuthStateChanged(auth, async currentUser => {
      try {
        const activeUser =
          currentUser || (await signInAnonymously(auth)).user;

        console.log("AUTHENTICATED USER:", activeUser.uid);
        setUser(activeUser);
      } catch (err) {
        console.error("AUTHENTICATION ERROR:", err);
        setError(err.message);
      } finally {
        setLoading(false);
      }
    });
  }, []);

  // Listen to all groups belonging to this user
  useEffect(() => {
    if (!user) return;

    console.log("USER GROUP LISTENER STARTING:", user.uid);

    const groupsRef = collection(
      db,
      "userGroups",
      user.uid,
      "groups"
    );

    const groupsQuery = query(
      groupsRef,
      orderBy("joinedAt", "desc")
    );

    const unsubscribe = onSnapshot(
      groupsQuery,
      snapshot => {
        const items = snapshot.docs.map(item => ({
          id: item.id,
          ...item.data()
        }));

        console.log("USER GROUPS SNAPSHOT:", items);

        setUserGroups(items);
        setGroupsLoading(false);

        if (items.length > 0) {
          const savedGroupId = localStorage.getItem("ktblGroupId");

          const savedGroupExists = items.some(
            item => item.id === savedGroupId
          );

          const nextGroupId = savedGroupExists
            ? savedGroupId
            : items[0].id;

          if (!activeGroupId || !items.some(item => item.id === activeGroupId)) {
            console.log("SELECTING DEFAULT GROUP:", nextGroupId);
            setActiveGroupId(nextGroupId);
          }
        } else {
          setActiveGroupId("");
          setView("dashboard");
        }
      },
      err => {
        console.error("USER GROUP LISTENER ERROR:", err);
        setError("Could not load your groups: " + err.message);
        setGroupsLoading(false);
      }
    );

    return () => unsubscribe();
  }, [user]);

  // Migrate the previously stored group into the new group index
  useEffect(() => {
    if (!user) return;

    const legacyGroupId = localStorage.getItem("ktblGroupId");

    if (!legacyGroupId) return;

    let cancelled = false;

    async function migrate() {
      try {
        console.log("CHECKING LEGACY GROUP MIGRATION:", legacyGroupId);

        const indexRef = doc(
          db,
          "userGroups",
          user.uid,
          "groups",
          legacyGroupId
        );

        const indexSnap = await getDoc(indexRef);

        if (cancelled || indexSnap.exists()) return;

        await migrateLegacyGroup(user, legacyGroupId);
      } catch (err) {
        console.error("LEGACY GROUP MIGRATION ERROR:", err);
      }
    }

    migrate();

    return () => {
      cancelled = true;
    };
  }, [user]);

  // Validate invitation and retrieve group name
  useEffect(() => {
    if (!user || !inviteCode) {
      setInviteInfo({
        status: "idle",
        groupName: ""
      });
      return;
    }

    let cancelled = false;

    async function checkInvite() {
      setInviteInfo({
        status: "loading",
        groupName: ""
      });

      setError("");

      try {
        const inviteRef = doc(db, "inviteCodes", inviteCode);
        const inviteSnap = await getDoc(inviteRef);

        if (cancelled) return;

        if (!inviteSnap.exists() || !inviteSnap.data().groupId) {
          setInviteInfo({
            status: "invalid",
            groupName: ""
          });
          return;
        }

        const data = inviteSnap.data();

        setInviteInfo({
          status: "valid",
          groupName: data.groupName || "Gaming group"
        });
      } catch (err) {
        if (!cancelled) {
          console.error("INVITE VALIDATION ERROR:", err);

          setInviteInfo({
            status: "error",
            groupName: ""
          });

          setError(err.message);
        }
      }
    }

    checkInvite();

    return () => {
      cancelled = true;
    };
  }, [user, inviteCode]);

  // Listen to active group, members and latest activity
  useEffect(() => {
    if (!user || !activeGroupId || inviteCode) return;

    const groupRef = doc(db, "groups", activeGroupId);

    const membersRef = collection(
      db,
      "groups",
      activeGroupId,
      "members"
    );

    const activityRef = doc(
      db,
      "groups",
      activeGroupId,
      "activity",
      "current"
    );

    console.log("GROUP LISTENER STARTING:", {
      uid: user.uid,
      groupId: activeGroupId
    });

    setGroup(null);
    setMembers([]);
    setActivity(null);

    const unsubGroup = onSnapshot(
      groupRef,
      snapshot => {
        console.log("GROUP SNAPSHOT:", {
          exists: snapshot.exists(),
          data: snapshot.data()
        });

        if (snapshot.exists()) {
          setGroup(snapshot.data());
        } else {
          setError("This group document does not exist.");
        }
      },
      err => {
        console.error("GROUP LISTENER ERROR:", err);
        setError("Group error: " + err.message);
      }
    );

    const unsubMembers = onSnapshot(
      membersRef,
      snapshot => {
        console.log("MEMBERS SNAPSHOT:", snapshot.docs.map(item => ({
          uid: item.id,
          ...item.data()
        })));

        setMembers(
          snapshot.docs.map(item => ({
            uid: item.id,
            ...item.data()
          }))
        );
      },
      err => {
        console.error("MEMBERS LISTENER ERROR:", err);
        setError("Members error: " + err.message);
      }
    );

    const unsubActivity = onSnapshot(
      activityRef,
      snapshot => {
        console.log("ACTIVITY SNAPSHOT:", snapshot.exists());
        setActivity(snapshot.exists() ? snapshot.data() : null);
      },
      err => {
        console.error("ACTIVITY LISTENER ERROR:", err);
        setError("Activity error: " + err.message);
      }
    );

    return () => {
      unsubGroup();
      unsubMembers();
      unsubActivity();
    };
  }, [user, activeGroupId, inviteCode]);

  // Select a group
  function openGroup(groupId) {
    console.log("SWITCHING ACTIVE GROUP:", groupId);

    localStorage.setItem("ktblGroupId", groupId);
    setActiveGroupId(groupId);
    setView("group");
    setError("");
  }

  // Create group
  async function handleCreate(e) {
    e.preventDefault();

    setBusy(true);
    setError("");

    try {
      const cleanNickname = nickname.trim();

      console.log("CREATE CLICKED");
      console.log("CURRENT USER:", user?.uid);
      console.log("GROUP NAME:", groupName);
      console.log("NICKNAME:", cleanNickname);
      console.log("Calling createGroup...");

      const created = await createGroup(
        user,
        groupName.trim(),
        cleanNickname
      );

      console.log("CREATE GROUP RETURNED:", created);

      localStorage.setItem("ktblGroupId", created.groupId);
      localStorage.setItem("ktblNickname", cleanNickname);
      localStorage.setItem("ktblInviteCode", created.inviteCode);

      setGroupName("");
      setNickname("");

      setActiveGroupId(created.groupId);
      setView("group");
    } catch (err) {
      console.error("GROUP CREATION ERROR:", err);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Join group using invitation link
  async function handleJoin(e) {
    e.preventDefault();

    if (inviteInfo.status !== "valid") return;

    setBusy(true);
    setError("");

    try {
      const cleanNickname = nickname.trim();
      const cleanCode = inviteCode.trim();

      const joined = await joinGroup(
        user,
        cleanCode,
        cleanNickname
      );

      localStorage.setItem("ktblGroupId", joined.groupId);
      localStorage.setItem("ktblNickname", cleanNickname);
      localStorage.setItem("ktblInviteCode", cleanCode);

      const url = new URL(window.location.href);
      url.searchParams.delete("invite");

      window.history.replaceState(
        {},
        "",
        url.pathname + url.search + url.hash
      );

      setInviteCode("");
      setInviteInfo({
        status: "idle",
        groupName: ""
      });

      setActiveGroupId(joined.groupId);
      setView("group");
    } catch (err) {
      console.error("JOIN ERROR:", err);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Send ping
  async function handlePing(e) {
    e.preventDefault();

    if (!pingMessage.trim()) return;

    setBusy(true);
    setError("");

    try {
      const myNickname =
        members.find(member => member.uid === user.uid)?.nickname ||
        localStorage.getItem("ktblNickname") ||
        "Player";

      console.log("PING BUTTON CLICKED - CALLING sendPing");

      await sendPing(
        activeGroupId,
        user,
        myNickname,
        pingMessage.trim()
      );
    } catch (err) {
      console.error("PING ERROR:", err);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Respond to ping
  async function handleResponse(e) {
    e.preventDefault();

    if (!responseText.trim()) return;

    setBusy(true);
    setError("");

    try {
      await respondToPing(
        activeGroupId,
        user,
        responseText.trim()
      );

      setResponseText("");
    } catch (err) {
      console.error("RESPONSE ERROR:", err);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Copy invitation link for the selected group
  async function copyInvite() {
    const selectedGroup = userGroups.find(
      item => item.id === activeGroupId
    );

    const code = selectedGroup?.inviteCode;

    if (!code) {
      setError("No invitation code is available for this group.");
      return;
    }

    const link = `${window.location.origin}/?invite=${code}`;

    try {
      await navigator.clipboard.writeText(link);
      console.log("INVITE LINK COPIED:", activeGroupId);

      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("COPY INVITE ERROR:", err);
      setError("Could not copy invitation link.");
    }
  }

  if (loading) {
    return (
      <main className="loading-screen">
        <div className="loading-logo">K<span>T</span>BL</div>
        <p>Connecting to your squad...</p>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="loading-screen">
        <p className="error-text">Could not connect: {error}</p>
      </main>
    );
  }

  const myNickname =
    members.find(member => member.uid === user.uid)?.nickname ||
    localStorage.getItem("ktblNickname") ||
    "Player";

  const responses = activity?.responses || {};

  const selectedGroup = userGroups.find(
    item => item.id === activeGroupId
  );

  // Invitation page
  if (inviteCode) {
    return (
      <main className="auth-layout">
        <div className="brand">
          <span className="brand-icon">🎮</span>
          <span>KTBL</span>
        </div>

        <section className="panel invite-panel">
          <div className="eyebrow">YOU'VE BEEN INVITED</div>

          {inviteInfo.status === "loading" && (
            <p className="muted">Checking invitation...</p>
          )}

          {inviteInfo.status === "valid" && (
            <>
              <h1>Join the squad.</h1>
              <div className="invite-group-name">
                {inviteInfo.groupName}
              </div>

              <p className="muted">
                Your friends are waiting. Choose your gaming nickname.
              </p>

              <form onSubmit={handleJoin} className="form-stack">
                <label>Your nickname</label>

                <input
                  className="field"
                  placeholder="e.g. Witcher"
                  value={nickname}
                  onChange={e => setNickname(e.target.value)}
                  maxLength={24}
                  required
                />

                <button
                  className="btn btn-primary"
                  disabled={busy || !nickname.trim()}
                >
                  {busy ? "Joining..." : "Join this group"}
                </button>
              </form>

              <p className="tiny-note">
                No account or registration required.
              </p>
            </>
          )}

          {inviteInfo.status === "invalid" && (
            <>
              <h1>Invitation expired?</h1>
              <p className="muted">
                This invitation is invalid or unavailable.
                Ask your friend for a new link.
              </p>
            </>
          )}

          {inviteInfo.status === "error" && (
            <>
              <h1>Couldn't check invitation</h1>
              <p className="muted">
                Something went wrong. Please try again.
              </p>
            </>
          )}

          {error && <p className="error-text">{error}</p>}
        </section>
      </main>
    );
  }

  // Main application
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button
          className="brand brand-button"
          onClick={() => setView("dashboard")}
        >
          <span className="brand-icon">🎮</span>
          <span>KTBL</span>
        </button>

        <div className="sidebar-label">YOUR SQUADS</div>

        <div className="sidebar-groups">
          {userGroups.map((item, index) => (
            <button
              key={item.id}
              className={`sidebar-group ${activeGroupId === item.id && view === "group"
                ? "active"
                : ""
                }`}
              onClick={() => openGroup(item.id)}
            >
              <span className="group-avatar">
                {item.name?.charAt(0)?.toUpperCase() || "G"}
              </span>

              <span className="sidebar-group-name">
                {item.name}
                {index === 0 && (
                  <small>Latest</small>
                )}
              </span>
            </button>
          ))}

          {!groupsLoading && userGroups.length === 0 && (
            <p className="sidebar-empty">No groups yet.</p>
          )}
        </div>

        <div className="sidebar-actions">
          <button
            className="sidebar-action"
            onClick={() => setView("dashboard")}
          >
            <span>⌂</span> My groups
          </button>

          <button
            className="sidebar-action"
            onClick={() => setView("create")}
          >
            <span>＋</span> Create a group
          </button>
        </div>

        <div className="sidebar-footer">
          <div className="online-dot" />
          <span>Connected as {myNickname}</span>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <div className="eyebrow">YOUR GAMING SPACE</div>
            <div className="topbar-title">KTBL <span>🎮</span></div>
          </div>

          <button
            className="btn btn-ghost"
            onClick={() => setView("dashboard")}
          >
            <span>⌂</span> All groups
          </button>
        </header>

        {error && (
          <div className="error-banner">
            {error}
            <button onClick={() => setError("")}>×</button>
          </div>
        )}

        {groupsLoading && (
          <section className="content-panel">
            <p className="muted">Loading your groups...</p>
          </section>
        )}

        {!groupsLoading && view === "dashboard" && (
          <section className="page-content">
            <div className="page-heading">
              <div>
                <div className="eyebrow">WELCOME BACK</div>
                <h1>Your squads<span className="accent">.</span></h1>
                <p className="muted">
                  Pick up where your squad left off.
                </p>
              </div>

              <button
                className="btn btn-primary"
                onClick={() => setView("create")}
              >
                ＋ Create group
              </button>
            </div>

            {userGroups.length > 0 ? (
              <>
                <div className="section-heading">
                  <h2>Your groups</h2>
                  <span>{userGroups.length} group(s)</span>
                </div>

                <div className="group-grid">
                  {userGroups.map((item, index) => (
                    <button
                      key={item.id}
                      className={`group-card ${index === 0 ? "featured-card" : ""
                        }`}
                      onClick={() => openGroup(item.id)}
                    >
                      <div className="group-card-top">
                        <div className="group-avatar large">
                          {item.name?.charAt(0)?.toUpperCase() || "G"}
                        </div>

                        {index === 0 && (
                          <span className="latest-tag">
                            LATEST
                          </span>
                        )}
                      </div>

                      <h3>{item.name}</h3>
                      <p>Gaming squad</p>

                      <div className="group-card-bottom">
                        <span>Open group</span>
                        <span>↗</span>
                      </div>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div className="empty-state">
                <div className="empty-icon">🎮</div>
                <h2>Your first squad starts here.</h2>
                <p className="muted">
                  Create a group or join friends using their invitation link.
                </p>
                <button
                  className="btn btn-primary"
                  onClick={() => setView("create")}
                >
                  Create your first group
                </button>
              </div>
            )}

            <div className="dashboard-actions">
              <button
                className="action-card"
                onClick={() => setView("create")}
              >
                <span className="action-icon">＋</span>
                <span>
                  <strong>Create a group</strong>
                  <small>Start a new gaming squad</small>
                </span>
                <span className="action-arrow">→</span>
              </button>

              <div className="action-card">
                <span className="action-icon">🔗</span>
                <span>
                  <strong>Join a group</strong>
                  <small>Open an invitation link shared by a friend</small>
                </span>
              </div>
            </div>
          </section>
        )}

        {!groupsLoading && view === "create" && (
          <section className="page-content narrow-content">
            <button
              className="back-link"
              onClick={() => setView("dashboard")}
            >
              ← Back to my groups
            </button>

            <div className="form-panel">
              <div className="form-icon">＋</div>
              <div className="eyebrow">NEW SQUAD</div>
              <h1>Create a group<span className="accent">.</span></h1>
              <p className="muted">
                Give your squad a name and invite your friends.
              </p>

              <form onSubmit={handleCreate} className="form-stack">
                <label>Your gaming nickname</label>
                <input
                  className="field"
                  placeholder="e.g. Witcher"
                  value={nickname}
                  onChange={e => setNickname(e.target.value)}
                  maxLength={24}
                  required
                />

                <label>Group name</label>
                <input
                  className="field"
                  placeholder="e.g. The Night Owls"
                  value={groupName}
                  onChange={e => setGroupName(e.target.value)}
                  maxLength={40}
                  required
                />

                <button
                  className="btn btn-primary"
                  disabled={busy || !nickname.trim() || !groupName.trim()}
                >
                  {busy ? "Creating..." : "Create my group"}
                </button>
              </form>
            </div>
          </section>
        )}

        {!groupsLoading && view === "group" && activeGroupId && (
          <section className="page-content">
            <button
              className="back-link"
              onClick={() => setView("dashboard")}
            >
              ← All groups
            </button>

            <div className="group-hero">
              <div>
                <div className="eyebrow">YOUR SQUAD</div>
                <h1>{group?.name || selectedGroup?.name || "Loading group..."}<span className="accent">.</span></h1>
                <p className="muted">
                  {members.length} member(s) · You're in the squad
                </p>
              </div>

              <div className="hero-actions">
                <NotificationButton
                  groupId={activeGroupId}
                  user={user}
                />

                <button
                  className="btn btn-secondary"
                  onClick={copyInvite}
                >
                  {copied ? "✓ Copied!" : "↗ Copy invite"}
                </button>
              </div>
            </div>

            <div className="group-layout">
              <div className="group-main-column">
                <section className="content-panel ping-panel">
                  <div className="panel-heading">
                    <div>
                      <div className="eyebrow">LET THEM KNOW</div>
                      <h2>Who's playing?</h2>
                    </div>
                    <span className="panel-emoji">🎮</span>
                  </div>

                  <form onSubmit={handlePing} className="ping-form">
                    <textarea
                      className="field"
                      rows={3}
                      value={pingMessage}
                      onChange={e => setPingMessage(e.target.value)}
                      maxLength={160}
                      placeholder="Anyone up for a game?"
                    />

                    <button
                      className="btn btn-primary"
                      disabled={busy || !pingMessage.trim()}
                    >
                      {busy ? "Sending..." : "Send ping →"}
                    </button>
                  </form>
                </section>

                <section className="content-panel">
                  <div className="panel-heading">
                    <div>
                      <div className="eyebrow">SQUAD ACTIVITY</div>
                      <h2>Latest ping</h2>
                    </div>
                    <span className="live-tag">
                      <span className="online-dot" /> LIVE
                    </span>
                  </div>

                  {activity ? (
                    <>
                      <div className="activity-message">
                        <div className="activity-avatar">
                          {activity.senderNickname?.charAt(0)?.toUpperCase() || "P"}
                        </div>

                        <div>
                          <strong>{activity.senderNickname}</strong>
                          <p>{activity.message}</p>
                        </div>
                      </div>

                      <div className="response-section">
                        <h3>Squad responses</h3>

                        {Object.entries(responses).length === 0 ? (
                          <p className="muted">
                            No one has responded yet.
                          </p>
                        ) : (
                          Object.entries(responses).map(([uid, response]) => {
                            const member = members.find(m => m.uid === uid);

                            return (
                              <div className="response-item" key={uid}>
                                <strong>{member?.nickname || "Member"}</strong>
                                <span>{response}</span>
                              </div>
                            );
                          })
                        )}

                        <form
                          onSubmit={handleResponse}
                          className="response-form"
                        >
                          <textarea
                            className="field"
                            rows={2}
                            value={responseText}
                            onChange={e => setResponseText(e.target.value)}
                            maxLength={80}
                            placeholder="Reply to this ping..."
                          />

                          <button
                            className="btn btn-secondary"
                            disabled={busy || !responseText.trim()}
                          >
                            Reply
                          </button>
                        </form>
                      </div>
                    </>
                  ) : (
                    <div className="empty-activity">
                      <span>💬</span>
                      <p>No activity yet.</p>
                      <small>Send the first ping to get things started.</small>
                    </div>
                  )}
                </section>
              </div>

              <aside className="group-side-column">
                <section className="content-panel">
                  <div className="panel-heading">
                    <div>
                      <div className="eyebrow">THE PLAYERS</div>
                      <h2>Members</h2>
                    </div>
                    <span className="count-tag">{members.length}</span>
                  </div>

                  <div className="member-list">
                    {members.map(member => (
                      <div key={member.uid} className="member-item">
                        <div className="member-avatar">
                          {member.nickname?.charAt(0)?.toUpperCase() || "P"}
                        </div>

                        <div className="member-details">
                          <strong>{member.nickname}</strong>
                          <small>
                            {member.uid === user.uid ? "You" : "Squad member"}
                          </small>
                        </div>

                        {member.uid === user.uid && (
                          <span className="you-tag">YOU</span>
                        )}
                      </div>
                    ))}
                  </div>
                </section>

                <section className="content-panel other-groups-panel">
                  <div className="eyebrow">MORE SQUADS</div>
                  <h2>Switch group</h2>

                  {userGroups
                    .filter(item => item.id !== activeGroupId)
                    .map(item => (
                      <button
                        key={item.id}
                        className="switch-group"
                        onClick={() => openGroup(item.id)}
                      >
                        <span className="group-avatar">
                          {item.name?.charAt(0)?.toUpperCase() || "G"}
                        </span>
                        <span>{item.name}</span>
                        <span>→</span>
                      </button>
                    ))}

                  <button
                    className="create-another"
                    onClick={() => setView("create")}
                  >
                    ＋ Create another group
                  </button>
                </section>
              </aside>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

export default App;
