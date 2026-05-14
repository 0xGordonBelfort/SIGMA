import * as React from "react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "h-11 w-full rounded-xl bg-ink-800 border border-ink-600 px-4 text-white placeholder:text-ink-400",
      "focus:outline-none focus:border-white transition",
      className
    )}
    {...props}
  />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      "w-full rounded-xl bg-ink-800 border border-ink-600 px-4 py-3 text-white placeholder:text-ink-400",
      "focus:outline-none focus:border-white transition resize-none",
      className
    )}
    {...props}
  />
));
Textarea.displayName = "Textarea";
