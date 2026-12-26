import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { budgetFor, listCallSessions, userForToken } from "@/lib/db";
import { SESSION_COOKIE } from "@/lib/auth";
import DashboardShell from "@/components/DashboardShell";

export default async function Dashboard() {
  const jar = await cookies();
  const user = await userForToken(jar.get(SESSION_COOKIE)?.value);
  if (!user) redirect("/login");

  const budget = await budgetFor(user.id);
  const sessions = (await listCallSessions(user.id, 50)).map((s) => ({
    id: s.id,
    title: s.title,
    status: s.status,
    minutes: Math.round(s.seconds_used / 60),
    createdAt: s.created_at,
    mode: s.mode,
  }));

  return (
    <DashboardShell
      user={{ email: user.email }}
      budget={budget}
      sessions={sessions}
    />
  );
}
