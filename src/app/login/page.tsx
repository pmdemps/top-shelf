"use client";
import { useState } from "react";

export default function Login() {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  async function knock(e: React.FormEvent) {
    e.preventDefault();
    // The oldest speakeasy password in the book. It doesn't work here either.
    if (pw.trim().toLowerCase() === "swordfish") return setErr("Swordfish? That one's been burned since 1932.");
    const r = await fetch("/api/login", { method: "POST", body: JSON.stringify({ password: pw }) });
    if (r.ok) window.location.assign("/");
    else setErr("Wrong password. Bouncer says no.");
  }
  return (
    <main className="flex-1 flex items-center justify-center p-6" style={{ background: "repeating-linear-gradient(90deg, rgba(0,0,0,.16) 0 2px, transparent 2px 46px), linear-gradient(#1f4433, #122a20)" }}>
      <form onSubmit={knock} className="w-full max-w-xs space-y-4 text-center">
        {/* the slot in the door */}
        <svg viewBox="0 0 120 34" className="w-40 mx-auto" aria-hidden="true">
          <rect width="120" height="34" rx="5" fill="#c8a24a" />
          <rect x="8" y="8" width="104" height="18" rx="3" fill="#0b0a09" />
          <g fill="#f0e6d0" className="blink">
            <ellipse cx="46" cy="17" rx="6" ry="4" />
            <ellipse cx="74" cy="17" rx="6" ry="4" />
          </g>
          <circle cx="47" cy="17" r="2.2" fill="#0b0a09" />
          <circle cx="75" cy="17" r="2.2" fill="#0b0a09" />
        </svg>
        <h1 className="sign" style={{ fontSize: 52 }}>
          Top Shelf
        </h1>
        <p className="text-sage text-sm">Members only.</p>
        <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Password" aria-label="Password" className="field text-center" />
        <button className="btn btn-amber w-full">Knock</button>
        {err && (
          <p role="alert" className="text-bad text-sm">
            {err}
          </p>
        )}
      </form>
    </main>
  );
}
