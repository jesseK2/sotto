import Link from "next/link";
import ThemeToggle from "./ThemeToggle";

/** Sticky marketing nav, shared by the landing and pricing pages. */
export default function SiteNav({ signedIn }: { signedIn: boolean }) {
  return (
    <div className="nav-shell">
      <div className="wrap">
        <nav className="nav">
          <Link href="/" className="brand">
            <img
              className="brand-mark"
              src="/sotto-mark.png"
              alt=""
              width={22}
              height={22}
            />
            Sotto
          </Link>
          <div className="nav-center">
            <Link href="/#features">Features</Link>
            <Link href="/#how">How it works</Link>
            <Link href="/pricing">Pricing</Link>
            <Link href="/#faq">FAQ</Link>
          </div>
          <div className="nav-right">
            <ThemeToggle />
            {signedIn ? (
              <Link href="/dashboard" className="btn btn-primary">
                Dashboard
              </Link>
            ) : (
              <>
                <Link href="/login" className="hide-sm nav-signin">
                  Sign in
                </Link>
                <Link href="/signup" className="btn btn-primary">
                  Start free
                </Link>
              </>
            )}
          </div>
        </nav>
      </div>
    </div>
  );
}
