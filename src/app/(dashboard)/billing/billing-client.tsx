"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { UpgradeButton } from "@/components/upgrade-button";
import { formatDateWIB } from "@/lib/invoice-utils";
import {
  SparklesIcon,
  CheckBadgeIcon,
  DocumentTextIcon,
  UsersIcon,
  BoltIcon,
  ArrowPathIcon,
  CheckCircleIcon,
  ClockIcon,
  ExclamationTriangleIcon,
} from "@heroicons/react/24/outline";
import { useTranslations } from "next-intl";

type UserBillingData = {
  id: string;
  name: string;
  email: string;
  plan: string;
  subscription: {
    currentPeriodEnd: Date | null;
    status: string;
  } | null;
};

interface BillingClientProps {
  user: UserBillingData;
  invoiceUsage: {
    used: number;
    limit: number;
  };
  customerUsage: {
    used: number;
    limit: number;
  };
  initialAttemptId?: string | null;
}

type PaymentCheckState = "idle" | "checking" | "completed" | "pending" | "rejected" | "error";

export function BillingClient({
  user,
  invoiceUsage,
  customerUsage,
  initialAttemptId = null,
}: BillingClientProps) {
  const router = useRouter();
  const tBilling = useTranslations("billing");
  const isBusiness = user.plan === "BUSINESS";
  const isPro = user.plan === "PRO";
  const isLite = user.plan === "LITE";
  const isPaid = isLite || isPro || isBusiness;

  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{
    attemptId: string;
    retry: number;
    state: "completed" | "pending" | "rejected" | "error";
  }>();
  const paymentCheck: PaymentCheckState = !initialAttemptId
    ? "idle"
    : result?.attemptId === initialAttemptId && result.retry === retry
      ? result.state
      : "checking";

  useEffect(() => {
    if (!initialAttemptId) return;
    const attemptId = initialAttemptId;
    const controller = new AbortController();

    async function verifyAttempt() {
      try {
        const response = await fetch(`/api/payment/create?attemptId=${encodeURIComponent(attemptId)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Payment verification failed");
        const data = await response.json();
        if (controller.signal.aborted) return;

        const state = data.state === "completed" ? "completed"
          : data.state === "pending" || data.state === "busy" ? "pending"
          : data.state === "rejected" && String(data.reason).startsWith("provider_") ? "rejected"
          : "error";
        setResult({ attemptId, retry, state });
        if (state === "completed") router.refresh();
      } catch {
        if (!controller.signal.aborted) setResult({ attemptId, retry, state: "error" });
      }
    }

    void verifyAttempt();
    return () => controller.abort();
  }, [initialAttemptId, retry, router]);

  const invoicePercent = isPaid
    ? 0
    : Math.min(100, Math.round((invoiceUsage.used / invoiceUsage.limit) * 100));

  const customerPercent = isPaid
    ? 0
    : Math.min(100, Math.round((customerUsage.used / customerUsage.limit) * 100));

  return (
    <div className="space-y-6">
      {/* Page Header (Reactive Translation) */}
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {tBilling("title")}
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
          {tBilling("subtitle")}
        </p>
      </div>

      {paymentCheck !== "idle" && (
        <div
          role="status"
          className={`rounded-2xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
            paymentCheck === "completed"
              ? "border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200"
              : paymentCheck === "pending" || paymentCheck === "checking"
                ? "border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200"
                : "border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200"
          }`}
        >
          <div className="flex items-start gap-3">
            {paymentCheck === "completed" ? (
              <CheckCircleIcon className="h-5 w-5 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
            ) : paymentCheck === "checking" ? (
              <ArrowPathIcon aria-hidden="true" className="h-5 w-5 shrink-0 mt-0.5 motion-safe:animate-spin text-amber-600 dark:text-amber-400" />
            ) : paymentCheck === "pending" ? (
              <ClockIcon className="h-5 w-5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            ) : (
              <ExclamationTriangleIcon className="h-5 w-5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
            )}
            <div className="space-y-0.5">
              <p className="text-sm font-semibold">
                {paymentCheck === "checking"
                  ? tBilling("paymentCheckingTitle")
                  : paymentCheck === "completed"
                    ? tBilling("paymentCompletedTitle")
                    : paymentCheck === "pending"
                      ? tBilling("paymentPendingTitle")
                      : paymentCheck === "rejected"
                        ? tBilling("paymentRejectedTitle")
                        : tBilling("paymentErrorTitle")}
              </p>
              <p className="text-xs opacity-90">
                {paymentCheck === "checking"
                  ? tBilling("paymentCheckingDesc")
                  : paymentCheck === "completed"
                    ? tBilling("paymentCompletedDesc")
                    : paymentCheck === "pending"
                      ? tBilling("paymentPendingDesc")
                      : paymentCheck === "rejected"
                        ? tBilling("paymentRejectedDesc")
                        : tBilling("paymentErrorDesc")}
              </p>
            </div>
          </div>

          {initialAttemptId && (paymentCheck === "pending" || paymentCheck === "error") && (
            <button
              type="button"
              onClick={() => setRetry((value) => value + 1)}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-current/25 bg-white/80 dark:bg-slate-900/70 px-4 py-2 text-xs font-semibold transition hover:opacity-90 cursor-pointer"
            >
              <ArrowPathIcon aria-hidden="true" className="h-4 w-4" />
              {tBilling("paymentRecheckButton")}
            </button>
          )}
        </div>
      )}

      {/* Active Plan Overview Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 shadow-2xs space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-5">
          <div className="flex items-center gap-3.5">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
                isBusiness
                  ? "bg-violet-100 dark:bg-violet-950/60 text-violet-700 dark:text-violet-400"
                  : isPro
                  ? "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400"
                  : isLite
                  ? "bg-cyan-100 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-400"
                  : "bg-emerald-50 dark:bg-emerald-950/60 text-[#0f6b4f] dark:text-emerald-400"
              }`}
            >
              {isPaid ? (
                <SparklesIcon className="h-6 w-6" />
              ) : (
                <BoltIcon className="h-6 w-6" />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {isBusiness
                    ? tBilling("bizMember")
                    : isPro
                    ? tBilling("proMember")
                    : isLite
                    ? tBilling("liteMember")
                    : tBilling("freeMember")}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    isBusiness
                      ? "bg-violet-50 dark:bg-violet-950/60 text-violet-800 dark:text-violet-300 border border-violet-300 dark:border-violet-700"
                      : isPro
                      ? "bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700"
                      : isLite
                      ? "bg-cyan-50 dark:bg-cyan-950/60 text-cyan-800 dark:text-cyan-300 border border-cyan-300 dark:border-cyan-700"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
                  }`}
                >
                  {isPaid ? tBilling("activeBadge") : tBilling("freeBadge")}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isBusiness
                  ? tBilling("bizDesc")
                  : isPro
                  ? tBilling("proDesc")
                  : isLite
                  ? tBilling("liteDesc")
                  : tBilling("freeDesc")}
              </p>
            </div>
          </div>

          {!isBusiness && (
            <UpgradeButton
              initialPlan={isPro ? "BUSINESS" : "PRO"}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0f6b4f] px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-xs hover:bg-[#0c5740] transition-colors cursor-pointer min-h-[44px]"
            />
          )}
        </div>

        {/* Expiration details if active */}
        {isPaid && user.subscription?.currentPeriodEnd && (
          <div className="rounded-xl bg-amber-50/60 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-medium">
              <CheckBadgeIcon className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                {tBilling("activeUntil")}{" "}
                <strong className="font-bold text-slate-900 dark:text-white">
                  {formatDateWIB(user.subscription.currentPeriodEnd, {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                </strong>
              </span>
            </div>
            <span className="text-[11px] text-amber-700 dark:text-amber-400">
              {tBilling("autoRenewNote")}
            </span>
          </div>
        )}

        {/* Quota Progress Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Invoices Quota */}
          <div className="rounded-xl bg-slate-50/80 dark:bg-slate-800/60 p-4 border border-slate-200/70 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <DocumentTextIcon className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  {tBilling("invoicesQuota")}
                </span>
              </div>
              <span className="text-xs font-bold font-mono text-slate-900 dark:text-white">
                {isPaid ? (
                  <span className="text-emerald-700 dark:text-emerald-400">{tBilling("quotaUnlimited")}</span>
                ) : (
                  `${invoiceUsage.used} / ${invoiceUsage.limit}`
                )}
              </span>
            </div>

            {!isPaid && (
              <>
                <div className="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      invoicePercent >= 80 ? "bg-rose-500" : "bg-[#0f6b4f]"
                    }`}
                    style={{ width: `${invoicePercent}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {tBilling("quotaResetNote")}
                </p>
              </>
            )}

            {isPaid && (
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1 font-medium">
                <CheckBadgeIcon className="w-3.5 h-3.5" />
                {tBilling("proBenefitInvoices")}
              </p>
            )}
          </div>

          {/* Customers Quota */}
          <div className="rounded-xl bg-slate-50/80 dark:bg-slate-800/60 p-4 border border-slate-200/70 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UsersIcon className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  {tBilling("customersQuota")}
                </span>
              </div>
              <span className="text-xs font-bold font-mono text-slate-900 dark:text-white">
                {isPaid ? (
                  <span className="text-emerald-700 dark:text-emerald-400">{tBilling("quotaUnlimited")}</span>
                ) : (
                  `${customerUsage.used} / ${customerUsage.limit}`
                )}
              </span>
            </div>

            {!isPaid && (
              <>
                <div className="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      customerPercent >= 80 ? "bg-rose-500" : "bg-[#0f6b4f]"
                    }`}
                    style={{ width: `${customerPercent}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {tBilling("freeLimitCustomers")}
                </p>
              </>
            )}

            {isPaid && (
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1 font-medium">
                <CheckBadgeIcon className="w-3.5 h-3.5" />
                {tBilling("proBenefitCustomers")}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Feature Comparison Matrix */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 shadow-2xs space-y-5">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            {tBilling("compareTitle")}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {tBilling("compareSubtitle")}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[600px]">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold">
                <th className="py-3 px-3">{tBilling("tableFeature")}</th>
                <th className="py-3 px-3 text-center">{tBilling("tableFree")}</th>
                <th className="py-3 px-3 text-center text-cyan-700 dark:text-cyan-400 bg-cyan-50/40 dark:bg-cyan-950/20">
                  LITE
                </th>
                <th className="py-3 px-3 text-center text-[#0f6b4f] bg-emerald-50/40 dark:bg-emerald-950/20">
                  {tBilling("tablePro")}
                </th>
                <th className="py-3 px-3 text-center text-violet-700 dark:text-violet-400 bg-violet-50/40 dark:bg-violet-950/20">
                  {tBilling("tableBiz")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              <tr>
                <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-200">
                  {tBilling("monthlyInvoiceLimit")}
                </td>
                <td className="py-3 px-3 text-center text-slate-600 dark:text-slate-400">
                  {tBilling("fiveInvoices")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-cyan-700 dark:text-cyan-400 bg-cyan-50/40 dark:bg-cyan-950/20">
                  {tBilling("unlimited")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-[#0f6b4f] dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/20">
                  {tBilling("unlimited")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-violet-700 dark:text-violet-400 bg-violet-50/40 dark:bg-violet-950/20">
                  {tBilling("unlimited")}
                </td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-200">
                  {tBilling("watermarkBranding")}
                </td>
                <td className="py-3 px-3 text-center text-slate-600 dark:text-slate-400">
                  {tBilling("withWatermark")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-cyan-700 dark:text-cyan-400 bg-cyan-50/40 dark:bg-cyan-950/20">
                  {tBilling("noWatermark")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-[#0f6b4f] dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/20">
                  {tBilling("noWatermark")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-violet-700 dark:text-violet-400 bg-violet-50/40 dark:bg-violet-950/20">
                  {tBilling("noWatermark")}
                </td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-200">
                  {tBilling("pdfTemplates")}
                </td>
                <td className="py-3 px-3 text-center text-slate-600 dark:text-slate-400">
                  {tBilling("classicOnly")}
                </td>
                <td className="py-3 px-3 text-center text-slate-600 dark:text-slate-400 bg-cyan-50/40 dark:bg-cyan-950/20">
                  {tBilling("classicOnly")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-[#0f6b4f] dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/20">
                  {tBilling("allTemplates")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-violet-700 dark:text-violet-400 bg-violet-50/40 dark:bg-violet-950/20">
                  {tBilling("allTemplates")}
                </td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-200">
                  {tBilling("automatedPayments")}
                </td>
                <td className="py-3 px-3 text-center text-emerald-600 dark:text-emerald-400 font-bold">
                  {tBilling("available")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-cyan-700 dark:text-cyan-400 bg-cyan-50/40 dark:bg-cyan-950/20">
                  {tBilling("available")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-[#0f6b4f] dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/20">
                  {tBilling("available")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-violet-700 dark:text-violet-400 bg-violet-50/40 dark:bg-violet-950/20">
                  {tBilling("available")}
                </td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-200">
                  {tBilling("savedClientLimit")}
                </td>
                <td className="py-3 px-3 text-center text-slate-600 dark:text-slate-400">
                  {tBilling("twentyClients")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-cyan-700 dark:text-cyan-400 bg-cyan-50/40 dark:bg-cyan-950/20">
                  {tBilling("unlimited")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-[#0f6b4f] dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/20">
                  {tBilling("unlimited")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-violet-700 dark:text-violet-400 bg-violet-50/40 dark:bg-violet-950/20">
                  {tBilling("unlimited")}
                </td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-200">
                  {tBilling("digitalSignatureStamp")}
                </td>
                <td className="py-3 px-3 text-center text-slate-400">-</td>
                <td className="py-3 px-3 text-center text-slate-400 bg-cyan-50/40 dark:bg-cyan-950/20">-</td>
                <td className="py-3 px-3 text-center font-bold text-[#0f6b4f] dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/20">
                  {tBilling("included")}
                </td>
                <td className="py-3 px-3 text-center font-bold text-violet-700 dark:text-violet-400 bg-violet-50/40 dark:bg-violet-950/20">
                  {tBilling("included")}
                </td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-200">
                  {tBilling("customDomainFeature")}
                </td>
                <td className="py-3 px-3 text-center text-slate-400">-</td>
                <td className="py-3 px-3 text-center text-slate-400 bg-cyan-50/40 dark:bg-cyan-950/20">-</td>
                <td className="py-3 px-3 text-center text-slate-400 bg-emerald-50/40 dark:bg-emerald-950/20">-</td>
                <td className="py-3 px-3 text-center font-bold text-violet-700 dark:text-violet-400 bg-violet-50/40 dark:bg-violet-950/20">
                  {tBilling("included")}
                </td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-200">
                  {tBilling("apiWebhooksFeature")}
                </td>
                <td className="py-3 px-3 text-center text-slate-400">-</td>
                <td className="py-3 px-3 text-center text-slate-400 bg-cyan-50/40 dark:bg-cyan-950/20">-</td>
                <td className="py-3 px-3 text-center text-slate-400 bg-emerald-50/40 dark:bg-emerald-950/20">-</td>
                <td className="py-3 px-3 text-center font-bold text-violet-700 dark:text-violet-400 bg-violet-50/40 dark:bg-violet-950/20">
                  {tBilling("included")}
                </td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-200">
                  {tBilling("botAlertsFeature")}
                </td>
                <td className="py-3 px-3 text-center text-slate-400">-</td>
                <td className="py-3 px-3 text-center text-slate-400 bg-cyan-50/40 dark:bg-cyan-950/20">-</td>
                <td className="py-3 px-3 text-center text-slate-400 bg-emerald-50/40 dark:bg-emerald-950/20">-</td>
                <td className="py-3 px-3 text-center font-bold text-violet-700 dark:text-violet-400 bg-violet-50/40 dark:bg-violet-950/20">
                  {tBilling("included")}
                </td>
              </tr>
              <tr>
                <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-200">
                  {tBilling("payoutPriorityFeature")}
                </td>
                <td className="py-3 px-3 text-center text-slate-600 dark:text-slate-400">{tBilling("standard")}</td>
                <td className="py-3 px-3 text-center text-slate-600 dark:text-slate-400 bg-cyan-50/40 dark:bg-cyan-950/20">{tBilling("standard")}</td>
                <td className="py-3 px-3 text-center text-slate-600 dark:text-slate-400 bg-emerald-50/40 dark:bg-emerald-950/20">{tBilling("standard")}</td>
                <td className="py-3 px-3 text-center font-bold text-violet-700 dark:text-violet-400 bg-violet-50/40 dark:bg-violet-950/20">
                  {tBilling("priorityFast")}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {!isBusiness && (
          <div className="pt-3 flex justify-end">
            <UpgradeButton className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0f6b4f] px-6 py-2.5 text-xs sm:text-sm font-bold text-white shadow-xs hover:bg-[#0c5740] transition-colors cursor-pointer" />
          </div>
        )}
      </div>
    </div>
  );
}
