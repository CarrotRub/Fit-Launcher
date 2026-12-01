import {
    createSignal,
    createEffect,
    Show,
    onCleanup,
    onMount,
    JSX
} from "solid-js";
import { observeVisibility, queueImage } from "../../services/imagesScheduler";

interface LazyImageProps {
    src: string;
    alt?: string;
    class?: string;
    style?: string | JSX.CSSProperties;
    objectFit?: "cover" | "contain" | "fill";
}

export default function LazyImage(props: LazyImageProps) {
    const [nearViewport, setNearViewport] = createSignal(false);
    const [loaded, setLoaded] = createSignal(false);
    const [currentSrc, setCurrentSrc] = createSignal<string>();

    let el!: HTMLDivElement;
    let unobserve: (() => void) | undefined;

    onMount(() => {
        unobserve = observeVisibility(el, (e) => {
            if (e.isIntersecting) {
                setNearViewport(true);
                unobserve?.();
            }
        });
    });

    createEffect(() => {
        if (!nearViewport()) return;
        const src = props.src;
        let cancelled = false;
        onCleanup(() => { cancelled = true; });
        setLoaded(false);
        setCurrentSrc(undefined);
        if (!src) return;
        void queueImage(src).then(result => {
            if (!cancelled) setCurrentSrc(result.status === "ok" ? result.data : src);
        }).catch(() => {
            if (!cancelled) setCurrentSrc(src);
        });
    });

    onCleanup(() => {
        unobserve?.();
    });

    const objectFitClass = () =>
        props.objectFit === "contain"
            ? "object-contain"
            : props.objectFit === "fill"
                ? "object-fill"
                : "object-cover";

    return (
        <div ref={el} class={`relative ${props.class ?? ""}`} style={props.style}>
            <Show when={!loaded()}>
                <div class="absolute inset-0 bg-secondary-20/40" />
            </Show>

            <Show when={currentSrc()} keyed>
                {(src) => (
                    <img
                        src={src}
                        alt={props.alt ?? ""}
                        class={`w-full h-full ${objectFitClass()}`}
                        onLoad={() => setLoaded(true)}
                        onError={() => {
                            if (src !== props.src) setCurrentSrc(props.src);
                            else setLoaded(true);
                        }}
                        decoding="async"
                    />
                )}
            </Show>
        </div>
    );
}
