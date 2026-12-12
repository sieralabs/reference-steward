import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-all duration-150 disabled:pointer-events-none disabled:opacity-50 outline-none focus-visible:ring-2 focus-visible:ring-[#007cf7] cursor-pointer [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-[#f0f0f0] text-[#141414] hover:bg-white shadow-[0_1px_0_rgba(255,255,255,0.45)] active:scale-[0.98]",
        secondary:
          "bg-[#242424] text-white border border-white/[0.09] hover:bg-[#2a2a2a] hover:border-white/[0.16]",
        glass:
          "bg-white/[0.07] text-white border border-white/[0.14] backdrop-blur-md hover:bg-white/[0.12]",
        outline:
          "bg-transparent text-[#dcdcdc] border border-white/[0.12] hover:bg-white/[0.06] hover:text-white",
        ghost:
          "bg-transparent text-[#979797] hover:bg-white/[0.06] hover:text-white",
        lavender:
          "bg-[#d6adf2] text-[#141414] hover:bg-[#e1c2f7] font-semibold active:scale-[0.98]",
        destructive:
          "bg-[#fd2f3b]/15 text-[#ff8b92] border border-[#fd2f3b]/30 hover:bg-[#fd2f3b]/25",
      },
      size: {
        default: "h-10 px-5 py-2",
        sm: "h-8 px-3.5 text-xs",
        lg: "h-12 px-6 text-[15px]",
        icon: "h-9 w-9 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { buttonVariants };
