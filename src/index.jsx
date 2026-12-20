/* @refresh reload */
import { render } from "solid-js/web";
import "./styles.css";
import { invoke } from "@tauri-apps/api/core";
import App from "./App";
import { DM } from "./api/manager/api";

let savedTheme = localStorage.getItem("theme") || "blue-cyan";

// Apply the saved theme to the document element
document.documentElement.setAttribute("data-theme", savedTheme);

void DM.setup().catch(console.error);
const offline = await invoke("started_offline").catch(() => !navigator.onLine);

render(() => <App offline={offline} />, document.getElementById("root"));