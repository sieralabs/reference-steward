import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium tracking-tight transition-colors",
  {
    variants: {
      variant: {
        default: "bg-[#2a2a2a] text-[#dcdcdc] border border-white/[0.08]",
        live: "bg-[#31cf76]/14 text-[#5ee89b] border border-[#31cf76]/25",
        unavailable:
          "bg-[#ff9412]/14 text-[#ffb457] border border-[#ff9412]/25",
        error: "bg-[#fd2f3b]/15 text-[#ff7b82] border border-[#fd2f3b]/30",
        loading: "bg-[#42a0ff]/14 text-[#74b9ff] border border-[#42a0ff]/25",
        lavender: "bg-[#d6adf2]/15 text-[#e4c6f8] border border-[#d6adf2]/30",
        mint: "bg-[#61c985]/15 text-[#85df9f] border border-[#61c985]/30",
        glass: "bg-white/[0.07] text-[#dcdcdc] border border-white/[0.12]",
        light: "bg-[#f0f0f0] text-[#141414] font-semibold",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends
    React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
