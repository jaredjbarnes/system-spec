import { useSignalValue } from "@j13b/react-state";
import { BodyText, Button, ButtonGroup, Caption, HStack, SidebarEnd, Spacer, Toggle, VBody, VStack } from "@j13b/ui";
import { type PointerEvent, type ReactNode, useState } from "react";
import type { Problem } from "../../src/check";
import type { NameTable } from "../../src/name_table";
import { EditorPanel } from "./editor_panel";
import type { EditorPresenter } from "./editor_presenter";
import type { SpecFiles } from "./spec_files";

const START_WIDTH = 440;
const MIN_WIDTH = 320;
/** The map keeps at least this width. */
const MIN_MAP_WIDTH = 320;

interface SidePanelProps {
  files: SpecFiles;
  editor: EditorPresenter;
  names: NameTable;
  problems: Problem[];
  /** The details of the item on the map, or null. */
  children: ReactNode;
}

/** The details or the text of the item on the map. When there is nothing to show, the map gets the space. */
export function SidePanel({ files, editor, names, problems, children }: SidePanelProps) {
  const { panel } = useSignalValue(editor.stateBroadcast);
  const [width, setWidth] = useState(START_WIDTH);
  const isEmpty = panel === "view" && children == null && problems.length === 0;
  const isOpen = panel !== "hidden" && !isEmpty;
  const list = <Problems problems={problems} files={files} editor={editor} />;
  return (
    <>
      <HStack className={`panel-bar${isOpen ? "" : " is-floating"}`} width={isOpen ? `${width}px` : "auto"} gap="8px" vAlign="center">
        <ButtonGroup size="sm" aria-label="What to show beside the map">
          <Toggle selected={panel === "view"} onSelectedChange={() => editor.show("view")}>
            View
          </Toggle>
          <Toggle selected={panel === "edit"} onSelectedChange={() => editor.show("edit")}>
            Edit
          </Toggle>
        </ButtonGroup>
        {!isOpen && problems.length > 0 && <Caption>{problems.length === 1 ? "1 problem" : `${problems.length} problems`}</Caption>}
        <Spacer fillSpaceWeight={1} />
        {isOpen && (
          <Button size="sm" hierarchy="tertiary" onClick={() => editor.show("hidden")}>
            Hide
          </Button>
        )}
      </HStack>
      {/* The editor stays in the page while it is not visible, so it keeps its undo history. */}
      <SidebarEnd className={`side-panel${isOpen ? "" : " is-closed"}`} width={isOpen ? `${width}px` : "0px"}>
        {isOpen && <ResizeHandle width={width} onResize={setWidth} />}
        <VStack height="fill" width={`${width}px`} className={`panel-layer${panel === "edit" ? "" : " is-behind"}`}>
          <EditorPanel files={files} editor={editor} names={names} problems={problems} />
          {list}
        </VStack>
        {isOpen && panel === "view" && (
          <VBody height="fill" width={`${width}px`} className="panel-layer" overflowY="auto" padding="16px" gap="16px">
            {list}
            {children}
          </VBody>
        )}
      </SidebarEnd>
    </>
  );
}

function ResizeHandle({ width, onResize }: { width: number; onResize(width: number): void }) {
  const resize = (next: number) => onResize(Math.max(MIN_WIDTH, Math.min(next, window.innerWidth - MIN_MAP_WIDTH)));
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(window.innerWidth - event.clientX);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: an `hr` cannot be a control.
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Width of the panel"
      aria-valuenow={width}
      className="resize-handle"
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={onPointerMove}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") resize(width + 20);
        if (event.key === "ArrowRight") resize(width - 20);
      }}
    />
  );
}

function Problems({ problems, files, editor }: { problems: Problem[]; files: SpecFiles; editor: EditorPresenter }) {
  if (problems.length === 0) return null;
  const goTo = ({ file, line, column }: Problem) => {
    const state = files.stateBroadcast.get();
    const text = state.kind === "ready" ? (state.files.get(file)?.text ?? "") : "";
    const lineStart = text.split("\n").slice(0, line - 1).reduce((sum, item) => sum + item.length + 1, 0);
    editor.goTo({ file, index: lineStart + column - 1 });
  };
  return (
    <VStack className="problems" gap="8px">
      {problems.map((problem) => (
        <button
          key={`${problem.file}:${problem.line}:${problem.column}:${problem.message}`}
          type="button"
          className={`problem is-${problem.severity}`}
          onClick={() => goTo(problem)}
        >
          <Caption>{`${problem.file}:${problem.line}:${problem.column}`}</Caption>
          <BodyText>{problem.message}</BodyText>
        </button>
      ))}
    </VStack>
  );
}
