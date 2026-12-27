import { headers } from "next/headers";
import type { Currency } from "./plans";

/** Turn a two-letter country code into the money we show there. */
function currencyFor(country: string): Currency | undefined {
  const code = country.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return undefined;
  if (code === "XX" || code === "T1") return undefined; // unknown country
  return code === "NG" ? "NGN" : "USD";
}

/**
 * Which money to show, chosen only by the visitor's country (from IP).
 * Nigeria sees Naira; every other country sees US dollars. Without a country
 * (local dev, unknown IP) we show Naira.
 */
export async function getCurrency(): Promise<Currency> {
  // On Cloudflare Workers the country is on the request itself (ctx.cf.country),
  // so it still works when a proxy drops the cf-ipcountry header.
  try {
    const mod: any = await import("@opennextjs/cloudflare");
    const ctx: any = await mod.getCloudflareContext({ async: true });
    const fromEdge = currencyFor(String(ctx?.cf?.country ?? ""));
    if (fromEdge) return fromEdge;
  } catch {
    // Not on Workers: use the headers below.
  }

  const list = await headers();
  const country =
    list.get("cf-ipcountry") || list.get("x-vercel-ip-country") || "";
  return currencyFor(country) ?? "NGN";
}
