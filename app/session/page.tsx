import LiveSession from "@/components/LiveSession";

export const dynamic = "force-dynamic";

export default async function SessionPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const { id } = await searchParams;
  if (!id) {
    return (
      <main className="wrap" style={{ paddingTop: 60 }}>
        <div className="card">Missing session id.</div>
      </main>
    );
  }
  return <LiveSession sessionId={id} />;
}
