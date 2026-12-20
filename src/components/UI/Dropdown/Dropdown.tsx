import { ChevronDown, X } from "lucide-solid";
import { createSignal, For, Show } from "solid-js";
import { DropdownProps } from "../../../types/components/types";
import Button from "../Button/Button";

export default function Dropdown<T,>(props: DropdownProps<T>) {
  const [isOpen, setIsOpen] = createSignal(false);
  const [selecting, setSelecting] = createSignal(false);
  const label = (item: T) => props.itemLabel?.(item) ?? String(item);

  async function select(item: T) {
    setSelecting(true);
    try {
      await props.onListChange(item);
      setIsOpen(false);
    } finally {
      setSelecting(false);
    }
  }

  return (
    <div class={props.inline ? "relative w-full" : "relative w-full max-w-xs"}>
      <Show when={!props.inline}>
        <Button
          variant="bordered"
          class={`flex-row-reverse ${props.buttonClass ?? ""}`}
          disabled={props.disabled}
          ariaExpanded={isOpen()}
          onClick={() => setIsOpen(!isOpen())}
          label={<span class="block truncate">{props.activeItem != null ? label(props.activeItem) : props.placeholder ?? "Select an option"}</span>}
          icon={<ChevronDown size={16} class="transition-transform" classList={{ "rotate-180": isOpen() }} />}
        />
      </Show>
      <Show when={props.inline || isOpen()}>
        <ul class={`thin-scrollbar w-full divide-y divide-secondary-20 overflow-y-auto rounded-lg border border-secondary-30 bg-popup-background shadow-lg
          ${props.inline ? "max-h-44" : "absolute z-50 mt-1.5 max-h-64"}`}>
          <For each={props.list}>{item =>
            <li class="flex items-center">
              <Button
                variant="quiet"
                notRounded
                class="min-w-0 flex-1 justify-start! text-left aria-pressed:bg-accent/10 aria-pressed:text-accent"
                disabled={props.disabled || selecting()}
                title={label(item)}
                ariaPressed={item === props.activeItem}
                label={<span class="block truncate">{label(item)}</span>}
                onClick={() => select(item)}
              />
              <Show when={props.removableList?.includes(item)}>
                <Button
                  variant="quiet"
                  disabled={props.disabled || selecting()}
                  title="Remove"
                  ariaLabel={`Remove ${label(item)}`}
                  icon={<X size={14} />}
                  onClick={() => props.onRemove?.(item)}
                />
              </Show>
            </li>
          }</For>
        </ul>
      </Show>
    </div>
  );
}
