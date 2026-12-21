// The sign-in screens' logo lockup: the four-block mark (SigmaMark, the one
// logo) and then the "Sigma" wordmark, sized to the founder's logo file. In
// that file the mark is as tall as the lockup, the wordmark's capitals are
// centred on it, and the gap between them is about a third of the mark's
// width.
//
// SigmaMark draws its image at 84% of `size` (x 296/290 for the viewBox's
// margin), so the size below makes the image exactly `height` tall; the box
// around it is a little larger and overflows its wrapper invisibly.
import Link from "next/link";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { cn } from "@/lib/utils";

const MARK_IMAGE_RATIO = (0.84 * 296) / 290;

interface LockupProps {
  /** Height of the lockup (and of the mark) in px. */
  height?: number;
  /** Makes the lockup a link (the web steps link it home). */
  href?: string;
  className?: string;
}

export function SigninLockup({ height = 40, href, className }: LockupProps) {
  const markWidth = (height * 164) / 296;
  const inner = (
    <>
      <span
        aria-hidden="true"
        className="flex flex-none items-center justify-center"
        style={{ width: markWidth, height }}
      >
        <SigmaMark size={height / MARK_IMAGE_RATIO} title="" className="flex-none" />
      </span>
      {/* 31px weight 650 at 40px tall: the file's wordmark width and cap
          height in Inter. */}
      <span
        className="font-[650] leading-none tracking-[-0.02em] text-white"
        style={{ fontSize: height * 0.775 }}
      >
        Sigma
      </span>
    </>
  );
  const shared = cn("flex w-fit flex-none items-center", className);
  // The file's gap (6.6px at 40), less the mark image's own right margin and
  // the S's side bearing.
  const gap = { columnGap: height * 0.125 };
  if (href) {
    // A 44px target that keeps the lockup's own height in the layout.
    const slack = Math.max(0, (44 - height) / 2);
    return (
      <Link
        href={href}
        className={cn(
          shared,
          "rounded-[8px] transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-4 focus-visible:ring-offset-black"
        )}
        style={{ ...gap, paddingBlock: slack, marginBlock: -slack }}
      >
        {inner}
      </Link>
    );
  }
  return (
    <span className={shared} style={gap}>
      {inner}
    </span>
  );
}

/** The web steps' header lockup (40px, top right). Phones show no logo on the
 *  steps, as in the design. */
export function SigninHeader({ href = "/" }: { href?: string }) {
  return (
    <header className="hidden items-center justify-end px-[26px] py-[18px] min-[480px]:flex">
      <SigninLockup height={40} href={href} />
    </header>
  );
}
