import { around } from "monkey-around";
import { MarkdownView, Notice, Platform, Plugin, TAbstractFile, WorkspaceLeaf, setIcon, setTooltip } from "obsidian";

// Obsidian internals used here (checked against Obsidian 1.15): a Markdown view has two
// sub-views in `modes`, switches between them with `setMode`, and every switch, whether
// from the header button, the toggle command, a double-tap in reading view or opening a
// link, goes through `setState({ mode })` and then `setMode`.
interface SubView {
  type: string;
}
interface ModalView extends MarkdownView {
  modes: Record<"source" | "preview", SubView>;
  modeButtonEl?: HTMLElement;
  setMode(mode: SubView): Promise<boolean>;
}

/** A note created this recently opens in editing view, so making a note is never blocked. */
const NEW_NOTE_MS = 10_000;

export default class ReadingLock extends Plugin {
  /** Off for this device until restart, after the "turn off" command. */
  private enabled = true;
  /** The one note unlocked for editing, in the tab it was unlocked in. */
  private unlocked: { leaf: WorkspaceLeaf; path: string } | null = null;
  /** Notes created on this device since start, with the time. */
  private created = new Map<string, number>();
  /** Views inside a `setState` that already decided they may edit. */
  private passing = new WeakSet<MarkdownView>();
  private buttons = new WeakMap<MarkdownView, HTMLElement>();

  onload() {
    // On a computer the plugin does nothing: notes open the way Obsidian's settings say.
    if (!Platform.isMobile) return;

    this.patchViews();
    this.addCommands();

    // A tap on a checkbox or a property in reading view also edits the note.
    for (const type of ["click", "mousedown"] as const) {
      this.registerDomEvent(document, type, (evt) => this.blockEditingTap(evt), { capture: true });
    }
    this.registerDomEvent(document, "focusin", (evt) => this.blockEditingFocus(evt), { capture: true });

    this.app.workspace.onLayoutReady(() => {
      // Vault "create" events fire for every file during start-up; count only later ones.
      this.registerEvent(
        this.app.vault.on("create", (f) => {
          this.created.set(f.path, Date.now());
        }),
      );
      this.registerEvent(this.app.vault.on("rename", (f, old) => this.onRename(f, old)));
      this.registerEvent(this.app.workspace.on("file-open", () => this.enforce()));
      this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.enforce()));
      this.registerEvent(this.app.workspace.on("layout-change", () => this.enforce()));
      this.enforce();
    });
  }

  onunload() {
    for (const view of this.markdownViews()) {
      this.buttons.get(view)?.remove();
      view.modeButtonEl?.removeClass("reading-lock-hidden");
    }
  }

  /**
   * The open Markdown views that are loaded. After a restart, a background tab holds a
   * placeholder that is not a MarkdownView until the tab is first shown. It needs no
   * handling here: loading it calls the patched `setState`, which locks the note.
   */
  private markdownViews(): ModalView[] {
    return this.app.workspace
      .getLeavesOfType("markdown")
      .map((leaf) => leaf.view)
      .filter((view): view is ModalView => view instanceof MarkdownView);
  }

  /** Whether the note at `path`, shown in `leaf`, may be in editing view. */
  private mayEdit(leaf: WorkspaceLeaf, path: string | undefined): boolean {
    if (!this.enabled) return true;
    if (this.unlocked && this.unlocked.leaf === leaf && this.unlocked.path === path) return true;
    const t = path === undefined ? undefined : this.created.get(path);
    return t !== undefined && Date.now() - t < NEW_NOTE_MS;
  }

  private patchViews() {
    const plugin = this;
    this.register(
      around(MarkdownView.prototype as ModalView, {
        // setState knows which note is about to be shown; setMode, called inside it, still
        // sees the previous one. So the decision is made here when possible.
        setState(next) {
          return async function (this: ModalView, state: any, result: any) {
            let editingNew = false;
            if (state?.mode === "source") {
              const path = typeof state.file === "string" ? state.file : this.file?.path;
              if (plugin.mayEdit(this.leaf, path)) {
                plugin.passing.add(this);
                editingNew = path !== undefined && plugin.created.has(path);
              } else {
                state = { ...state, mode: "preview" };
              }
            }
            try {
              return await next.call(this, state, result);
            } finally {
              plugin.passing.delete(this);
              // A new note stays editable while it is open, even after it is renamed.
              if (editingNew && this.file && this.getMode() === "source") plugin.unlock(this.leaf, this.file.path);
              plugin.refresh(this);
            }
          };
        },
        setMode(next) {
          return async function (this: ModalView, mode: SubView) {
            if (mode?.type === "source" && !plugin.passing.has(this) && !plugin.mayEdit(this.leaf, this.file?.path)) {
              mode = this.modes.preview;
            }
            const changed = await next.call(this, mode);
            plugin.refresh(this);
            return changed;
          };
        },
      }),
    );
  }

  private addCommands() {
    this.addCommand({
      id: "toggle-note",
      name: "Unlock or lock this note for editing",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view) return false;
        if (!checking) void this.toggleNote(view as ModalView);
        return true;
      },
    });
    this.addCommand({
      id: "toggle-device",
      name: "Turn off or on for this device (until restart)",
      callback: () => {
        this.enabled = !this.enabled;
        this.unlocked = null;
        new Notice(this.enabled ? "Reading lock is on" : "Reading lock is off until Obsidian restarts");
        this.enforce();
      },
    });
  }

  private unlock(leaf: WorkspaceLeaf, path: string) {
    this.unlocked = { leaf, path };
  }

  /** The header button: unlock the note and start editing, or lock it again. */
  private async toggleNote(view: ModalView) {
    const path = view.file?.path;
    if (!path) return;
    if (this.mayEdit(view.leaf, path) && this.enabled) {
      this.unlocked = null;
      this.created.delete(path);
      await view.setMode(view.modes.preview);
    } else if (this.enabled) {
      this.unlock(view.leaf, path);
      await view.setMode(view.modes.source);
      view.editor.focus();
    }
    this.refresh(view);
  }

  /** Put every open note that may not be edited back in reading view. */
  private enforce() {
    // The unlock ends when its tab shows another note or closes.
    if (this.unlocked) {
      const { leaf, path } = this.unlocked;
      const view = leaf.view;
      if (!(view instanceof MarkdownView) || view.file?.path !== path) this.unlocked = null;
    }
    for (const view of this.markdownViews()) {
      if (view.getMode() === "source" && !this.mayEdit(view.leaf, view.file?.path)) void view.setMode(view.modes.preview);
      this.refresh(view);
    }
  }

  /** Show the lock button in the view's header, and hide Obsidian's own read/edit button while locked. */
  private refresh(view: ModalView) {
    if (!view.file) return;
    const editable = this.mayEdit(view.leaf, view.file.path);
    let button = this.buttons.get(view);
    if (!button) {
      button = view.addAction("lock", "", () => void this.toggleNote(view));
      button.addClass("reading-lock-button");
      this.buttons.set(view, button);
    }
    button.toggle(this.enabled);
    setIcon(button, editable ? "lock-open" : "lock");
    setTooltip(button, editable ? "Editing unlocked: tap to lock this note" : "Reading lock: tap to edit this note");
    view.modeButtonEl?.toggleClass("reading-lock-hidden", this.enabled && !editable);
  }

  private onRename(file: TAbstractFile, oldPath: string) {
    const t = this.created.get(oldPath);
    if (t !== undefined) {
      this.created.delete(oldPath);
      this.created.set(file.path, t);
    }
    if (this.unlocked?.path === oldPath) this.unlocked = { ...this.unlocked, path: file.path };
  }

  /** The locked Markdown view an event happened in, if any. */
  private lockedViewAt(target: EventTarget | null): ModalView | null {
    if (!(target instanceof Element) || !target.closest(".markdown-reading-view")) return null;
    for (const view of this.markdownViews()) {
      if (view.containerEl.contains(target)) return this.mayEdit(view.leaf, view.file?.path) ? null : view;
    }
    return null;
  }

  private blockEditingTap(evt: MouseEvent) {
    const el = evt.target instanceof Element ? evt.target : null;
    if (!el?.closest('input, textarea, [contenteditable="true"]')) return;
    if (!this.lockedViewAt(el)) return;
    // Stopping mousedown keeps the field from taking focus (no keyboard); stopping click
    // keeps a checkbox from toggling. A click on a link inside a property value still goes
    // through, so the link opens.
    if (evt.type === "click" && el.closest("a, .internal-link, .external-link")) return;
    evt.preventDefault();
    evt.stopPropagation();
  }

  private blockEditingFocus(evt: FocusEvent) {
    const el = evt.target;
    if (!(el instanceof HTMLElement) || !el.matches('input, textarea, [contenteditable="true"]')) return;
    // Blurring while the focus event is still being dispatched may not take; do it just after.
    if (this.lockedViewAt(el)) window.setTimeout(() => el.blur(), 0);
  }
}
