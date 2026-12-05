import {
  Backpack,
  BookOpen,
  Dumbbell,
  Headphones,
  Laptop,
  Package,
  Shirt,
  Sofa,
  Watch,
  type LucideIcon,
} from "lucide-react";

import { usePersonaBehaviour } from "@/hooks/useBehaviour";
import { cn } from "@/lib/utils";

/** The seed data ships without photos, so each product gets a generated tile based on its category. */
const STYLES: Record<string, { icon: LucideIcon; gradient: string }> = {
  audio: { icon: Headphones, gradient: "from-sky-100 to-indigo-200 text-indigo-700" },
  wearables: { icon: Watch, gradient: "from-violet-100 to-fuchsia-200 text-fuchsia-700" },
  electronics: { icon: Laptop, gradient: "from-blue-100 to-cyan-200 text-blue-700" },
  "home-kitchen": { icon: Sofa, gradient: "from-amber-50 to-orange-200 text-orange-700" },
  "sports-outdoors": { icon: Dumbbell, gradient: "from-emerald-100 to-teal-200 text-emerald-700" },
  clothing: { icon: Shirt, gradient: "from-rose-100 to-pink-200 text-rose-700" },
  "bags-accessories": { icon: Backpack, gradient: "from-stone-100 to-amber-200 text-amber-800" },
  "books-stationery": { icon: BookOpen, gradient: "from-lime-50 to-green-200 text-green-800" },
};

const PRIORITY = ["audio", "wearables", ...Object.keys(STYLES).filter((k) => k !== "audio" && k !== "wearables")];

const FALLBACK = { icon: Package, gradient: "from-slate-100 to-slate-200 text-slate-600" };

interface ProductImageProps {
  name: string;
  categorySlugs: string[];
  imageUrl?: string | null;
  className?: string;
  iconClassName?: string;
}

export function ProductImage({ name, categorySlugs, imageUrl, className, iconClassName }: ProductImageProps) {
  // problem_user: every product shows the same placeholder image.
  const sameImage = usePersonaBehaviour("problem_user");
  if (imageUrl && !sameImage) {
    return <img src={imageUrl} alt={name} className={cn("aspect-square w-full object-cover", className)} loading="lazy" />;
  }
  // Sub-categories (audio, wearables) are more specific than their parent, so they win.
  const slug = sameImage ? undefined : PRIORITY.find((key) => categorySlugs.includes(key));
  const style = (slug && STYLES[slug]) || FALLBACK;
  const Icon = style.icon;
  return (
    <div
      className={cn("flex aspect-square w-full items-center justify-center bg-gradient-to-br", style.gradient, className)}
      role="img"
      aria-label={name}
    >
      <Icon className={cn("size-1/3 opacity-80", iconClassName)} strokeWidth={1.4} aria-hidden />
    </div>
  );
}
