
import { useState } from "react";
import { loginAccount, registerAccount } from "./auth";

export default function AuthScreen() {
    const [tab, setTab] = useState("login");
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    async function handleSubmit(e) {
        e.preventDefault();
        setError("");

        const cleanUsername = username.trim().toLowerCase();

        if (tab === "register" && password !== confirmPassword) {
            setError("Passwords do not match.");
            return;
        }

        setBusy(true);

        try {
            console.log("AUTH SCREEN SUBMIT:", {
                tab,
                username: cleanUsername
            });

            if (tab === "register") {
                await registerAccount(cleanUsername, password);
            } else {
                await loginAccount(cleanUsername, password);
            }
        } catch (err) {
            console.error("AUTH SCREEN ERROR:", err);
            setError(err.message || "Something went wrong.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <main className="auth-layout">
            <div className="brand">
                <span className="brand-icon">🎮</span>
                <span>KTBL</span>
            </div>

            <section className="panel invite-panel account-panel">
                <div className="eyebrow">YOUR GAMING SPACE</div>

                <h1>
                    {tab === "login" ? "Welcome back." : "Join the squad."}
                </h1>

                <p className="muted">
                    {tab === "login"
                        ? "Log in and get your squad together."
                        : "Create an account to start playing together."}
                </p>

                <div className="auth-tabs">
                    <button
                        type="button"
                        className={tab === "login" ? "auth-tab active" : "auth-tab"}
                        onClick={() => {
                            setTab("login");
                            setError("");
                        }}
                    >
                        Login
                    </button>

                    <button
                        type="button"
                        className={tab === "register" ? "auth-tab active" : "auth-tab"}
                        onClick={() => {
                            setTab("register");
                            setError("");
                        }}
                    >
                        Register
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="form-stack">
                    <label>Username</label>
                    <input
                        className="field"
                        value={username}
                        onChange={e => setUsername(e.target.value)}
                        placeholder="Choose a username"
                        minLength={3}
                        maxLength={20}
                        autoComplete="username"
                        required
                    />

                    <label>Password</label>
                    <input
                        className="field"
                        type="password"
                        value={password}
                        onChange={e => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        minLength={8}
                        maxLength={128}
                        autoComplete={
                            tab === "register" ? "new-password" : "current-password"
                        }
                        required
                    />

                    {tab === "register" && (
                        <>
                            <label>Confirm password</label>
                            <input
                                className="field"
                                type="password"
                                value={confirmPassword}
                                onChange={e => setConfirmPassword(e.target.value)}
                                placeholder="Enter password again"
                                minLength={8}
                                maxLength={128}
                                autoComplete="new-password"
                                required
                            />
                        </>
                    )}

                    {error && <p className="error-text">{error}</p>}

                    <button
                        className="btn btn-primary"
                        disabled={
                            busy ||
                            !username.trim() ||
                            password.length < 8 ||
                            (tab === "register" && !confirmPassword)
                        }
                    >
                        {busy
                            ? "Please wait..."
                            : tab === "login"
                                ? "Login →"
                                : "Create account →"}
                    </button>
                </form>

                <p className="tiny-note">
                    Username and password only. No email or phone required.
                </p>
            </section>
        </main>
    );
}
