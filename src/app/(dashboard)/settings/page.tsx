import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { SettingsTabsClient } from "./settings-tabs-client";
import { getDeveloperSettings } from "@/actions/developer";
import { getBotNotificationSettings } from "@/actions/notifications";
import { resolveEffectivePlan } from "@/lib/effective-plan";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pengaturan Akun & Bisnis",
};

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;

  const VALID_TABS = ["profile", "bank", "template", "domain", "developer", "notifications", "security"] as const;
  const initialTab = VALID_TABS.includes(tab as any) ? (tab as typeof VALID_TABS[number]) : "profile";

  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    redirect("/login");
  }

  const [user, devSettings, botSettings] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      include: {
        subscription: { select: { status: true, plan: true, currentPeriodEnd: true } },
      },
    }),
    getDeveloperSettings(),
    getBotNotificationSettings(),
  ]);

  if (!user) {
    redirect("/login");
  }

  const effectivePlan = resolveEffectivePlan(user);
  const baseDomain = process.env.NEXT_PUBLIC_APP_DOMAIN || "notaku.store";

  return (
    <div className="w-full max-w-7xl mx-auto">
      <SettingsTabsClient
        key={initialTab}
        user={{
          id: user.id,
          name: user.name,
          email: user.email,
          businessName: user.businessName,
          phone: user.phone,
          address: user.address,
          logoUrl: user.logoUrl,
          signatureUrl: user.signatureUrl,
          stampUrl: user.stampUrl,
          bankName: user.bankName,
          bankAccountNumber: user.bankAccountNumber,
          bankAccountName: user.bankAccountName,
          bankAccountLocked: user.bankAccountLocked,
          receiveNewsletter: user.receiveNewsletter,
          plan: effectivePlan,
          invoiceTemplate: user.invoiceTemplate,
          invoiceColor: user.invoiceColor ?? "#0f6b4f",
          invoiceFont: user.invoiceFont ?? "Helvetica",
        }}
        domainData={{
          plan: effectivePlan,
          customDomain: user.customDomain,
          customDomainVerified: user.customDomainVerified,
          customDomainTxt: user.customDomainTxt,
          subdomainSlug: user.subdomainSlug,
          cnameTarget: process.env.NEXT_PUBLIC_CNAME_TARGET || "cname.notaku.store",
          subdomainUrl: user.subdomainSlug ? `https://${user.subdomainSlug}.${baseDomain}` : null,
          customDomainUrl:
            user.customDomain && user.customDomainVerified ? `https://${user.customDomain}` : null,
        }}
        developerData={{
          isPro: devSettings.isPro,
          apiKeys: devSettings.apiKeys,
          webhooks: devSettings.webhooks,
        }}
        botNotificationData={botSettings}
        initialTab={initialTab}
      />
    </div>
  );
}

