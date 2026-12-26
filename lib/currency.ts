import { headers } from "next/headers";
import type { Currency } from "./plans";

/**
 * Which money to show, chosen only by the visitor's country (from IP).
 * Cloudflare sets the `cf-ipcountry` header on every request: Nigeria ("NG")
 * sees Naira; every other country sees US dollars. Without a country header
 * (local dev, tunnels) we show Naira.
 */
export async function getCurrency(): Promise<Currency> {
  const list = await headers();
  const country = (
    list.get("cf-ipcountry") ||
    list.get("x-vercel-ip-country") ||
    ""
  )
    .trim()
    .toUpperCase();
  if (!country) return "NGN";
  return country === "NG" ? "NGN" : "USD";
}
