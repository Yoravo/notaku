import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getRecurringInvoices } from "@/actions/recurring-invoices";
import { getEffectivePlan } from "@/lib/effective-plan";
import { hasProFeatures } from "@/lib/plan-limits";
import { RecurringInvoicesClient } from "./recurring-invoices-client";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Tagihan Berulang (Recurring)",
};

export const dynamic = "force-dynamic";

export default async function RecurringInvoicesPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");

  const effectivePlan = await getEffectivePlan(session.user.id);
  const isPro = hasProFeatures(effectivePlan);
  const recurringList = isPro ? await getRecurringInvoices() : [];

  return (
    <RecurringInvoicesClient
      recurringList={recurringList}
      isPro={isPro}
    />
  );
}
