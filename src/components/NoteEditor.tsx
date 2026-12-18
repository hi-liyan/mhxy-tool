import { useEffect, useRef, type WheelEvent } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { TableKit } from "@tiptap/extension-table";
import Placeholder from "@tiptap/extension-placeholder";

interface NoteEditorProps {
  /** 用于识别切换了哪一篇笔记 */
  noteKey: string;
  /** Markdown 文本 */
  value: string;
  /** 内容变化时回传最新 Markdown */
  onChange: (markdown: string) => void;
}

export function NoteEditor({ noteKey, value, onChange }: NoteEditorProps) {
  const lastEmittedRef = useRef<string>(value);
  const lastKeyRef = useRef<string>(noteKey);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4] },
      }),
      Markdown.configure({
        indentation: { style: "space", size: 2 },
        markedOptions: { gfm: true, breaks: true },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({
        table: { resizable: false },
      }),
      Placeholder.configure({
        placeholder: "输入 # 标题 开始书写…（未写 # 标题时将自动使用内容摘要作为标题）",
      }),
    ],
    content: value,
    contentType: "markdown",
    editorProps: {
      attributes: {
        class: "note-tiptap-doc",
        "data-tauri-drag-region": "false",
      },
    },
    onUpdate: ({ editor: ed }) => {
      const md = ed.getMarkdown();
      lastEmittedRef.current = md;
      onChangeRef.current(md);
    },
  });

  // 切换笔记或外部（如 AI 确认卡片）修改当前笔记时同步内容
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const keyChanged = lastKeyRef.current !== noteKey;
    const externalChanged = value !== lastEmittedRef.current;
    if (keyChanged || externalChanged) {
      lastKeyRef.current = noteKey;
      lastEmittedRef.current = value;
      editor.commands.setContent(value || "", { contentType: "markdown", emitUpdate: false });
    }
  }, [editor, noteKey, value]);

  const activeState = useEditorState({
    editor,
    selector: ({ editor: ed }) => {
      if (!ed) {
        return {
          h1: false,
          h2: false,
          h3: false,
          bold: false,
          italic: false,
          strike: false,
          code: false,
          bulletList: false,
          orderedList: false,
          taskList: false,
          blockquote: false,
          codeBlock: false,
          canUndo: false,
          canRedo: false,
          inTable: false,
        };
      }
      return {
        h1: ed.isActive("heading", { level: 1 }),
        h2: ed.isActive("heading", { level: 2 }),
        h3: ed.isActive("heading", { level: 3 }),
        bold: ed.isActive("bold"),
        italic: ed.isActive("italic"),
        strike: ed.isActive("strike"),
        code: ed.isActive("code"),
        bulletList: ed.isActive("bulletList"),
        orderedList: ed.isActive("orderedList"),
        taskList: ed.isActive("taskList"),
        blockquote: ed.isActive("blockquote"),
        codeBlock: ed.isActive("codeBlock"),
        canUndo: ed.can().undo(),
        canRedo: ed.can().redo(),
        inTable: ed.isActive("table"),
      };
    },
  });

  if (!editor) {
    return <div className="note-editor-loading muted small">编辑器加载中…</div>;
  }

  const run = (fn: () => boolean) => () => {
    fn();
  };

  const handleHorizontalWheel = (e: WheelEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    }
  };

  return (
    <div className="note-tiptap-wrap" data-tauri-drag-region="false">
      <div
        className="note-tiptap-toolbar"
        role="toolbar"
        aria-label="Markdown 格式工具栏"
        onWheel={handleHorizontalWheel}
      >
        <button
          type="button"
          className="note-tb-btn"
          title="撤销 (Ctrl+Z)"
          disabled={!activeState?.canUndo}
          onClick={run(() => editor.chain().focus().undo().run())}
        >
          撤销
        </button>
        <button
          type="button"
          className="note-tb-btn"
          title="重做 (Ctrl+Y)"
          disabled={!activeState?.canRedo}
          onClick={run(() => editor.chain().focus().redo().run())}
        >
          重做
        </button>

        <span className="note-tb-sep" />

        <button
          type="button"
          className={`note-tb-btn${activeState?.h1 ? " active" : ""}`}
          title="一级标题"
          onClick={run(() => editor.chain().focus().toggleHeading({ level: 1 }).run())}
        >
          H1
        </button>
        <button
          type="button"
          className={`note-tb-btn${activeState?.h2 ? " active" : ""}`}
          title="二级标题"
          onClick={run(() => editor.chain().focus().toggleHeading({ level: 2 }).run())}
        >
          H2
        </button>
        <button
          type="button"
          className={`note-tb-btn${activeState?.h3 ? " active" : ""}`}
          title="三级标题"
          onClick={run(() => editor.chain().focus().toggleHeading({ level: 3 }).run())}
        >
          H3
        </button>

        <span className="note-tb-sep" />

        <button
          type="button"
          className={`note-tb-btn${activeState?.bold ? " active" : ""}`}
          title="加粗 (Ctrl+B)"
          onClick={run(() => editor.chain().focus().toggleBold().run())}
        >
          <strong>B</strong>
        </button>
        <button
          type="button"
          className={`note-tb-btn${activeState?.italic ? " active" : ""}`}
          title="斜体 (Ctrl+I)"
          onClick={run(() => editor.chain().focus().toggleItalic().run())}
        >
          <em>I</em>
        </button>
        <button
          type="button"
          className={`note-tb-btn${activeState?.strike ? " active" : ""}`}
          title="删除线"
          onClick={run(() => editor.chain().focus().toggleStrike().run())}
        >
          <s>S</s>
        </button>
        <button
          type="button"
          className={`note-tb-btn${activeState?.code ? " active" : ""}`}
          title="行内代码"
          onClick={run(() => editor.chain().focus().toggleCode().run())}
        >
          {"</>"}
        </button>

        <span className="note-tb-sep" />

        <button
          type="button"
          className={`note-tb-btn${activeState?.bulletList ? " active" : ""}`}
          title="无序列表"
          onClick={run(() => editor.chain().focus().toggleBulletList().run())}
        >
          列表
        </button>
        <button
          type="button"
          className={`note-tb-btn${activeState?.orderedList ? " active" : ""}`}
          title="有序列表"
          onClick={run(() => editor.chain().focus().toggleOrderedList().run())}
        >
          编号
        </button>
        <button
          type="button"
          className={`note-tb-btn${activeState?.taskList ? " active" : ""}`}
          title="待办清单"
          onClick={run(() => editor.chain().focus().toggleTaskList().run())}
        >
          待办
        </button>

        <span className="note-tb-sep" />

        <button
          type="button"
          className={`note-tb-btn${activeState?.blockquote ? " active" : ""}`}
          title="引用"
          onClick={run(() => editor.chain().focus().toggleBlockquote().run())}
        >
          引用
        </button>
        <button
          type="button"
          className={`note-tb-btn${activeState?.codeBlock ? " active" : ""}`}
          title="代码块"
          onClick={run(() => editor.chain().focus().toggleCodeBlock().run())}
        >
          代码块
        </button>
        <button
          type="button"
          className="note-tb-btn"
          title="分割线"
          onClick={run(() => editor.chain().focus().setHorizontalRule().run())}
        >
          —
        </button>
        <button
          type="button"
          className={`note-tb-btn${activeState?.inTable ? " active" : ""}`}
          title="插入表格 (3×3)"
          onClick={run(() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}
        >
          表格
        </button>
      </div>

      {activeState?.inTable && (
        <div
          className="note-tiptap-tablebar"
          role="toolbar"
          aria-label="表格操作"
          onWheel={handleHorizontalWheel}
        >
          <span className="note-tb-label">表格</span>
          <button type="button" className="note-tb-btn" onClick={run(() => editor.chain().focus().addRowBefore().run())}>
            上方插行
          </button>
          <button type="button" className="note-tb-btn" onClick={run(() => editor.chain().focus().addRowAfter().run())}>
            下方插行
          </button>
          <button type="button" className="note-tb-btn" onClick={run(() => editor.chain().focus().deleteRow().run())}>
            删行
          </button>
          <span className="note-tb-sep" />
          <button type="button" className="note-tb-btn" onClick={run(() => editor.chain().focus().addColumnBefore().run())}>
            左侧插列
          </button>
          <button type="button" className="note-tb-btn" onClick={run(() => editor.chain().focus().addColumnAfter().run())}>
            右侧插列
          </button>
          <button type="button" className="note-tb-btn" onClick={run(() => editor.chain().focus().deleteColumn().run())}>
            删列
          </button>
          <span className="note-tb-sep" />
          <button type="button" className="note-tb-btn danger" onClick={run(() => editor.chain().focus().deleteTable().run())}>
            删除表格
          </button>
        </div>
      )}

      <div
        className="note-tiptap-scroll"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            editor.commands.focus("end");
          }
        }}
      >
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
