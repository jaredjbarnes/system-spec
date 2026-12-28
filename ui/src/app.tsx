import { useSignalValue } from "@j13b/react-state";
import { BodyText, Button, Caption, HBody, HStack, Page, Theme, Title, VBody, VStack } from "@j13b/ui";
import { midnightStyleSheet } from "@j13b/ui/themes/midnight";
import type { Details } from "../../src/details";
import { type Address, type HiveLink, isData, symbolAt } from "../../src/map";
import type { NameTable } from "../../src/name_table";
import { AddMenu } from "./add_menu";
import type { ExtraArrow } from "./arrows";
import { DataView } from "./data_view";
import type { EditorPresenter } from "./editor_presenter";
import type { MapPresenter } from "./map_presenter";
import { FullMapView, SystemView } from "./map_view";
import { SidePanel } from "./side_panel";
import type { SpecFiles } from "./spec_files";

export interface AppProps {
  files: SpecFiles;
  map: MapPresenter;
  editor: EditorPresenter;
}

export function App({ files, map, editor }: AppProps) {
  const screen = useSignalValue(map.screenBroadcast);
  const isReady = screen.kind === "ready";
  return (
    <Theme styleSheets={[midnightStyleSheet]} className="app">
      <Page>
        <HBody height="fill">
          <VBody height="fill" className="map-area">
            {screen.kind === "loading" && <BodyText className="map-message">The files load.</BodyText>}
            {screen.kind === "failed" && <BodyText className="map-message">The files did not load. {screen.message}</BodyText>}
            {isReady && screen.names.files().length === 0 && (
              <BodyText className="map-message">This folder has no .system files. Select Add to make the first one.</BodyText>
            )}
            {isReady && <Place key={screen.address.join("/")} names={screen.names} presenter={map} address={screen.address} selected={screen.selected} links={screen.arrows.links} />}
            <HStack className="breadcrumb" width="auto" gap="4px" vAlign="center">
              <Breadcrumb address={isReady ? screen.address : []} presenter={map} />
              <AddMenu editor={editor} />
              {isReady &&
                screen.arrows.extras.map(({ kind, isShown }) => (
                  <Button key={kind} size="sm" hierarchy="secondary" title={ARROWS[kind].meaning} aria-pressed={isShown} onClick={() => map.toggleArrows(kind)}>
                    <ArrowSample kind={kind} />
                    {`${isShown ? "Hide" : "Show"} ${ARROWS[kind].name}`}
                  </Button>
                ))}
            </HStack>
            <Legend />
          </VBody>
          {isReady && (
            <SidePanel files={files} editor={editor} names={screen.names} problems={screen.problems}>
              {screen.details && <DetailsView details={screen.details} canOpen={screen.canOpen} />}
            </SidePanel>
          )}
        </HBody>
      </Page>
    </Theme>
  );
}

/** The drawing of one place: the full map, a system, or data. */
function Place(props: { names: NameTable; presenter: MapPresenter; address: Address; selected: string | null; links: HiveLink[] }) {
  const symbol = symbolAt(props.names, props.address);
  if (symbol == null) return <FullMapView {...props} />;
  if (isData(symbol)) return <DataView {...props} data={symbol} />;
  return <SystemView {...props} />;
}

function Breadcrumb({ address, presenter }: { address: Address; presenter: MapPresenter }) {
  const names = ["All systems", ...address.map((item) => item.slice(item.indexOf(":") + 1))];
  return names.map((name, i) => (
    <HStack key={address.slice(0, i).join("/")} width="auto" vAlign="center" gap="4px">
      {i > 0 && <Caption>›</Caption>}
      <Button hierarchy="tertiary" onClick={() => presenter.open(address.slice(0, i))}>
        {name}
      </Button>
    </HStack>
  ));
}

function DetailsView({ details, canOpen }: { details: Details; canOpen: boolean }) {
  return (
    <VStack gap="12px">
      <VStack gap="2px">
        <Caption>{details.kind}</Caption>
        <Title size="sm">{details.name}</Title>
        {canOpen && <Caption>Click the tile again to open it.</Caption>}
      </VStack>
      {details.doc !== "" && <BodyText>{details.doc}</BodyText>}
      {details.exits.length > 0 && <Caption>This call can fail</Caption>}
      {details.exits.map(({ failure, when }) => (
        <VStack key={failure} className={`exit${when.length === 0 ? " is-outside" : ""}`} gap="2px">
          <BodyText>{failure}</BodyText>
          {when.length === 0 && <Caption>The caller cannot predict this.</Caption>}
          {when.map((condition) => (
            <Caption key={condition}>when {condition}</Caption>
          ))}
        </VStack>
      ))}
      {details.fillers.length > 0 && <Caption>Filled by</Caption>}
      {details.fillers.map((filler) => (
        <VStack key={filler.name} className="adapter" gap="2px">
          <BodyText>{filler.name}</BodyText>
          {filler.uses.length > 0 && <Caption>uses {filler.uses.join(", ")}</Caption>}
          {filler.assemblies.length > 0 && <Caption>in {filler.assemblies.join(", ")}</Caption>}
        </VStack>
      ))}
      <pre className="source">{details.text}</pre>
    </VStack>
  );
}

const LEGEND = [
  ["embed", "embedded system"],
  ["action", "action"],
  ["port", "port, tool, endpoint"],
  ["event", "event"],
  ["signal", "signal"],
  ["data", "data"],
  ["function", "function, lambda"],
] as const;

const ARROWS: Record<ExtraArrow, { name: string; meaning: string }> = {
  use: { name: "calls", meaning: "From an action to the things that it uses" },
  wire: { name: "wiring", meaning: "From an embedded system to the things that fill its ports" },
};

function ArrowSample({ kind }: { kind: HiveLink["kind"] }) {
  return (
    <svg className="arrow-sample" width="22" height="10" viewBox="0 0 22 10" aria-hidden="true">
      <path className={`line line-${kind}`} d="M1,5 L15,5" />
      <g className={`arrow-${kind}`}>
        <path d="M14,1 L22,5 L14,9 z" />
      </g>
    </svg>
  );
}

function Legend() {
  return (
    <HStack className="legend" width="auto" gap="14px">
      {LEGEND.map(([kind, label]) => (
        <HStack key={kind} width="auto" gap="6px" vAlign="center">
          <svg width="14" height="14" viewBox="-10 -10 20 20" aria-hidden="true">
            <polygon className={`cell cell-${kind}`} points="10,0 5,8.7 -5,8.7 -10,0 -5,-8.7 5,-8.7" />
          </svg>
          <Caption>{label}</Caption>
        </HStack>
      ))}
      <HStack width="auto" gap="6px" vAlign="center">
        <ArrowSample kind="reaction" />
        <Caption>event starts an action</Caption>
      </HStack>
    </HStack>
  );
}
