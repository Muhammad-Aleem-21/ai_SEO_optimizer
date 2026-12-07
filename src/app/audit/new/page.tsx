import AuditForm from "@/components/AuditForm";
import Navbar from "@/components/Navbar";
import { getUserId } from "@/lib/auth";

export default async function NewAuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [sp, userId] = await Promise.all([searchParams, getUserId()]);
  const loggedIn = Boolean(userId);
  return (
    <>
      <Navbar loggedIn={loggedIn} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <AuditForm
          loggedIn={loggedIn}
          initial={{
            projectName: sp.project,
            mode: sp.mode === "text" ? "text" : "url",
            url: sp.url,
          }}
        />
      </main>
    </>
  );
}
