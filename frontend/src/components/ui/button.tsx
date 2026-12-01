import { cn } from "@/lib/utils";
import { type ButtonHTMLAttributes, forwardRef } from "react";

// shadcn/ui-style button (hand-rolled so no generator step is required).
export type ButtonVariant = "primary" | "outline" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const variants: Record<ButtonVariant, string> = {
  primary:
    "bg-gradient-to-r from-sky-400 via-indigo-400 to-fuchsia-500 font-medium text-white shadow-[0_8px_24px_-10px_rgba(129,140,248,0.9)] hover:brightness-110 active:scale-[0.98]",
  outline: "border border-line bg-surface text-ink hover:border-accent-cyan/50 hover:text-accent-cyan",
  ghost: "text-ink-muted hover:bg-white/5 hover:text-ink",
  danger: "border border-red-500/30 bg-red-500/10 text-red-300 hover:bg-red-500/20",
};

const sizes: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs gap-1.5",
  md: "h-9 px-4 text-sm gap-2",
  lg: "h-11 px-5 text-sm gap-2",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "outline", size = "md", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      className={cn(
        "inline-flex items-center justify-center rounded-lg transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-cyan/60 disabled:pointer-events-none disabled:opacity-40",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
});
