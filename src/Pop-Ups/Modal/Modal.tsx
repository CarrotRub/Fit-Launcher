import { createSignal, Show } from "solid-js";
import { X, AlertCircle, AlertTriangle, CheckCircle2 } from "lucide-solid";
import Button from "../../components/UI/Button/Button";
import { ModalPopupProps } from "../../types/popup";
import { render } from "solid-js/web";


export function Modal<T extends unknown[]>(props: ModalPopupProps<T>) {
    const [isOpen, setIsOpen] = createSignal(true);

    function closePopup(): void;
    function closePopup(...args: T): void;
    function closePopup(...args: T) {
        setIsOpen(false);
        props.onClose?.(...args);
    }

    const handleConfirm = async () => {
        if (props.onConfirm) {
            await props.onConfirm();
        }
        closePopup();
    };

    const getIcon = () => {
        switch (props.variant) {
            case "warning":
                return <AlertTriangle class="size-4 text-yellow-500" />;
            case "error":
                return <AlertCircle class="size-4 text-red-500" />;
            case "success":
                return <CheckCircle2 class="size-4 text-green-500" />;
            default:
                return null;
        }
    };

    const widths = {
        xs: "max-w-xs", md: "max-w-md", lg: "max-w-lg", xl: "max-w-xl",
        "2xl": "max-w-2xl", "3xl": "max-w-3xl", "4xl": "max-w-4xl",
    };

    return (
        <Show when={isOpen()}>
            <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
                <section
                    role="dialog"
                    aria-modal="true"
                    aria-label={props.infoTitle}
                    class={`flex max-h-full min-w-0 w-full flex-col overflow-hidden border border-text/10
                        bg-popup-background text-text shadow-[0_10px_32px_#0004]
                        [--inset:clamp(12px,4vw,16px)] rounded-xl
                        ${widths[props.maxWidth ?? "md"]}`}
                >
                    <header class="flex items-start shrink-0 gap-2.5 px-(--inset) pt-(--inset) pb-3">
                        <div class="mt-2 shrink-0 empty:hidden" aria-hidden="true">{getIcon()}</div>
                        <h3 class="min-w-0 flex-1 py-1 text-lg font-medium leading-6 wrap-anywhere">{props.infoTitle}</h3>
                        <button
                            type="button"
                            aria-label="Close dialog"
                            class="grid size-8 shrink-0 cursor-pointer place-items-center rounded-control text-muted transition-colors hover:bg-text/10 hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
                            onClick={() => closePopup()}
                        >
                            <X size={16} />
                        </button>
                    </header>
                    <div class="min-h-0 grid grid-cols-1 auto-rows-max gap-4 overflow-y-auto thin-scrollbar overscroll-contain px-(--inset) py-1 [overflow-wrap:anywhere]">
                        <Show when={props.infoMessage}>
                            <p innerHTML={props.infoMessage!} class="text-sm leading-6 text-text/80" />
                        </Show>
                        <div class="text-sm leading-6 empty:hidden">{props.children}</div>
                        <Show when={props.infoFooter}>
                            <p class="text-xs leading-5 text-muted wrap-anywhere">{props.infoFooter}</p>
                        </Show>
                    </div>
                    <footer class="flex shrink-0 flex-wrap justify-end gap-2.5 px-(--inset) pb-(--inset) pt-5">
                        <Button
                            id="popup-cancel-button"
                            onClick={() => {
                                props.cancelAction?.();
                                closePopup();
                            }}
                            label={props.cancelLabel || "Cancel"}
                            variant="quiet"
                        />
                        <Button
                            id="popup-confirm-button"
                            onClick={handleConfirm}
                            label={props.confirmLabel || "Confirm"}
                            disabled={props.disabledConfirm?.()}
                        />
                    </footer>
                </section>
            </div>
        </Show>
    );
}

export function createModal(props: Omit<Parameters<typeof Modal>[0], "onClose">) {
    const container = document.createElement("div");
    document.body.appendChild(container);

    const destroy = () => {
        render(() => null, container);
        container.remove();
    };

    render(() => <Modal {...props} onClose={destroy} />, container);
}
