import { ButtonProps } from "../../../types/components/types";

const sizes = {
  sm: "min-h-8 px-3 py-1 text-[13px]",
  md: "min-h-9 px-4 py-1.5 text-sm",
  lg: "min-h-11 px-5 py-2 text-base",
};

export const buttonVariants = {
  quiet: "bg-transparent border-transparent text-text/75 enabled:hover:text-text enabled:hover:bg-text/5",
  solid: "bg-[color-mix(in_srgb,var(--color-accent)_74%,black)] text-white border-black/10 shadow-[inset_0_1px_0_#ffffff1f] enabled:hover:brightness-110",
  glass: "bg-text/5 border-text/10 text-text enabled:hover:bg-text/10 enabled:hover:border-text/20",
  bordered: "bg-transparent border-accent/50 text-text enabled:hover:border-accent enabled:hover:bg-accent/10",
};

const Button = (props: ButtonProps) => (
  <button
    type={props.type ?? "button"}
    title={props.title}
    aria-pressed={props.ariaPressed}
    aria-expanded={props.ariaExpanded}
    id={props.id}
    aria-label={props.ariaLabel}
    onClick={props.onClick}
    onPointerDown={props.onPointerDown}
    onKeyDown={props.onKeyDown}
    disabled={props.disabled}
    class={`group relative inline-flex max-w-full items-center justify-center gap-2 align-middle
      border font-medium leading-5 transition-[background-color,border-color,filter,transform] duration-150
      focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent
      enabled:cursor-pointer motion-safe:enabled:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50
      ${props.notRounded ? "rounded-none" : "rounded-control"}
      ${sizes[props.size ?? "md"]} ${buttonVariants[props.variant ?? "solid"]}
      ${!props.label ? "aspect-square px-0!" : ""} ${props.class ?? ""}`}
  >
    {props.icon && <span class="inline-flex shrink-0">{props.icon}</span>}
    {props.label && <span class="min-w-0 wrap-anywhere">{props.label}</span>}
  </button>
);

export default Button;
