import { type Mark, type MarkType, type Node } from "prosemirror-model";
import {
  type Command,
  type EditorState,
  TextSelection,
} from "prosemirror-state";
import { Transform } from "prosemirror-transform";
import { type EditorView } from "prosemirror-view";

import { findSuggestionMarkEnd } from "./findSuggestionMarkEnd.js";
import { suggestChangesKey } from "./plugin.js";
import { getSuggestionMarks } from "./utils.js";
import { type SuggestionId } from "./generateId.js";

/**
 * Given a node and a transform, add a set of steps to the
 * transform that applies all marks of type markTypeToApply
 * and reverts all marks of type markTypeToRevert.
 *
 * If suggestionId is provided, will only add steps that impact
 * deletions, insertions, and modifications with that id.
 */
function applySuggestionsToTransform(
  node: Node,
  tr: Transform,
  markTypeToApply: MarkType,
  markTypeToRevert: MarkType,
  suggestionId?: SuggestionId,
  from?: number,
  to?: number,
) {
  const { blockBoundarySuggestion } = getSuggestionMarks(node.type.schema);
  // Several suggestions of one type can cover the same text when the
  // schema's suggestion marks don't exclude themselves. With an id, find
  // and remove only that suggestion's mark; without one, every mark of
  // the type.
  const toApplyIsInSet =
    suggestionId === undefined
      ? (marks: readonly Mark[]) => markTypeToApply.isInSet(marks)
      : (marks: readonly Mark[]) =>
          marks.find(
            (mark) =>
              mark.type === markTypeToApply &&
              mark.attrs["id"] === suggestionId,
          );

  const toRevertIsInSet =
    suggestionId === undefined
      ? (marks: readonly Mark[]) => markTypeToRevert.isInSet(marks)
      : (marks: readonly Mark[]) =>
          marks.find(
            (mark) =>
              mark.type === markTypeToRevert &&
              mark.attrs["id"] === suggestionId,
          );

  const toRemove = (mark: Mark) =>
    suggestionId === undefined ? markTypeToApply : mark;

  const isToApply = toApplyIsInSet(node.marks);

  if (isToApply) {
    if (node.isInline) {
      tr.removeMark(0, node.nodeSize, toRemove(isToApply));
    } else {
      tr.removeNodeMark(0, toRemove(isToApply));
    }
  }

  node.descendants((child, pos) => {
    if (from !== undefined && pos < from) {
      return true;
    }
    if (to !== undefined && pos > to) {
      return false;
    }
    const isToRevert = toRevertIsInSet(child.marks);
    const isToApply = toApplyIsInSet(child.marks);
    if (isToRevert) {
      const { pos: deletionFrom, deleted } = tr.mapping.mapResult(pos);
      if (deleted) return false;

      const deletionTo = findSuggestionMarkEnd(
        tr.doc.resolve(deletionFrom + child.nodeSize),
        markTypeToRevert,
        false,
        suggestionId,
      );
      // check if the previous and the next text part is a space
      // if so, we can delete the whole text part
      const prevChar = tr.doc.textBetween(
        deletionFrom - 1,
        deletionFrom,
        "x",
        "x",
      );
      const nextChar =
        // textBetween is fine with negative positions (??),
        // but it errors if passed a position greater than the
        // size of the doc
        deletionTo < tr.doc.content.size
          ? tr.doc.textBetween(deletionTo, deletionTo + 1, "x", "x")
          : "";
      const addedRange = prevChar === " " && nextChar === " " ? 1 : 0;
      tr.deleteRange(deletionFrom, deletionTo + addedRange);
      return false;
    }

    if (!isToApply) {
      return true;
    }

    const insertionFrom = tr.mapping.map(pos);
    const insertionTo = insertionFrom + child.nodeSize;
    const markToRemove = toRemove(isToApply);
    if (child.isInline) {
      tr.removeMark(insertionFrom, insertionTo, markToRemove);
    } else {
      tr.removeNodeMark(insertionFrom, markToRemove);
    }
    return true;
  });

  // Second pass to join on any deleted block boundaries
  tr.doc.descendants((child, pos) => {
    const boundarySuggestion = blockBoundarySuggestion.isInSet(child.marks);

    if (!boundarySuggestion) return true;

    const joinPoint = tr.mapping.invert().map(pos + child.nodeSize);
    pos = tr.mapping.invert().map(pos);

    if (from !== undefined && joinPoint < from) return true;
    if (to !== undefined && joinPoint > to) return true;
    if (tr.mapping.mapResult(pos).deleted) return true;
    if (tr.mapping.mapResult(joinPoint).deleted) return true;

    tr.removeNodeMark(tr.mapping.map(pos), boundarySuggestion);

    if (boundarySuggestion.attrs["type"] === markTypeToRevert.name) {
      tr.join(tr.mapping.map(joinPoint));
      const mappedJoinPoint = tr.mapping.map(joinPoint);
      // check if the previous and the next text part is a space
      // if so, we can delete the whole text part
      const prevChar = tr.doc.textBetween(
        mappedJoinPoint - 1,
        mappedJoinPoint,
        "x",
        "x",
      );
      const nextChar = tr.doc.textBetween(
        mappedJoinPoint,
        mappedJoinPoint + 1,
        "x",
        "x",
      );
      if (prevChar === " " && nextChar === " ") {
        tr.deleteRange(mappedJoinPoint, mappedJoinPoint + 1);
      }
    }

    return true;
  });
}

function revertModifications(node: Node, pos: number, tr: Transform) {
  const { modification } = getSuggestionMarks(node.type.schema);
  const existingMods = node.marks.filter((mark) => mark.type === modification);
  for (const mod of existingMods) {
    if (
      mod.attrs["type"] === "attr" &&
      typeof mod.attrs["attrName"] === "string"
    ) {
      tr.setNodeAttribute(
        pos,
        mod.attrs["attrName"],
        mod.attrs["previousValue"],
      );
    } else if (mod.attrs["type"] === "mark") {
      if (mod.attrs["previousValue"]) {
        tr.addNodeMark(
          pos,
          node.type.schema.markFromJSON(mod.attrs["previousValue"]),
        );
      } else {
        tr.removeNodeMark(
          pos,
          node.type.schema.markFromJSON(mod.attrs["previousValue"]),
        );
      }
    } else if (mod.attrs["type"] === "nodeType") {
      tr.setNodeMarkup(
        pos,
        node.type.schema.nodes[mod.attrs["previousValue"] as string],
        null,
      );
    } else {
      throw new Error("Unknown modification type");
    }
  }
}

function modificationIsInSet(
  modification: MarkType,
  id: SuggestionId | undefined,
  marks: readonly Mark[],
) {
  const mark = modification.isInSet(marks);
  if (id === undefined) return mark;

  if (mark?.attrs["id"] === id) return mark;

  return undefined;
}

function applyModificationsToTransform(
  node: Node,
  tr: Transform,
  dir: number,
  suggestionId?: SuggestionId,
  from?: number,
  to?: number,
) {
  const { modification } = getSuggestionMarks(node.type.schema);

  const isModification = modificationIsInSet(
    modification,
    suggestionId,
    node.marks,
  );

  if (isModification) {
    let prevLength: number;
    do {
      // https://github.com/ProseMirror/prosemirror/issues/1525
      prevLength = tr.steps.length;
      tr.removeNodeMark(0, modification);
    } while (tr.steps.length > prevLength);
    if (dir < 0) {
      revertModifications(node, 0, tr);
    }
  }

  node.descendants((child, pos) => {
    if (from !== undefined && pos < from) {
      return true;
    }
    if (to !== undefined && pos > to) {
      return false;
    }
    const isModification = modificationIsInSet(
      modification,
      suggestionId,
      child.marks,
    );
    if (!isModification) {
      return true;
    }

    let prevLength: number;
    do {
      // https://github.com/ProseMirror/prosemirror/issues/1525
      prevLength = tr.steps.length;
      tr.removeNodeMark(pos, modification);
    } while (tr.steps.length > prevLength);

    if (dir < 0) {
      revertModifications(child, pos, tr);
    }
    return true;
  });
}

export function applySuggestionsToNode(node: Node) {
  const { deletion, insertion } = getSuggestionMarks(node.type.schema);

  const transform = new Transform(node);
  applySuggestionsToTransform(node, transform, insertion, deletion);
  applyModificationsToTransform(node, transform, 1);
  return transform.doc;
}

export function applySuggestionsToRange(doc: Node, from: number, to: number) {
  // blockRange can only return null if a predicate is provided
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  const nodeRange = doc.resolve(from).blockRange(doc.resolve(to))!;

  const { deletion, insertion } = getSuggestionMarks(doc.type.schema);

  const transform = new Transform(doc);
  applySuggestionsToTransform(
    doc,
    transform,
    insertion,
    deletion,
    undefined,
    nodeRange.start,
    nodeRange.end,
  );
  applyModificationsToTransform(
    doc,
    transform,
    1,
    undefined,
    nodeRange.start,
    nodeRange.end,
  );

  return transform.doc.slice(
    transform.mapping.map(from),
    transform.mapping.map(to),
  );
}

/**
 * Command that applies all tracked changes in a document.
 *
 * This means that all content within deletion marks will be deleted.
 * Insertion marks and modification marks will be removed, and their
 * contents left in the doc.
 */
export function applySuggestions(
  state: EditorState,
  dispatch?: EditorView["dispatch"],
) {
  const { deletion, insertion } = getSuggestionMarks(state.schema);

  const tr = state.tr;
  applySuggestionsToTransform(state.doc, tr, insertion, deletion);
  applyModificationsToTransform(tr.doc, tr, 1);
  tr.setMeta(suggestChangesKey, { skip: true });
  dispatch?.(tr);
  return true;
}

/**
 * Command that applies all tracked changes in specified range.
 *
 * This means that all content within deletion marks will be deleted.
 * Insertion marks and modification marks will be removed, and their
 * contents left in the doc.
 */
export function applySuggestionsInRange(from?: number, to?: number): Command {
  return (state, dispatch) => {
    const { deletion, insertion } = getSuggestionMarks(state.schema);

    const tr = state.tr;
    applySuggestionsToTransform(
      state.doc,
      tr,
      insertion,
      deletion,
      undefined,
      from,
      to,
    );
    applyModificationsToTransform(tr.doc, tr, 1, undefined, from, to);
    tr.setMeta(suggestChangesKey, { skip: true });
    dispatch?.(tr);
    return true;
  };
}

/**
 * Command that applies a given tracked change to a document.
 *
 * This means that all content within the deletion mark will be deleted.
 * The insertion mark and modification mark will be removed, and their
 * contents left in the doc.
 */
export function applySuggestion(
  suggestionId: SuggestionId,
  from?: number,
  to?: number,
): Command {
  return (state, dispatch) => {
    const { deletion, insertion } = getSuggestionMarks(state.schema);

    const tr = state.tr;
    applySuggestionsToTransform(
      state.doc,
      tr,
      insertion,
      deletion,
      suggestionId,
      from,
      to,
    );
    applyModificationsToTransform(tr.doc, tr, 1, undefined, from, to);
    if (!tr.steps.length) return false;
    tr.setMeta(suggestChangesKey, { skip: true });
    dispatch?.(tr);
    return true;
  };
}

/**
 * Command that reverts all tracked changes in a document.
 *
 * This means that all content within insertion marks will be deleted.
 * Deletion marks will be removed, and their contents left in the doc.
 * Modifications tracked in modification marks will be reverted.
 */
export function revertSuggestions(
  state: EditorState,
  dispatch?: EditorView["dispatch"],
) {
  const { deletion, insertion } = getSuggestionMarks(state.schema);
  const tr = state.tr;
  applySuggestionsToTransform(state.doc, tr, deletion, insertion);
  applyModificationsToTransform(tr.doc, tr, -1);
  tr.setMeta(suggestChangesKey, { skip: true });
  dispatch?.(tr);
  return true;
}

/**
 * Command that reverts all tracked changes in specified range.
 *
 * This means that all content within insertion marks will be deleted.
 * Deletion marks will be removed, and their contents left in the doc.
 * Modifications tracked in modification marks will be reverted.
 */
export function revertSuggestionsInRange(from?: number, to?: number): Command {
  return (state, dispatch) => {
    const { deletion, insertion } = getSuggestionMarks(state.schema);
    const tr = state.tr;
    applySuggestionsToTransform(
      state.doc,
      tr,
      deletion,
      insertion,
      undefined,
      from,
      to,
    );
    applyModificationsToTransform(tr.doc, tr, -1, undefined, from, to);
    tr.setMeta(suggestChangesKey, { skip: true });
    dispatch?.(tr);
    return true;
  };
}

/**
 * Command that reverts a given tracked change in a document.
 *
 * This means that all content within the insertion mark will be deleted.
 * The deletion mark will be removed, and their contents left in the doc.
 * Modifications tracked in modification marks will be reverted.
 */
export function revertSuggestion(
  suggestionId: SuggestionId,
  from?: number,
  to?: number,
): Command {
  return (state, dispatch) => {
    const { deletion, insertion } = getSuggestionMarks(state.schema);

    const tr = state.tr;
    applySuggestionsToTransform(
      state.doc,
      tr,
      deletion,
      insertion,
      suggestionId,
      from,
      to,
    );
    if (!tr.steps.length) return false;
    tr.setMeta(suggestChangesKey, { skip: true });
    applyModificationsToTransform(tr.doc, tr, -1, undefined, from, to);
    dispatch?.(tr);
    return true;
  };
}

/**
 * Command that updates the selection to cover an existing change.
 */
export function selectSuggestion(suggestionId: SuggestionId): Command {
  return (state, dispatch) => {
    const { deletion, insertion, modification } = getSuggestionMarks(
      state.schema,
    );

    let changeStart = null as number | null;
    let changeEnd = null as number | null;
    state.doc.descendants((node, pos) => {
      const mark = node.marks.find(
        (mark) =>
          mark.type === insertion ||
          mark.type === deletion ||
          mark.type === modification,
      );
      if (mark?.attrs["id"] !== suggestionId) return true;
      if (changeStart === null) {
        changeStart = pos;
        changeEnd = pos + node.nodeSize;
        return false;
      }
      changeEnd = pos + node.nodeSize;
      return false;
    });
    if (changeStart === null || changeEnd === null) {
      return false;
    }
    if (!dispatch) return true;

    dispatch(
      state.tr
        .setSelection(TextSelection.create(state.doc, changeStart, changeEnd))
        .scrollIntoView(),
    );
    return true;
  };
}

/** Command that enables suggest changes */
export function enableSuggestChanges(
  state: EditorState,
  dispatch?: EditorView["dispatch"],
) {
  if (!suggestChangesKey.getState(state)) return false;
  if (!dispatch) return true;

  dispatch(state.tr.setMeta(suggestChangesKey, { skip: true, enabled: true }));
  return true;
}

/** Command that disables suggest changes */
export function disableSuggestChanges(
  state: EditorState,
  dispatch?: EditorView["dispatch"],
) {
  if (!suggestChangesKey.getState(state)) return false;
  if (!dispatch) return true;

  dispatch(state.tr.setMeta(suggestChangesKey, { skip: true, enabled: false }));
  return true;
}

/** Command that toggles suggest changes on or off */
export function toggleSuggestChanges(
  state: EditorState,
  dispatch?: EditorView["dispatch"],
) {
  const pluginState = suggestChangesKey.getState(state);
  if (!pluginState) return false;
  if (!dispatch) return true;

  dispatch(
    state.tr.setMeta(suggestChangesKey, {
      skip: true,
      enabled: !pluginState.enabled,
    }),
  );
  return true;
}
