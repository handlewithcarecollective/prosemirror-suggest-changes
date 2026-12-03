import { type Mark, type MarkType, type ResolvedPos } from "prosemirror-model";
import { getSuggestionMarks } from "./utils.js";
import { type SuggestionId } from "./generateId.js";

export function findSuggestionMarkEnd(
  $pos: ResolvedPos,
  markType: MarkType,
  crossBoundaries = false,
  suggestionId?: SuggestionId,
) {
  const { blockBoundarySuggestion } = getSuggestionMarks($pos.doc.type.schema);

  // With an id, follow only that suggestion's mark: other marks of the
  // same type may belong to overlapping suggestions.
  const isMatch = (mark: Mark) =>
    mark.type === markType &&
    (suggestionId === undefined || mark.attrs["id"] === suggestionId);

  const initialMark = ($pos.nodeAfter ?? $pos.nodeBefore)?.marks.find(isMatch);

  if (!initialMark) {
    return $pos.pos;
  }

  let markEndPos = $pos.pos + ($pos.nodeAfter?.nodeSize ?? 0);

  // oxlint-disable-next-line typescript/no-unnecessary-condition
  while (true) {
    let $markEndPos = $pos.doc.resolve(markEndPos);
    for (let i = $markEndPos.index(); i < $markEndPos.parent.childCount; i++) {
      const sibling = $markEndPos.parent.child(i);
      if (!sibling.marks.some(isMatch)) return markEndPos;
      markEndPos += sibling.nodeSize;
    }

    $markEndPos = $pos.doc.resolve(markEndPos);

    if (!crossBoundaries) return markEndPos;

    const parent = $markEndPos.parent;

    const initialBoundarySuggestion = blockBoundarySuggestion.isInSet(
      parent.marks,
    );

    if (
      !initialBoundarySuggestion ||
      initialBoundarySuggestion.attrs["type"] !== markType.name
    ) {
      return markEndPos;
    }

    let d = $pos.depth;
    while ($pos.index(d) === $pos.node(d).childCount - 1 && d > 0) {
      d--;
    }
    const beforeNextBlock = $pos.after(d + 1);
    let beforeCousin = beforeNextBlock + 1;
    // oxlint-disable-next-line typescript/no-unnecessary-condition
    while (true) {
      const $beforeCousin = $pos.doc.resolve(beforeCousin);
      if (!$beforeCousin.nodeAfter || $beforeCousin.parentOffset) {
        return markEndPos;
      }
      markEndPos = beforeCousin;
      if ($beforeCousin.nodeAfter.marks.some(isMatch)) break;
      beforeCousin++;
    }

    // oxlint-disable-next-line typescript/no-non-null-assertion
    const cousin = $pos.doc.nodeAt(beforeCousin)!;
    markEndPos += cousin.nodeSize;
  }
}
