import { Outlet } from "react-router";

import { usePersonaBehaviour } from "@/hooks/useBehaviour";
import { cn } from "@/lib/utils";
import { EnvironmentBar } from "./EnvironmentBar";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";

/**
 * Storefront shell. `workspace` pages (SQL Practice) fill the viewport below the header,
 * without the centred content column and the footer.
 */
export function AppLayout({ workspace = false }: { workspace?: boolean }) {
  // visual_user persona: switches on the deliberate CSS inconsistencies in index.css.
  const visualDefects = usePersonaBehaviour("visual_user");
  return (
    <div
      className={cn("flex min-h-screen flex-col", workspace && "lg:h-screen")}
      data-visual-defects={visualDefects ? "" : undefined}
    >
      <EnvironmentBar />
      <SiteHeader />
      <main
        className={cn("w-full flex-1", workspace ? "min-h-0" : "mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8")}
        data-testid="main-content"
      >
        <Outlet />
      </main>
      {!workspace && <SiteFooter />}
    </div>
  );
}
