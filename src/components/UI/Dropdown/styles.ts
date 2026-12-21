import type { ButtonProps } from "../../../types/components/types";
import { buttonVariants } from "../Button/Button";

const panels = {
  bordered: "bg-popup-background! divide-accent/20",
  glass: "backdrop-blur-[16px] divide-text/10",
  quiet: "bg-popup-background! divide-text/5",
  solid: "divide-white/15",
};

const items = {
  bordered: "hover:bg-accent/10! aria-pressed:bg-accent/10 aria-pressed:text-accent!",
  glass: "hover:bg-text/10! aria-pressed:bg-text/10",
  quiet: "hover:bg-text/5! hover:text-text! aria-pressed:bg-text/10",
  solid: "hover:bg-white/10! aria-pressed:bg-white/15",
};

export function dropdownPanel(variant: ButtonProps["variant"] = "bordered") {
  return `rounded-control border shadow-lg ${buttonVariants[variant]} ${panels[variant]}`;
}

export function dropdownItem(variant: ButtonProps["variant"] = "bordered") {
  return `text-inherit! ${items[variant]}`;
}
