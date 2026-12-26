"use client";

import { createContext, useContext } from "react";
import type { Currency } from "@/lib/plans";

const CurrencyContext = createContext<Currency>("NGN");

/** The money prices are shown in, for every client component on the page. */
export function useCurrency(): Currency {
  return useContext(CurrencyContext);
}

/**
 * Passes the country-based currency (Naira in Nigeria, US dollars elsewhere)
 * from the server to client components. The visitor cannot change it.
 */
export default function CurrencyProvider({
  initial,
  children,
}: {
  initial: Currency;
  children: React.ReactNode;
}) {
  return (
    <CurrencyContext.Provider value={initial}>
      {children}
    </CurrencyContext.Provider>
  );
}
