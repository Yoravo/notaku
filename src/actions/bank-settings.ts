"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { checkRateLimit, checkServerActionRateLimit } from "@/lib/rate-limit";
import { sendEmail } from "@/lib/email";
import { auditLog } from "@/lib/audit-log";
import { escapeHtml } from "@/lib/html";
import { bankAccountSchema } from "@/lib/validations";
import crypto from "crypto";

const BANK_OTP_TTL_MS = 10 * 60 * 1000;

function bankOtpIdentifier(userId: string): string {
  return `bank-change-otp:${userId}`;
}

function hashBankOtp(userId: string, salt: string, otpCode: string): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("Verifikasi rekening belum tersedia.");
  return crypto
    .createHmac("sha256", secret)
    .update(`bank-change-otp:${userId}:${salt}:${otpCode}`)
    .digest("hex");
}

async function getUser() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) throw new Error("Unauthorized");
  return session.user;
}

export async function saveInitialBankAccount(data: {
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
}) {
  const user = await getUser();
  await checkServerActionRateLimit(user.id, "write");

  const validated = bankAccountSchema.parse(data);

  const updated = await prisma.user.updateMany({
    where: {
      id: user.id,
      bankAccountNumber: null,
      bankAccountLocked: false,
    },
    data: {
      bankName: validated.bankName,
      bankAccountNumber: validated.bankAccountNumber.trim(),
      bankAccountName: validated.bankAccountName.trim().toUpperCase(),
      bankAccountLocked: true,
    },
  });

  if (updated.count === 0) {
    throw new Error(
      "Rekening sudah pernah didaftarkan. Gunakan verifikasi OTP email untuk mengubah data rekening."
    );
  }

  auditLog(
    "user.bank_account_setup",
    {
      userId: user.id,
      bankName: validated.bankName,
      accountNumber: validated.bankAccountNumber.trim(),
      accountName: validated.bankAccountName.trim().toUpperCase(),
    },
    { userId: user.id }
  );

  revalidatePath("/settings");
  revalidatePath("/wallet");
  return { success: true, message: "Rekening berhasil disimpan dan aktif!" };
}

export async function requestBankChangeOtp() {
  const user = await getUser();

  const isAllowed = await checkRateLimit(`otp:bank-change:${user.id}`, 3, 86400);
  if (!isAllowed) {
    return {
      success: false,
      error:
        "Batas harian tercapai. Anda hanya dapat meminta kode verifikasi OTP maksimal 3 kali dalam 24 jam demi keamanan akun.",
    };
  }

  const otpCode = crypto.randomInt(100000, 1000000).toString();
  const salt = crypto.randomBytes(16).toString("hex");
  const hashedValue = hashBankOtp(user.id, salt, otpCode);
  const id = bankOtpIdentifier(user.id);
  const expiresAt = new Date(Date.now() + BANK_OTP_TTL_MS);

  // Satu baris per akun; identifier baru membatalkan kode dan penghitung percobaan sebelumnya.
  const challenge = { identifier: `bank-otp:${salt}`, value: hashedValue, expiresAt };
  await prisma.verification.upsert({ where: { id }, create: { id, ...challenge }, update: challenge });

  try {
    const safeName = escapeHtml(user.name || "Pengguna NotaKu");

    await sendEmail({
      to: user.email,
      subject: "[NotaKu] Verifikasi perubahan rekening",
      html: `
        <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px; background-color: #ffffff;">
          <div style="margin-bottom: 20px; border-bottom: 2px solid #0f6b4f; padding-bottom: 12px;">
            <h2 style="margin: 0; color: #111827; font-size: 20px;">Nota<span style="color: #0f6b4f;">Ku</span></h2>
          </div>

          <h3 style="color: #111827; font-size: 16px; margin-top: 0;">Permintaan Perubahan Rekening Bank / E-Wallet</h3>
          <p style="color: #4b5563; font-size: 14px; line-height: 1.6;">
            Halo <strong>${safeName}</strong>, kami menerima permintaan untuk memperbarui data rekening bank / e-wallet pada akun NotaKu Anda.
          </p>

          <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 16px; text-align: center; margin: 24px 0;">
            <p style="margin: 0; color: #166534; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">Kode Verifikasi OTP Anda</p>
            <p style="margin: 8px 0 0; color: #0f6b4f; font-size: 32px; font-weight: 800; letter-spacing: 6px; font-family: monospace;">${otpCode}</p>
            <p style="margin: 8px 0 0; color: #15803d; font-size: 12px;">Kode ini hanya berlaku selama <strong>10 menit</strong>.</p>
          </div>

          <p style="color: #dc2626; font-size: 13px; line-height: 1.5; background-color: #fef2f2; padding: 12px; border-radius: 6px;">
            ⚠️ <strong>PENTING:</strong> Jangan berikan kode ini kepada siapa pun termasuk pihak yang mengatasnamakan NotaKu. Jika Anda tidak merasa melakukan permintaan ini, segera ganti kata sandi akun Anda.
          </p>

          <div style="margin-top: 24px; border-top: 1px solid #f3f4f6; padding-top: 16px; font-size: 12px; color: #9ca3af; text-align: center;">
            &copy; ${new Date().getFullYear()} NotaKu. Aplikasi Billing & Faktur UMKM Indonesia.
          </div>
        </div>
      `,
    });

    await auditLog(
      "auth.bank_change_otp_requested",
      {
        userId: user.id,
        expiresAt: expiresAt.toISOString(),
      },
      { userId: user.id }
    );

    return {
      success: true,
      message: `Kode OTP 6-digit telah dikirim ke ${user.email}. Silakan cek kotak masuk atau folder spam.`,
    };
  } catch {
    await prisma.verification.deleteMany({ where: { id, identifier: challenge.identifier } });
    console.error("Gagal mengirim email OTP.");
    return {
      success: false,
      error: "Gagal mengirim email verifikasi. Pastikan konfigurasi email aktif.",
    };
  }
}

export async function verifyOtpAndUpdateBankAccount(data: {
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
  otpCode: string;
}) {
  const user = await getUser();
  await checkServerActionRateLimit(user.id, "destructive");

  const validated = bankAccountSchema.parse({
    bankName: data.bankName,
    bankAccountNumber: data.bankAccountNumber,
    bankAccountName: data.bankAccountName,
  });

  const inputOtp = data.otpCode.trim();
  if (!/^\d{6}$/.test(inputOtp)) {
    return { success: false, error: "Kode OTP harus berupa 6 digit angka." };
  }

  const id = bankOtpIdentifier(user.id);
  const now = new Date();
  const normalizedAccountNumber = validated.bankAccountNumber.trim();
  const normalizedAccountName = validated.bankAccountName.trim().toUpperCase();

  // Consume OTP and update bank details in one transaction so concurrent or repeated replays fail.
  const result = await prisma.$transaction(async (tx) => {
    const otpRecord = await tx.verification.findUnique({ where: { id } });

    if (!otpRecord || !otpRecord.identifier.startsWith("bank-otp:")) {
      return {
        success: false as const,
        error: "Kode OTP tidak ditemukan atau belum pernah diminta. Silakan minta kode baru.",
      };
    }

    if (now > otpRecord.expiresAt) {
      await tx.verification.deleteMany({
        where: { id, identifier: otpRecord.identifier, value: otpRecord.value },
      });
      return {
        success: false as const,
        error: "Kode OTP telah kedaluwarsa. Silakan minta kode verifikasi baru.",
      };
    }

    const salt = otpRecord.identifier.slice("bank-otp:".length);
    const expectedBuf = Buffer.from(otpRecord.value, "utf8");
    const actualBuf = Buffer.from(hashBankOtp(user.id, salt, inputOtp), "utf8");
    const isMatch =
      expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (!isMatch) {
      return {
        success: false as const,
        wrongOtpIdentifier: otpRecord.identifier,
        wrongOtpValue: otpRecord.value,
        error: "Kode OTP salah. Periksa kembali email Anda.",
      };
    }

    const consumed = await tx.verification.deleteMany({
      where: {
        id,
        identifier: otpRecord.identifier,
        value: otpRecord.value,
        expiresAt: { gte: now },
      },
    });

    if (consumed.count !== 1) {
      return {
        success: false as const,
        error: "Kode OTP sudah digunakan atau telah kedaluwarsa. Silakan minta kode verifikasi baru.",
      };
    }

    const oldUser = await tx.user.findUnique({
      where: { id: user.id },
      select: { bankName: true, bankAccountNumber: true, bankAccountName: true },
    });

    await tx.user.update({
      where: { id: user.id },
      data: {
        bankName: validated.bankName,
        bankAccountNumber: normalizedAccountNumber,
        bankAccountName: normalizedAccountName,
        bankAccountLocked: true,
      },
    });

    return { success: true as const, oldUser };
  });

  if (!result.success) {
    if ("wrongOtpIdentifier" in result && result.wrongOtpIdentifier) {
      const withinAttempts = await checkRateLimit(`otp:bank-fail:${result.wrongOtpIdentifier}`, 4, 600);
      if (!withinAttempts) {
        await prisma.verification.deleteMany({
          where: { id, identifier: result.wrongOtpIdentifier, value: result.wrongOtpValue },
        });
        return {
          success: false,
          error: "Kode OTP dibatalkan karena terlalu banyak percobaan salah. Silakan minta kode baru.",
        };
      }
    }
    return { success: false, error: result.error };
  }

  await auditLog(
    "user.bank_account_updated_via_otp",
    {
      userId: user.id,
      oldBank: result.oldUser?.bankName,
      oldAccountNumber: result.oldUser?.bankAccountNumber,
      newBank: validated.bankName,
      newAccountNumber: normalizedAccountNumber,
      newAccountName: normalizedAccountName,
    },
    { userId: user.id }
  );

  revalidatePath("/settings");
  revalidatePath("/wallet");

  return {
    success: true,
    message: "Rekening bank berhasil diperbarui dengan aman!",
  };
}
