// Buttons and links are at least 40px on a phone (DESIGN.md section 11; globals.css .touch-targets).
export default function TouchTargetsLayout({ children }: { children: React.ReactNode }) {
  return <div className="touch-targets">{children}</div>;
}
