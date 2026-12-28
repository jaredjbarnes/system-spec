import { createRoot } from "react-dom/client";
import { App } from "./app";
import { HashPlace, ServerSource } from "./browser";
import { EditorPresenter } from "./editor_presenter";
import { MapPresenter } from "./map_presenter";
import { SpecFiles } from "./spec_files";
import "./styles.css";

const files = new SpecFiles(new ServerSource());
const map = new MapPresenter(files, new HashPlace());
const editor = new EditorPresenter(files, map);
void files.load();

window.addEventListener("beforeunload", (event) => {
  const state = files.stateBroadcast.get();
  if (state.kind === "ready" && [...state.files.values()].some((file) => file.status !== "saved")) event.preventDefault();
});

createRoot(document.getElementById("root")!).render(<App files={files} map={map} editor={editor} />);
