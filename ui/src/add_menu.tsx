import { useSignalValue } from "@j13b/react-state";
import { Button, Popover, VStack } from "@j13b/ui";
import { useRef, useState } from "react";
import type { EditorPresenter } from "./editor_presenter";

const LABELS: Record<string, string> = { api: "API", embed: "embedded system" };

/** Adds a tile to the place on the map. The text of the new tile opens in the editor. */
export function AddMenu({ editor }: { editor: EditorPresenter }) {
  const { addable, blockedBy } = useSignalValue(editor.addableBroadcast);
  const [isOpen, setIsOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (addable.length === 0) return null;
  return (
    <>
      <Button
        ref={button}
        size="sm"
        hierarchy="secondary"
        disabled={blockedBy != null}
        title={blockedBy == null ? undefined : `First correct the syntax problem in ${blockedBy}.`}
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
      >
        + Add
      </Button>
      <Popover isOpen={isOpen && blockedBy == null} anchorElement={button} onDismiss={() => setIsOpen(false)}>
        <VStack className="add-menu" width="auto" padding="6px" onKeyDown={(event) => event.key === "Escape" && setIsOpen(false)}>
          {addable.map((kind) => (
            <button
              key={kind}
              type="button"
              className="add-item"
              onClick={() => {
                setIsOpen(false);
                editor.add(kind);
              }}
            >
              <svg width="16" height="16" viewBox="-11 -11 22 22" aria-hidden="true">
                <polygon className={`cell cell-${kind}`} points="10,0 5,8.7 -5,8.7 -10,0 -5,-8.7 5,-8.7" />
              </svg>
              {LABELS[kind] ?? kind}
            </button>
          ))}
        </VStack>
      </Popover>
    </>
  );
}
