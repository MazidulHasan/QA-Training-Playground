import { sql, PostgreSQL } from "@codemirror/lang-sql";
import { EditorState } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

export interface SqlEditorHandle {
  focus: () => void;
  /** Replaces the whole document. */
  setValue: (value: string) => void;
  /** Selects the character at a 1-based position (PostgreSQL error positions are 1-based). */
  selectPosition: (position: number) => void;
}

interface SqlEditorProps {
  value: string;
  onChange: (value: string) => void;
  onRun: () => void;
  /** Table name → column names, for autocompletion. */
  schema?: Record<string, string[]>;
  testId?: string;
}

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "13.5px", backgroundColor: "#0b1220" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.6" },
  ".cm-gutters": { backgroundColor: "#0b1220", borderRight: "1px solid #1e293b" },
  ".cm-content": { paddingBlock: "8px" },
});

/**
 * CodeMirror 6 SQL editor. Ctrl/Cmd+Enter runs the statement.
 *
 * For test automation: the editable element is `[data-testid=sql-editor] .cm-content`,
 * which Playwright's `fill()` supports; the current text is mirrored in `data-value`.
 */
export const SqlEditor = forwardRef<SqlEditorHandle, SqlEditorProps>(function SqlEditor(
  { value, onChange, onRun, schema, testId = "sql-editor" },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  // Callbacks change on every render; the editor reads them through refs.
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);
  onChangeRef.current = onChange;
  onRunRef.current = onRun;

  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          keymap.of([
            { key: "Mod-Enter", preventDefault: true, run: () => (onRunRef.current(), true) },
            { key: "Shift-Enter", preventDefault: true, run: () => (onRunRef.current(), true) },
          ]),
          basicSetup,
          sql({ dialect: PostgreSQL, schema, upperCaseKeywords: true }),
          oneDark,
          theme,
          placeholder("-- Write one SQL statement, then press Ctrl+Enter"),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "SQL editor", "data-testid": `${testId}-input` }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
    // Recreated only when the schema (autocompletion) changes; text changes go through setValue.
  }, [schema]);

  useImperativeHandle(ref, () => ({
    focus: () => view.current?.focus(),
    setValue: (next: string) => {
      const editor = view.current;
      if (!editor) return;
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: next },
        selection: { anchor: next.length },
      });
      editor.focus();
    },
    selectPosition: (position: number) => {
      const editor = view.current;
      if (!editor) return;
      const from = Math.min(Math.max(position - 1, 0), editor.state.doc.length);
      const to = Math.min(from + 1, editor.state.doc.length);
      editor.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
      editor.focus();
    },
  }));

  return <div ref={host} className="h-full min-h-0 overflow-hidden" data-testid={testId} data-value={value} />;
});
