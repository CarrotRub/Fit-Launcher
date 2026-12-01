import { For } from "solid-js";
import { InfoContainer } from "../components/InfoContainer";

const Block = (props: { class: string }) => (
    <div class={`bg-text/12 ${props.class}`} />
);

export function GameDetailsSkeleton() {
    return (
        <div class="flex-1 overflow-y-auto custom-scrollbar bg-popup-background">
            <p class="sr-only" role="status">Loading game details</p>
            <div class="max-w-300 md:max-w-full md:px-24 mx-auto p-4 md:p-6" aria-hidden="true">
                <div class="h-4" />
                <div class="grid grid-cols-1 lg:grid-cols-[minmax(0,1.5fr)_minmax(330px,1fr)] gap-6 lg:gap-8 motion-safe:animate-pulse">
                    <div class="flex flex-col gap-6">
                        <InfoContainer>
                            <Block class="aspect-video rounded-xl" />
                            <div class="mt-3 grid grid-cols-5 gap-2">
                                <For each={[1, 2, 3, 4, 5]}>
                                    {() => <Block class="aspect-video rounded-lg" />}
                                </For>
                            </div>
                        </InfoContainer>
                        <InfoContainer>
                            <Block class="mb-6 h-6 w-40 rounded-md" />
                            <div class="space-y-3">
                                <Block class="h-3 w-full rounded" />
                                <Block class="h-3 w-11/12 rounded" />
                                <Block class="h-3 w-2/3 rounded" />
                            </div>
                        </InfoContainer>
                    </div>
                    <div>
                        <InfoContainer class="flex flex-col gap-6">
                            <div class="space-y-3">
                                <Block class="h-8 w-3/4 rounded-md" />
                                <Block class="h-3 w-full rounded" />
                                <Block class="h-3 w-2/3 rounded" />
                            </div>
                            <div class="flex gap-1.5">
                                <Block class="h-7 w-16 rounded-lg" />
                                <Block class="h-7 w-20 rounded-lg" />
                                <Block class="h-7 w-12 rounded-lg" />
                            </div>
                            <div class="space-y-3 rounded-lg border border-secondary-20/50 p-4 lg:mt-6">
                                <For each={["w-16", "w-20", "w-24", "w-28"]}>
                                    {width => <div class="flex justify-between gap-4">
                                        <Block class="h-3 w-20 rounded" />
                                        <Block class={`h-3 ${width} rounded`} />
                                    </div>}
                                </For>
                            </div>
                            <div class="flex flex-col gap-3">
                                <Block class="h-11 w-full rounded-xl" />
                                <Block class="h-11 w-full rounded-xl" />
                            </div>
                        </InfoContainer>
                    </div>
                </div>
            </div>
        </div>
    );
}
