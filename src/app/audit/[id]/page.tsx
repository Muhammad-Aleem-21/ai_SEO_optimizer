"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import AuditReport from "@/components/AuditReport";
import Navbar from "@/components/Navbar";
import { api } from "@/lib/client";
import type { AuditDetail } from "@/lib/types";

export default function AuditPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [audit, setAudit] = useState<AuditDetail | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ audit: AuditDetail }>(`/api/audits/${id}`)
      .then((d) => setAudit(d.audit))
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load audit"));
  }, [id]);

  async function remove() {
    if (!confirm("Delete this audit?")) return;
    await api(`/api/audits/${id}`, { method: "DELETE" });
    router.replace("/dashboard");
  }

  if (error) {
    return (
      <>
        <Navbar />
        <main className="mx-auto w-full max-w-6xl px-6 py-10">
          <p className="text-red-600">{error}</p>
          <Link href="/dashboard" className="mt-4 inline-block text-indigo-600 hover:underline">Back to dashboard</Link>
        </main>
      </>
    );
  }

  if (!audit) {
    return (
      <>
        <Navbar />
        <main className="mx-auto w-full max-w-6xl px-6 py-10 text-slate-500">Loading audit...</main>
      </>
    );
  }

  return (
    <>
      <Navbar />
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <AuditReport audit={audit} onAuditChange={setAudit} onDelete={remove} />
      </main>
    </>
  );
}
