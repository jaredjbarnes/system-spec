import { useSignalValue } from "@j13b/react-state";
import { BodyText, Button, Caption, HBody, Header, HStack, Page, SidebarEnd, Theme, Title, VBody, VStack } from "@j13b/ui";
import { midnightStyleSheet } from "@j13b/ui/themes/midnight";
import type { Problem } from "../../src/check";
import type { Details } from "../../src/details";
import type { Address } from "../../src/map";
import type { MapPresenter } from "./map_presenter";
import { FullMapView, SystemView } from "./map_view";

export function App({ presenter }: { presenter: MapPresenter }) {
  const screen = useSignalValue(presenter.screenBroadcast);
  return (
    <Theme styleSheets={[midnightStyleSheet]} className="app">
      <Page>
        <Header>
          <HStack gap="4px" vAlign="center">
            <Breadcrumb address={screen.kind === "ready" ? screen.address : []} presenter={presenter} />
          </HStack>
        </Header>
        <HBody height="fill">
          <VBody height="fill" className="map-area">
            {screen.kind === "loading" && <BodyText>The files load.</BodyText>}
            {screen.kind === "failed" && <BodyText>The files did not load. {screen.message}</BodyText>}
            {screen.kind === "ready" &&
              (screen.address.length === 0 ? (
                <FullMapView names={screen.workspace.names} presenter={presenter} />
              ) : (
                <SystemView names={screen.workspace.names} presenter={presenter} address={screen.address} selected={screen.selected} />
              ))}
            <Legend />
          </VBody>
          {screen.kind === "ready" && (screen.details != null || screen.workspace.problems.length > 0) && (
            <SidebarEnd width="380px">
              <VBody height="fill" overflowY="auto" padding="16px" gap="16px">
                <Problems problems={screen.workspace.problems} />
                {screen.details && <DetailsView details={screen.details} />}
              </VBody>
            </SidebarEnd>
          )}
        </HBody>
      </Page>
    </Theme>
  );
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

function Problems({ problems }: { problems: Problem[] }) {
  return problems.map((problem) => (
    <VStack key={`${problem.file}:${problem.line}:${problem.column}:${problem.message}`} className="problem" gap="2px">
      <Caption>{`${problem.file}:${problem.line}:${problem.column}`}</Caption>
      <BodyText>{problem.message}</BodyText>
    </VStack>
  ));
}

function DetailsView({ details }: { details: Details }) {
  return (
    <VStack gap="12px">
      <VStack gap="2px">
        <Caption>{details.kind}</Caption>
        <Title size="sm">{details.name}</Title>
      </VStack>
      {details.doc !== "" && <BodyText>{details.doc}</BodyText>}
      {details.adapters.map((adapter) => (
        <VStack key={adapter.name} className="adapter" gap="2px">
          <BodyText>{adapter.name}</BodyText>
          {adapter.uses.length > 0 && <Caption>uses {adapter.uses.join(", ")}</Caption>}
          {adapter.assemblies.length > 0 && <Caption>in {adapter.assemblies.join(", ")}</Caption>}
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
    </HStack>
  );
}
