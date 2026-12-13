/* eslint-disable @typescript-eslint/no-non-null-assertion */
/* eslint-disable @typescript-eslint/restrict-template-expressions */
import { Fragment, type Node, Schema, Slice } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import { builders, eq } from "prosemirror-test-builder";
import { type ReplaceStep, replaceStep } from "prosemirror-transform";
import { assert, describe, it } from "vitest";

import { applySuggestions, revertSuggestions } from "../commands.js";
import { suggestReplaceStep } from "../replaceStep.js";

import { type TaggedNode, testBuilders } from "../testing/testBuilders.js";
import { addSuggestionMarks } from "../schema.js";

describe("ReplaceStep", () => {
  it("should wrap an insertion in a mark", () => {
    const doc = testBuilders.doc(testBuilders.paragraph("initial "));

    const end = TextSelection.atEnd(doc);

    // Insert the text "new" at the end of the existing text
    const step = replaceStep(
      doc,
      end.anchor,
      end.anchor,
      new Slice(Fragment.from(testBuilders.schema.text("new")), 0, 0),
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: end,
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 1);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.paragraph(
        "initial ",
        testBuilders.insertion({ id: 1 }, "new"),
      ),
    );

    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should wrap a deletion in a mark", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph("init<a>ial <b>"),
    ) as TaggedNode;

    // Delete "ial " from the text
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      Slice.empty,
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 1);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.paragraph("init", testBuilders.deletion({ id: 1 }, "ial ")),
    );
    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should wrap a replacement in marks", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph("init<a>ial <b>"),
    ) as TaggedNode;

    // Replace the text "ial " with the text "new"
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      new Slice(Fragment.from(testBuilders.schema.text(" new")), 0, 0),
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 1);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.paragraph(
        "init",
        testBuilders.deletion({ id: 1 }, "ial "),
        testBuilders.insertion({ id: 1 }, " new"),
      ),
    );
    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should map positions through previous steps", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph("init<a>ial <b>"),
    ) as TaggedNode;

    // Delete the text "ial "
    const stepOne = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      Slice.empty,
    ) as ReplaceStep | null;
    assert(stepOne, "Could not create test ReplaceStep");

    // Grab the resulting doc, so that we can base the next step
    // on it
    const docOne = stepOne.apply(doc).doc;
    assert(docOne, "Could not apply test step");

    // Insert the text "new" at the end of the existing text
    const stepTwo = replaceStep(
      docOne,
      TextSelection.atEnd(docOne).anchor,
      TextSelection.atEnd(docOne).anchor,
      new Slice(Fragment.from(testBuilders.schema.text(" new")), 0, 0),
    ) as ReplaceStep | null;

    assert(stepTwo, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(stepOne).step(stepTwo);

    const trackedTransaction = editorState.tr;

    // First, replace the first step
    suggestReplaceStep(trackedTransaction, editorState, doc, stepOne, [], 1);

    // Then replace the second step, listing the first to be rebased from
    suggestReplaceStep(
      trackedTransaction,
      editorState,
      trackedTransaction.doc,
      stepTwo,
      [stepOne],
      2,
    );

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.paragraph(
        "init",
        testBuilders.deletion({ id: 1 }, "ial "),
        testBuilders.insertion({ id: 1 }, " new"),
      ),
    );
    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should handle replacements across blocks", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph("first<a> paragraph"),
      testBuilders.paragraph("second<b> paragraph"),
    ) as TaggedNode;

    // Make a replacement across the block boundary
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      new Slice(Fragment.from(testBuilders.schema.text(" and only")), 0, 0),
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 1);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.blockBoundarySuggestion(
        { id: 1, type: "deletion" },
        testBuilders.paragraph(
          "first",
          testBuilders.deletion({ id: 1 }, " paragraph"),
        ),
      ),
      testBuilders.paragraph(
        testBuilders.deletion({ id: 1 }, "second"),
        testBuilders.insertion({ id: 1 }, " and only"),
        " paragraph",
      ),
    );
    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should shift insertions to the end of deletions", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph(
        "init",
        testBuilders.deletion({ id: 1 }, "ia<a>l "),
      ),
    ) as TaggedNode;

    // Attempt to insert text within the deletion
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["a"],
      new Slice(Fragment.from(testBuilders.schema.text(" new")), 0, 0),
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 2);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.paragraph(
        "init",
        testBuilders.deletion({ id: 1 }, "ial "),
        testBuilders.insertion({ id: 1 }, " new"),
      ),
    );
    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should shift insertions to the end of deletions across block boundaries", () => {
    const doc = testBuilders.doc(
      testBuilders.blockBoundarySuggestion(
        { id: 1, type: "deletion" },
        testBuilders.paragraph(
          "first",
          testBuilders.deletion({ id: 1 }, " para<a>graph"),
        ),
      ),
      testBuilders.paragraph(
        testBuilders.deletion({ id: 1 }, "second"),
        " paragraph",
      ),
    ) as TaggedNode;

    // Attempt to insert text within the deletion mark
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["a"],
      new Slice(Fragment.from(testBuilders.schema.text(" and only")), 0, 0),
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 2);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.blockBoundarySuggestion(
        { id: 1, type: "deletion" },
        testBuilders.paragraph(
          "first",
          testBuilders.deletion({ id: 1 }, " paragraph"),
        ),
      ),
      testBuilders.paragraph(
        testBuilders.deletion({ id: 1 }, "second"),
        testBuilders.insertion({ id: 1 }, " and only"),
        " paragraph",
      ),
    );
    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should only treat adjacent deletions as joined if they have the same id", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph(
        "first",
        testBuilders.deletion({ id: 1 }, " para<a>graph"),
      ),
      testBuilders.paragraph(
        testBuilders.deletion({ id: 2 }, "second"),
        " paragraph",
      ),
    ) as TaggedNode;

    // Attempt to insert text within the deletion mark
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["a"],
      new Slice(Fragment.from(testBuilders.schema.text(" and only")), 0, 0),
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 3);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.paragraph(
        "first",
        testBuilders.deletion({ id: 1 }, " paragraph"),
        testBuilders.insertion({ id: 1 }, " and only"),
      ),
      testBuilders.paragraph(
        testBuilders.deletion({ id: 2 }, "second"),
        " paragraph",
      ),
    );
    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should join deletions that become adjacent", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph(
        testBuilders.deletion({ id: 1 }, "in"),
        "<a>it<b>",
        testBuilders.deletion({ id: 2 }, "ial "),
      ),
    ) as TaggedNode;

    // Attempt to insert text within the deletion
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      Slice.empty,
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 3);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.paragraph(testBuilders.deletion({ id: 1 }, "initial ")),
    );

    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should join insertions that become adjacent to deletions", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph(
        testBuilders.deletion({ id: 1 }, "in"),
        "<a>it<b>",
        testBuilders.insertion({ id: 2 }, "new"),
      ),
    ) as TaggedNode;

    // Attempt to insert text within the deletion
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      Slice.empty,
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 3);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.paragraph(
        testBuilders.deletion({ id: 1 }, "init"),
        testBuilders.insertion({ id: 1 }, "new"),
      ),
    );

    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should join replacements that become adjacent to deletions", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph(
        testBuilders.deletion({ id: 1 }, "in"),
        "<a>it<b>",
        testBuilders.deletion({ id: 2 }, "ial "),
        testBuilders.insertion({ id: 2 }, "new"),
      ),
    ) as TaggedNode;

    // Attempt to insert text within the deletion
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      Slice.empty,
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 3);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.paragraph(
        testBuilders.deletion({ id: 1 }, "initial "),
        testBuilders.insertion({ id: 1 }, "new"),
      ),
    );

    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should join deletions across block boundaries that become adjacent", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph(
        "first",
        testBuilders.deletion({ id: 1 }, " paragraph<a>"),
      ),
      testBuilders.paragraph(
        testBuilders.deletion({ id: 2 }, "<b>second"),
        " paragraph",
      ),
    ) as TaggedNode;

    // Attempt to insert text within the deletion
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      Slice.empty,
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 3);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.blockBoundarySuggestion(
        { id: 1, type: "deletion" },
        testBuilders.paragraph(
          "first",
          testBuilders.deletion({ id: 1 }, " paragraph"),
        ),
      ),
      testBuilders.paragraph(
        testBuilders.deletion({ id: 1 }, "second"),
        " paragraph",
      ),
    );

    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should not reuse ids when joining is prevented", () => {
    const schemaWithAuthors = new Schema({
      nodes: testBuilders.schema.spec.nodes,
      marks: addSuggestionMarks(testBuilders.schema.spec.marks.toObject(), {
        author: {
          spec: { default: null },
          toDOM: (authorId: string) => ({
            "data-author-id": authorId,
          }),
          parseDOM: (node) => node.dataset["authorId"],
        },
      }),
    });

    const customBuilders = builders(
      schemaWithAuthors,
    ) as unknown as typeof testBuilders;

    const doc = customBuilders.doc(
      customBuilders.paragraph(
        "first<a> <b>",
        customBuilders.deletion({ id: 1, author: "alice" }, "paragraph"),
      ),
    );

    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      Slice.empty,
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: new TextSelection(
        doc.resolve(doc.tag["b"]!),
        doc.resolve(doc.tag["b"]!),
      ),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(
      trackedTransaction,
      editorState,
      doc,
      step,
      [],
      2,
      () => ({ author: "bob" }),
      ({ author: a }, { author: b }) => a !== b,
    );

    const trackedState = editorState.apply(trackedTransaction);

    const expected = customBuilders.doc(
      customBuilders.paragraph(
        "first",
        customBuilders.deletion({ id: 2, author: "bob" }, " "),
        customBuilders.deletion({ id: 1, author: "alice" }, "paragraph"),
      ),
    );

    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should not join deletions that become adjacent and are prevented", () => {
    const schemaWithAuthors = new Schema({
      nodes: testBuilders.schema.spec.nodes,
      marks: addSuggestionMarks(testBuilders.schema.spec.marks.toObject(), {
        author: {
          spec: { default: null },
          toDOM: (authorId: string) => ({
            "data-author-id": authorId,
          }),
          parseDOM: (node) => node.dataset["authorId"],
        },
      }),
    });

    const customBuilders = builders(
      schemaWithAuthors,
    ) as unknown as typeof testBuilders;

    const doc = customBuilders.doc(
      customBuilders.paragraph(
        customBuilders.deletion({ id: 1, author: "alice" }, "in"),
        "<a>it<b>",
        customBuilders.deletion({ id: 2, author: "bob" }, "ial "),
      ),
    ) as TaggedNode;

    // Attempt to insert text within the deletion
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      Slice.empty,
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(
      trackedTransaction,
      editorState,
      doc,
      step,
      [],
      3,
      () => ({ author: "alice" }),
      ({ author: a }, { author: b }) => a !== b,
    );

    const trackedState = editorState.apply(trackedTransaction);

    const expected = customBuilders.doc(
      customBuilders.paragraph(
        customBuilders.deletion({ id: 1, author: "alice" }, "init"),
        customBuilders.deletion({ id: 2, author: "bob" }, "ial "),
      ),
    ) as TaggedNode;

    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should mark deletions that only include block boundaries", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph("first paragraph<a>"),
      testBuilders.paragraph("<b>second paragraph"),
    ) as TaggedNode;

    // Delete from the end of the first paragraph to the
    // beginning of the second
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      Slice.empty,
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: new TextSelection(
        doc.resolve(doc.tag["b"]!),
        doc.resolve(doc.tag["b"]!),
      ),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 1);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.blockBoundarySuggestion(
        { id: 1, type: "deletion" },
        testBuilders.paragraph("first paragraph"),
      ),
      testBuilders.paragraph("second paragraph"),
    );

    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should mark insertions that only include block boundaries", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph("first <a>paragraph"),
      testBuilders.paragraph("second paragraph"),
    ) as TaggedNode;

    // Delete from the end of the first paragraph to the
    // beginning of the second
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["a"],
      new Slice(
        Fragment.from([testBuilders.paragraph(), testBuilders.paragraph()]),
        1,
        1,
      ),
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: new TextSelection(
        doc.resolve(doc.tag["a"]!),
        doc.resolve(doc.tag["a"]!),
      ),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 1);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.blockBoundarySuggestion(
        { id: 1, type: "insertion" },
        testBuilders.paragraph("first "),
      ),
      testBuilders.paragraph("paragraph"),
      testBuilders.paragraph("second paragraph"),
    );

    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should handle replacements over insertion ranges with multiple text segments", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph(
        testBuilders.insertion({ id: "0" }, "before"),
        testBuilders.insertion({ id: "0" }, "<a>plain"),
        testBuilders.insertion({ id: "0" }, testBuilders.strong("bold")),
        testBuilders.insertion({ id: "0" }, testBuilders.em("italic<b>both")),
      ),
    ) as TaggedNode;

    // Replace content between <a> and <b> with same text but without marks
    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      new Slice(
        Fragment.from(testBuilders.schema.text("plainbolditalic")),
        0,
        0,
      ),
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({
      doc,
      selection: TextSelection.atEnd(doc),
    });

    const originalTransaction = editorState.tr;
    originalTransaction.step(step);

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 1);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.paragraph(
        testBuilders.insertion({ id: "0" }, "beforeplainbolditalic"),
        testBuilders.insertion({ id: "0" }, testBuilders.em("both")),
      ),
    );

    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should mark whole blocks within a deletion with node marks", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph("ab<a>cd"),
      testBuilders.horizontal_rule(),
      testBuilders.paragraph(),
      testBuilders.paragraph("mid"),
      testBuilders.paragraph("ef<b>gh"),
    ) as TaggedNode;

    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["b"],
      Slice.empty,
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({ doc });

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 1);

    const trackedState = editorState.apply(trackedTransaction);

    const expected = testBuilders.doc(
      testBuilders.blockBoundarySuggestion(
        { id: 1, type: "deletion" },
        testBuilders.paragraph("ab", testBuilders.deletion({ id: 1 }, "cd")),
      ),
      testBuilders.deletion({ id: 1 }, testBuilders.horizontal_rule()),
      testBuilders.deletion({ id: 1 }, testBuilders.paragraph()),
      testBuilders.deletion(
        { id: 1 },
        testBuilders.paragraph(testBuilders.deletion({ id: 1 }, "mid")),
      ),
      testBuilders.paragraph(testBuilders.deletion({ id: 1 }, "ef"), "gh"),
    );

    assert(
      eq(trackedState.doc, expected),
      `Expected ${trackedState.doc} to match ${expected}`,
    );
  });

  it("should accept and revert a paste of text, rule, text into a paragraph", () => {
    const doc = testBuilders.doc(
      testBuilders.paragraph("ab<a>cd"),
    ) as TaggedNode;

    const step = replaceStep(
      doc,
      doc.tag["a"]!,
      doc.tag["a"],
      // "12", a horizontal rule, "34", open at both ends as when
      // pasting it into the middle of a paragraph
      new Slice(
        testBuilders.doc(
          testBuilders.paragraph("12"),
          testBuilders.horizontal_rule(),
          testBuilders.paragraph("34"),
        ).content,
        1,
        1,
      ),
    ) as ReplaceStep | null;

    assert(step, "Could not create test ReplaceStep");

    const editorState = EditorState.create({ doc });
    const direct = editorState.apply(editorState.tr.step(step)).doc;

    const trackedTransaction = editorState.tr;
    suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 1);
    const trackedState = editorState.apply(trackedTransaction);

    let accepted: Node | undefined;
    applySuggestions(trackedState, (tr) => {
      accepted = trackedState.apply(tr).doc;
    });
    let reverted: Node | undefined;
    revertSuggestions(trackedState, (tr) => {
      reverted = trackedState.apply(tr).doc;
    });

    assert(
      accepted && eq(accepted, direct),
      `Expected ${accepted} to match ${direct}`,
    );
    assert(
      reverted && eq(reverted, doc),
      `Expected ${reverted} to match ${doc}`,
    );
  });

  describe("deletions across whole blocks", () => {
    const cases: Record<string, () => Node> = {
      "a horizontal rule": () =>
        testBuilders.doc(
          testBuilders.paragraph("ab<a>cd"),
          testBuilders.horizontal_rule(),
          testBuilders.paragraph("ef<b>gh"),
        ),
      "two horizontal rules": () =>
        testBuilders.doc(
          testBuilders.paragraph("ab<a>cd"),
          testBuilders.horizontal_rule(),
          testBuilders.horizontal_rule(),
          testBuilders.paragraph("ef<b>gh"),
        ),
      "an empty paragraph": () =>
        testBuilders.doc(
          testBuilders.paragraph("ab<a>cd"),
          testBuilders.paragraph(),
          testBuilders.paragraph("ef<b>gh"),
        ),
      "a full paragraph": () =>
        testBuilders.doc(
          testBuilders.paragraph("ab<a>cd"),
          testBuilders.paragraph("mid"),
          testBuilders.paragraph("ef<b>gh"),
        ),
      "a list": () =>
        testBuilders.doc(
          testBuilders.paragraph("ab<a>cd"),
          testBuilders.bulletList(
            testBuilders.listItem(testBuilders.paragraph()),
          ),
          testBuilders.paragraph("ef<b>gh"),
        ),
      "an empty paragraph and a horizontal rule": () =>
        testBuilders.doc(
          testBuilders.paragraph("ab<a>cd"),
          testBuilders.paragraph(),
          testBuilders.horizontal_rule(),
          testBuilders.paragraph("ef<b>gh"),
        ),
      "a range ending right after a horizontal rule": () =>
        testBuilders.doc(
          testBuilders.paragraph("ab<a>cd"),
          testBuilders.horizontal_rule(),
          testBuilders.paragraph("<b>efgh"),
        ),
    };

    const slices: Record<string, Slice> = {
      "a deletion": Slice.empty,
      "a replacement": new Slice(
        Fragment.from(testBuilders.schema.text("X")),
        0,
        0,
      ),
    };

    for (const [name, build] of Object.entries(cases)) {
      for (const [sliceName, slice] of Object.entries(slices)) {
        it(`should accept and revert ${sliceName} across ${name}`, () => {
          const doc = build() as TaggedNode;
          const step = replaceStep(
            doc,
            doc.tag["a"]!,
            doc.tag["b"],
            slice,
          ) as ReplaceStep | null;

          assert(step, "Could not create test ReplaceStep");

          const editorState = EditorState.create({ doc });
          const direct = editorState.apply(editorState.tr.step(step)).doc;

          const trackedTransaction = editorState.tr;
          suggestReplaceStep(trackedTransaction, editorState, doc, step, [], 1);
          const trackedState = editorState.apply(trackedTransaction);

          let accepted: Node | undefined;
          applySuggestions(trackedState, (tr) => {
            accepted = trackedState.apply(tr).doc;
          });
          let reverted: Node | undefined;
          revertSuggestions(trackedState, (tr) => {
            reverted = trackedState.apply(tr).doc;
          });

          assert(
            accepted && eq(accepted, direct),
            `Expected ${accepted} to match ${direct}`,
          );
          assert(
            reverted && eq(reverted, doc),
            `Expected ${reverted} to match ${doc}`,
          );
        });
      }
    }
  });
});
