
import { Accessor, Component, For } from "solid-js";
import DownloadItem from "./Downloads-Item";
import { Job } from "../../bindings";



const DownloadList: Component<{
    items: Accessor<Job[]>;
    refreshDownloads: () => Promise<void>;
}> = (props) => {
    return (
        <div class="grid grid-cols-1 gap-3">
            <For each={props.items()}>
                {(job) => {
                    const jobAccessor: Accessor<Job> = () => {
                        return props.items().find((j) => j.id === job.id)!;
                    };

                    return (
                        <DownloadItem
                            item={jobAccessor}
                            refreshDownloads={props.refreshDownloads}
                        />
                    );
                }}
            </For>

        </div>
    );
};

export default DownloadList;
