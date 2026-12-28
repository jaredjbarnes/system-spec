import { useSignalValue } from "@j13b/react-state";
import { BodyText, Button, Caption, HStack, SidebarEnd, VBody, VStack } from "@j13b/ui";
import { type PointerEvent, type ReactNode, useState } from "react";
import type { Problem } from "../../src/check";
import type { NameTable } from "../../src/name_table";
import { EditorPanel } from "./editor_panel";
import type { EditorPresenter } from "./editor_presenter";
import { type SpecFiles, unsavedFiles } from "./spec_files";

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
  const { isOpen: isEditing } = useSignalValue(editor.stateBroadcast);
  const [width, setWidth] = useState(START_WIDTH);
  const isOpen = isEditing || children != null || problems.length > 0;
  const list = <Problems problems={problems} files={files} editor={editor} />;
  return (
    <>
      <HStack className="panel-bar" width="auto" gap="8px" vAlign="center">
        {!isEditing && <Unsaved files={files} editor={editor} />}
        <Button size="sm" hierarchy="secondary" onClick={() => (isEditing ? editor.close() : editor.open())}>
          {isEditing ? "Close" : "Edit"}
        </Button>
      </HStack>
      {/* The editor stays in the page while it is not visible, so it keeps its undo history. */}
      <SidebarEnd className={`side-panel${isOpen ? "" : " is-closed"}`} width={isOpen ? `${width}px` : "0px"}>
        {isOpen && <ResizeHandle width={width} onResize={setWidth} />}
        <VStack height="fill" width={`${width}px`} className={`panel-layer${isEditing ? "" : " is-behind"}`}>
          <EditorPanel files={files} editor={editor} names={names} problems={problems} />
          {list}
        </VStack>
        {isOpen && !isEditing && (
          <VBody height="fill" width={`${width}px`} className="panel-layer" overflowY="auto" padding="16px" gap="16px">
            {list}
            {children}
          </VBody>
        )}
      </SidebarEnd>
    </>
  );
}

/** The editor shows its own changes. When it is closed, this shows that they are still here. */
function Unsaved({ files, editor }: { files: SpecFiles; editor: EditorPresenter }) {
  const unsaved = unsavedFiles(useSignalValue(files.stateBroadcast));
  if (unsaved.length === 0) return null;
  return (
    <>
      <Caption className="unsaved" title={unsaved.join("\n")}>
        {unsaved.length === 1 ? "1 file is not saved" : `${unsaved.length} files are not saved`}
      </Caption>
      <Button size="sm" hierarchy="primary" onClick={() => void editor.saveAll()}>
        {unsaved.length === 1 ? "Save" : "Save all"}
      </Button>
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
