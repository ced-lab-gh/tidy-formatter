// The joins a browser draws between inline content: for two neighbouring atoms (a
// word, or an empty or replaced element), whether white space separates them.
//
// htmlTreeEqual drops blank text nodes and trims text edges, so a line break
// written before an inline element went unseen ("$99" drawn "$ 99"). This string
// is compared IN ADDITION to the tree, so it can only make the guard refuse more.
//
// PURE and linear in the size of the tree.
import { inlineDisplay } from './htmlWhitespace';

/** The guard's verdict when only the joins differ. */
export const INLINE_JOINS_REASON = 'white space between inline elements changed after formatting';

/** The parse5 node fields this walk reads. */
export interface JoinNode {
  nodeName: string;
  tagName?: string;
  namespaceURI?: string;
  value?: string;
  childNodes?: JoinNode[];
  content?: JoinNode;
  attrs?: Array<{ name: string; value: string }>;
}

/** Elements that start a new line box, so white space at their edges is not drawn. */
export const BLOCK_ELEMENTS: ReadonlySet<string> = new Set(
  ('address article aside blockquote body br caption center col colgroup dd details dir div dl dt ' +
    'fieldset figcaption figure footer form frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html ' +
    'legend li listing main menu nav ol optgroup option p plaintext pre search section summary ' +
    'table tbody td tfoot th thead tr ul xmp').split(' ')
);

/** Elements that draw nothing where they stand: the content around them joins up. */
export const UNRENDERED_ELEMENTS: ReadonlySet<string> = new Set(
  'area base datalist link meta noscript param script source style template title track'.split(' ')
);

/** Laid out as one box: an atom outside, a line of its own inside. */
const BOX_ELEMENTS: ReadonlySet<string> = new Set(
  'audio button canvas embed iframe img input marquee math meter object progress select svg textarea video'.split(' ')
);

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
/** Capturing, so `split` alternates words (even index) and white space (odd). */
const HTML_SPACE_SPLIT = /([ \t\n\r\f]+)/;
const HTML_BLANK = /^[ \t\n\r\f]*$/;

/**
 * One character per join ('1' separated, '0' glued), '|' where a line ends.
 * Two documents with the same tree draw the same spaces iff these are equal.
 */
export function renderedJoins(root: JoinNode): string {
  const out: string[] = [];
  let hasAtom = false;
  let space = false;

  const cut = (): void => {
    out.push('|');
    hasAtom = false;
    space = false;
  };
  const atom = (): void => {
    if (hasAtom) {
      out.push(space ? '1' : '0');
    }
    hasAtom = true;
    space = false;
  };
  const walkAll = (list: JoinNode[], inSvgText: boolean): void => {
    for (const child of list) {
      walk(child, inSvgText);
    }
  };
  // A line apart: the surrounding line carries on as if it were not there.
  const apart = (list: JoinNode[], inSvgText: boolean): void => {
    const outer = { hasAtom, space };
    cut();
    walkAll(list, inSvgText);
    cut();
    ({ hasAtom, space } = outer);
  };

  const walk = (node: JoinNode, inSvgText: boolean): void => {
    if (node.nodeName === '#text') {
      (node.value ?? '').split(HTML_SPACE_SPLIT).forEach((part, index) => {
        if (part === '') {
          return;
        }
        if (index % 2 === 1) {
          space = true;
        } else {
          atom();
        }
      });
      return;
    }
    if (node.nodeName === '#comment' || node.nodeName === '#documentType') {
      return;
    }
    const tag = node.tagName;
    const kids = (node.content ?? node).childNodes ?? [];
    if (tag === undefined) {
      walkAll(kids, inSvgText);
      return;
    }
    // A closed <dialog> draws nothing and an open one is out of the flow.
    if (UNRENDERED_ELEMENTS.has(tag) || tag === 'dialog') {
      if (tag === 'template' || tag === 'dialog') {
        apart(kids, inSvgText);
      }
      return;
    }
    const foreign = node.namespaceURI !== undefined && node.namespaceURI !== HTML_NAMESPACE;
    // In SVG and MathML only the inside of <text> flows like a line of words.
    // A block element its own style lays out in the line: more joins to compare.
    const display = BLOCK_ELEMENTS.has(tag) ? inlineDisplay(node.attrs) : undefined;
    const block =
      (BLOCK_ELEMENTS.has(tag) && display === undefined) ||
      (foreign && !inSvgText && tag !== 'svg' && tag !== 'math');
    const textInside = inSvgText || (foreign && tag === 'text');
    if (!block && (BOX_ELEMENTS.has(tag) || display === 'box')) {
      atom();
      apart(kids, textInside);
      return;
    }
    const empty = kids.every(
      (kid) =>
        kid.nodeName === '#comment' || (kid.nodeName === '#text' && HTML_BLANK.test(kid.value ?? ''))
    );
    if (!block && empty) {
      const blank = kids.some((kid) => kid.nodeName === '#text' && kid.value !== '');
      space = space || blank;
      atom();
      space = blank;
      return;
    }
    if (block) {
      cut();
    }
    walkAll(kids, textInside);
    if (block) {
      cut();
    }
  };

  walk(root, false);
  return out.join('').replace(/\|+/g, '|');
}
