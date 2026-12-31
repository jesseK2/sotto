import Link from "next/link";

export default function SiteFooter() {
  return (
    <div className="wrap">
      <footer className="footer">
        <div className="footer-brand">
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
          <p className="small" style={{ margin: "10px 0 0" }}>
            Live answers while the call is still happening.
          </p>
        </div>
        <div className="footer-col">
          <h4>Product</h4>
          <Link href="/#features">Features</Link>
          <Link href="/#how">How it works</Link>
          <Link href="/pricing">Pricing</Link>
          <Link href="/#faq">FAQ</Link>
        </div>
        <div className="footer-col">
          <h4>Account</h4>
          <Link href="/signup">Start free</Link>
          <Link href="/login">Sign in</Link>
          <Link href="/dashboard">Dashboard</Link>
          <Link href="/privacy">Privacy policy</Link>
        </div>
      </footer>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} Sotto</span>
        <span className="footer-note">
          Use Sotto where AI assistance is allowed. Many employers forbid live
          AI help in real interviews — check the rules you agreed to, and
          don&apos;t record anyone without their consent.
        </span>
      </div>
    </div>
  );
}
