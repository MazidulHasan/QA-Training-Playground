import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

interface CheckboxProps extends Omit<ComponentProps<"input">, "type"> {
  label: ReactNode;
}

/** Native checkbox with a clickable label. */
export function Checkbox({ label, className, id, ...props }: CheckboxProps) {
  return (
    <label htmlFor={id} className={cn("flex cursor-pointer items-center gap-2.5 text-sm select-none", className)}>
      <input
        id={id}
        type="checkbox"
        className="size-4 cursor-pointer rounded border-input accent-primary"
        {...props}
      />
      <span>{label}</span>
    </label>
  );
}
