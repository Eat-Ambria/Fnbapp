// Ambria FnB — shared "is this a phone-width viewport" hook.
// Used to switch a dense grid/table layout to a stacked card layout on
// narrow screens, where CSS reflow alone can't relabel columns into
// label:value pairs. 1024px matches the breakpoint the admin shell's own
// slide-in sidebar switches at (theme.js, .ash-sidebar mobile rules) — the
// sidebar stays docked (eating ~270-290px) at any wider viewport, so a
// screen must already see "mobile" at that width to correctly size itself.
import { useState, useEffect } from "react";

const MOBILE_BREAKPOINT = 1024;

export function useIsMobile(breakpoint = MOBILE_BREAKPOINT) {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" && window.innerWidth <= breakpoint
  );
  useEffect(() => {
    function onResize() { setIsMobile(window.innerWidth <= breakpoint); }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [breakpoint]);
  return isMobile;
}

export default useIsMobile;
