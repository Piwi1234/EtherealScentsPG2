import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Encuentra tu aroma ideal — Perfumes por acorde en Bolivia | Ethereal Scents",
  description:
    "Elige tus acordes favoritos y descubre perfumes originales con los mejores precios en Bolivia. Filtra por género, concentración y tipo de casa.",
  alternates: { canonical: "https://www.etherealscents-bo.com/encuentra-tu-aroma" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
