import type { Metadata } from "next";
import { PpnCalculatorClient } from "./ppn-calculator-client";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";

const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "https://notaku.store";

export const metadata: Metadata = {
  title: "Kalkulator PPN 11%, 12% & DPP Online",
  description:
    "Hitung DPP dan PPN 11% atau 12% secara online. Pilih harga termasuk atau belum termasuk pajak, lalu lihat rincian perhitungan. Gratis tanpa registrasi.",
  keywords: [
    "kalkulator ppn online",
    "hitung dpp dan ppn",
    "kalkulator ppn 11 persen",
    "kalkulator ppn 12 persen",
    "cara hitung dpp ppn",
    "rumus ppn include exclude",
    "pajak pertambahan nilai online",
  ],
  alternates: {
    canonical: `${baseUrl}/kalkulator-ppn`,
  },
  openGraph: {
    type: "website",
    locale: "id_ID",
    url: `${baseUrl}/kalkulator-ppn`,
    title: "Kalkulator PPN 11% & 12% dan DPP Online Indonesia · NotaKu",
    description:
      "Hitung otomatis DPP dan PPN (11% / 12%) online dalam hitungan detik. Gratis untuk akuntan, bisnis, dan UMKM.",
    siteName: "NotaKu",
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "Kalkulator PPN Online - NotaKu",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Kalkulator PPN 11% & 12% dan DPP Online Indonesia · NotaKu",
    description: "Kalkulator akurat menghitung PPN dan DPP (include/exclude) online.",
    images: ["/opengraph-image"],
  },
};

export default async function PpnCalculatorPage() {
  const session = await auth.api.getSession({ headers: await headers() });

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "Kalkulator PPN & DPP Online - NotaKu",
    url: `${baseUrl}/kalkulator-ppn`,
    applicationCategory: "BusinessApplication",
    operatingSystem: "All",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "IDR",
    },
    description:
      "Kalkulator hitung otomatis nilai DPP, PPN 11%, dan PPN 12% untuk tagihan dan transaksi bisnis di Indonesia.",
  };

  // TODO(SEO-TAX): Verifikasi jawaban FAQ PPN (tarif 11%/12%, rumus DPP, rujukan UU HPP)
  // terhadap sumber DJP/PMK terbaru sebelum dipublikasikan. Jangan mengarang kutipan peraturan.
  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: "Bagaimana rumus menghitung PPN Exclude (belum termasuk pajak)?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Jika harga belum termasuk pajak (DPP), rumus perhitungannya adalah PPN = DPP × Tarif Pajak (11% atau 12%), dan Total Tagihan = DPP + PPN.",
        },
      },
      {
        "@type": "Question",
        name: "Bagaimana rumus menghitung PPN Include (sudah termasuk pajak)?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Jika harga sudah termasuk pajak, nilai DPP dihitung dengan DPP = Total Akhir ÷ (1 + Tarif Pajak), dan PPN = Total Akhir - DPP.",
        },
      },
      {
        "@type": "Question",
        name: "Berapa tarif PPN yang berlaku di Indonesia?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Tarif PPN yang berlaku di Indonesia saat ini adalah 11% dan 12% sesuai regulasi Undang-Undang Harmonisasi Peraturan Perpajakan (UU HPP).",
        },
      },
    ],
  };

  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "Beranda",
        item: baseUrl,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: "Pusat Alat Bisnis",
        item: `${baseUrl}/tools`,
      },
      {
        "@type": "ListItem",
        position: 3,
        name: "Kalkulator PPN",
        item: `${baseUrl}/kalkulator-ppn`,
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <PpnCalculatorClient session={session} />
    </>
  );
}
