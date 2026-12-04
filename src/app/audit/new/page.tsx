import AuditForm from "@/components/AuditForm";
import Navbar from "@/components/Navbar";

export default async function NewAuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return (
    <>
      <Navbar />
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        <AuditForm
          initial={{
            projectName: sp.project,
            mode: sp.mode === "text" ? "text" : "url",
            url: sp.url,
            targetKeyword: sp.keyword,
            related: sp.related,
          }}
        />
      </main>
    </>
  );
}
