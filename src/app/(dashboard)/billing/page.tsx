import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { canCreateInvoice, canCreateCustomer } from "@/lib/plan-limits";
import { resolveEffectivePlan } from "@/lib/effective-plan";
import { BillingClient } from "./billing-client";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Paket & Kuota",
};

export const dynamic = "force-dynamic";

export default async function BillingPage({
  searchParams,
}: {
  searchParams?: Promise<{ attemptId?: string | string[] }>;
}) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect("/login");
  }

  const resolvedParams = searchParams ? await searchParams : undefined;
  const rawAttemptId = Array.isArray(resolvedParams?.attemptId)
    ? resolvedParams.attemptId[0]
    : resolvedParams?.attemptId;
  const initialAttemptId =
    typeof rawAttemptId === "string" && rawAttemptId.trim().length > 0 && rawAttemptId.trim().length <= 128
      ? rawAttemptId.trim()
      : null;

  const [user, invoiceQuota, customerQuota] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      include: {
        subscription: true,
      },
    }),
    canCreateInvoice(session.user.id),
    canCreateCustomer(session.user.id),
  ]);

  if (!user) {
    redirect("/login");
  }

  const effectivePlan = resolveEffectivePlan(user);

  return (
    <div className="w-full max-w-7xl mx-auto">
      <BillingClient
        user={{
          id: user.id,
          name: user.name,
          email: user.email,
          plan: effectivePlan,
          subscription: user.subscription
            ? {
                currentPeriodEnd: user.subscription.currentPeriodEnd,
                status: user.subscription.status,
              }
            : null,
        }}
        invoiceUsage={{
          used: invoiceQuota.used,
          limit: invoiceQuota.limit,
        }}
        customerUsage={{
          used: customerQuota.used,
          limit: customerQuota.limit,
        }}
        initialAttemptId={initialAttemptId}
      />
    </div>
  );
}
