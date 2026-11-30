import * as React from "react";
import { Slot } from "radix-ui";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-[color,background-color,border-color,box-shadow,opacity,transform] duration-[var(--dur-micro)] ease-[var(--ease-out)] active:scale-[var(--press-scale)] active:duration-[var(--dur-instant)] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-[inset_0_1px_0_0_oklch(1_0_0/0.3),0_6px_18px_-10px_var(--glass-shadow-color)] hover:bg-[color-mix(in_oklch,var(--primary)_86%,var(--brand))]",
        brand: "bg-brand text-brand-foreground shadow-[inset_0_1px_0_0_oklch(1_0_0/0.3),0_6px_18px_-10px_var(--glass-shadow-color)] hover:bg-brand/90",
        secondary: "bg-secondary text-secondary-foreground shadow-[inset_0_1px_0_0_var(--glass-highlight)] hover:bg-accent",
        outline: "border border-input bg-[var(--glass-subtle)] shadow-[inset_0_1px_0_0_var(--glass-highlight)] hover:bg-accent",
        ghost: "hover:bg-accent text-foreground",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        link: "text-brand underline-offset-4 hover:underline px-0",
      },
      size: {
        sm: "h-8 px-3.5 text-[13px]",
        default: "h-9 px-4",
        lg: "h-11 px-6 text-[15px]",
        icon: "size-9",
        "icon-sm": "size-8",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return <Comp data-slot="button" className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { Button, buttonVariants };
