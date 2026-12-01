"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { InvoiceTemplate } from "@/generated/prisma/client";
import { checkServerActionRateLimit } from "@/lib/rate-limit";

import { saveInitialBankAccount } from "@/actions/bank-settings";
import { getEffectivePlan } from "@/lib/effective-plan";
import { hasProFeatures } from "@/lib/plan-limits";

async function getUser() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) throw new Error("Unauthorized");
  return session.user;
}

export async function updateBankAccount(data: {
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
}) {
  await saveInitialBankAccount(data);
  return { success: true };
}

export async function updateInvoiceDesign(
  template: InvoiceTemplate,
  color: string,
  font: string
) {
  const user = await getUser();
  await checkServerActionRateLimit(user.id, "write");

  const effectivePlan = await getEffectivePlan(user.id);
  if (!hasProFeatures(effectivePlan)) {
    throw new Error("Fitur kustomisasi desain invoice hanya untuk pengguna Pro dan Business");
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      invoiceTemplate: template,
      invoiceColor: color,
      invoiceFont: font
    },
  });

  revalidatePath("/settings");
}
