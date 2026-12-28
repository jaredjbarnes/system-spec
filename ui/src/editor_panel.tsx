import { useSignalValue } from "@j13b/react-state";
import { BodyText, Button, Caption, HStack, Input, Option, Select, VStack } from "@j13b/ui";
import { useState } from "react";
import type { Problem } from "../../src/check";
import { isBorrowed } from "../../src/link";
import type { NameTable } from "../../src/name_table";
import type { EditorPresenter } from "./editor_presenter";
import type { SpecFile, SpecFiles } from "./spec_files";
import { TextEditor } from "./text_editor";

interface EditorPanelProps {
  files: SpecFiles;
  editor: EditorPresenter;
  names: NameTable;
  problems: Problem[];
}

export function EditorPanel({ files, editor, names, problems }: EditorPanelProps) {
  const state = useSignalValue(files.stateBroadcast);
  const { file, target } = useSignalValue(editor.stateBroadcast);
  if (state.kind !== "ready") return null;
  const current = file == null ? undefined : state.files.get(file);
  const isNew = current != null && current.saved == null;
  return (
    <VStack height="fill" className="editor-panel">
      <HStack padding="8px 12px" gap="8px" vAlign="center">
        {file != null && (
          <Select size="sm" width="fill" value={file} onChange={(value) => editor.openFile(value)} aria-label="File">
            {[...state.files].map(([name, item]) => (
              <Option key={name} value={name} label={item.status === "saved" ? name : `${name} •`} />
            ))}
          </Select>
        )}
        {file != null && current?.status === "changed" && (
          <Button size="sm" hierarchy="tertiary" onClick={() => files.discard(file)}>
            {isNew ? "Remove" : "Undo all"}
          </Button>
        )}
        {file != null && isBorrowed(file) && <Caption>Read only</Caption>}
        {file != null && !isBorrowed(file) && current?.status !== "conflict" && (
          <Button size="sm" hierarchy="primary" disabled={current?.status === "saved"} onClick={() => void files.save(file)}>
            {current?.status === "saved" ? "Saved" : "Save"}
          </Button>
        )}
      </HStack>
      <NewFile editor={editor} />
      {state.message != null && <BodyText className="notice">{state.message}</BodyText>}
      {file != null && current != null && <Conflict file={file} current={current} files={files} />}
      {file != null && current != null ? (
        <TextEditor
          file={file}
          text={current.text}
          target={target}
          problems={problems}
          names={names}
          onEdit={(name, text) => files.edit(name, text)}
          onSave={(name) => void files.save(name)}
        />
      ) : (
        <VStack padding="16px">
          <BodyText>There are no files. Write a name to make the first one.</BodyText>
        </VStack>
      )}
    </VStack>
  );
}

function Conflict({ file, current, files }: { file: string; current: SpecFile; files: SpecFiles }) {
  if (current.status !== "conflict") return null;
  return (
    <VStack className="notice" gap="8px">
      <BodyText>This file changed in the folder while you changed it here.</BodyText>
      <HStack gap="8px">
        <Button size="sm" hierarchy="secondary" onClick={() => files.discard(file)}>
          Use the text in the folder
        </Button>
        <Button size="sm" hierarchy="secondary" onClick={() => files.keep(file)}>
          Keep my text
        </Button>
      </HStack>
    </VStack>
  );
}

function NewFile({ editor }: { editor: EditorPresenter }) {
  const [name, setName] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        editor.createFile(name);
        setName("");
      }}
    >
      <HStack padding="0 12px 8px" gap="8px" vAlign="center">
        <Input size="sm" width="300px" placeholder="New file, for example: payments" aria-label="Name of the new file" value={name} onChange={(event) => setName(event.target.value)} />
        <Button size="sm" hierarchy="secondary" type="submit" disabled={name.trim() === ""}>
          Add
        </Button>
      </HStack>
    </form>
  );
}
