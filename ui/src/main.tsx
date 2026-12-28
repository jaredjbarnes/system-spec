import { createRoot } from "react-dom/client";
import { App } from "./app";
import { HashPlace, ServerSource } from "./browser";
import { MapPresenter } from "./map_presenter";
import "./styles.css";

const presenter = new MapPresenter(new ServerSource(), new HashPlace());
void presenter.load();
createRoot(document.getElementById("root")!).render(<App presenter={presenter} />);
