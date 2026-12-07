"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { btnGhost, btnPrimary } from "@/lib/client";

export default function Navbar({ loggedIn = true }: { loggedIn?: boolean }) {
  const router = useRouter();

  async function logout() {
    await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    });
    router.replace("/login");
  }

  return (
    <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
        <Link href={loggedIn ? "/dashboard" : "/"} className="font-semibold">AI SEO Optimizer</Link>
        <nav className="flex items-center gap-2 text-sm">
          {loggedIn ? (
            <>
              <Link href="/dashboard" className="rounded-lg px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800">Dashboard</Link>
              <Link href="/audit/new" className="rounded-lg px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800">New audit</Link>
              <button onClick={logout} className={btnGhost}>Log out</button>
            </>
          ) : (
            <>
              <Link href="/audit/new" className="rounded-lg px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800">Free audit</Link>
              <Link href="/login" className={btnGhost}>Log in</Link>
              <Link href="/register" className={btnPrimary}>Get started</Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
