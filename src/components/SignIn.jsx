import { useState } from "react";
import { LogIn } from "lucide-react";

// Username + password form for the scan and manage pages
export default function SignIn({ login, title = "Sign in", note }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(err.message);
      setPassword("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card signin" onSubmit={submit}>
      <h2>{title}</h2>
      {note && <p className="muted">{note}</p>}
      <label className="field">
        <span className="field-label">Username</span>
        <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" required />
      </label>
      <label className="field">
        <span className="field-label">Password</span>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
      </label>
      {error && (
        <p className="notice notice-critical" role="alert">
          {error}
        </p>
      )}
      <button className="btn btn-primary" disabled={busy || !username || !password}>
        <LogIn size={18} /> {busy ? "Signing in…" : "Sign in"}
      </button>
      <p className="muted small">Ask an admin for an account. You stay signed in on this device for 12 hours.</p>
    </form>
  );
}
