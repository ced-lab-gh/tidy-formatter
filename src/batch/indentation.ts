// The indentation of a file no editor shows, so a batch run prints it as Format
// Document would. A port of VS Code's indentationGuesser (editor.detectIndentation,
// as shipped in 1.147); test/integration/batch.test.ts checks the parity. PURE.

export interface Indentation {
  readonly tabSize: number;
  readonly insertSpaces: boolean;
}

const MAX_LINES = 10_000;
const TAB_SIZE_GUESSES = [2, 4, 6, 8, 3, 5, 7];
const MAX_TAB_SIZE_GUESS = 8;
const SPACE = 32;
const TAB = 9;
const COMMA = 44;

/** Spaces per level between two indentations, and whether it looks like alignment. */
function spacesDiff(
  a: string,
  aLength: number,
  b: string,
  bLength: number
): { readonly diff: number; readonly alignment: boolean } {
  const none = { diff: 0, alignment: false };
  let i = 0;
  while (i < aLength && i < bLength && a.charCodeAt(i) === b.charCodeAt(i)) i += 1;

  let aSpaces = 0;
  let aTabs = 0;
  for (let j = i; j < aLength; j += 1) {
    if (a.charCodeAt(j) === SPACE) aSpaces += 1;
    else aTabs += 1;
  }
  let bSpaces = 0;
  let bTabs = 0;
  for (let j = i; j < bLength; j += 1) {
    if (b.charCodeAt(j) === SPACE) bSpaces += 1;
    else bTabs += 1;
  }
  if ((aSpaces > 0 && aTabs > 0) || (bSpaces > 0 && bTabs > 0)) return none;

  const tabs = Math.abs(aTabs - bTabs);
  const spaces = Math.abs(aSpaces - bSpaces);
  if (tabs !== 0) {
    return spaces % tabs === 0 ? { diff: spaces / tabs, alignment: false } : none;
  }
  // "const a = 1,\n      b = 2;" is alignment, not an indentation level.
  const alignment =
    spaces > 0 &&
    bSpaces - 1 >= 0 &&
    bSpaces - 1 < a.length &&
    bSpaces < b.length &&
    b.charCodeAt(bSpaces) !== SPACE &&
    a.charCodeAt(bSpaces - 1) === SPACE &&
    a.charCodeAt(a.length - 1) === COMMA;
  return { diff: spaces, alignment };
}

export function guessIndentation(text: string, defaults: Indentation): Indentation {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/, MAX_LINES);
  let withTabs = 0;
  let withSpaces = 0;
  let previous = '';
  let previousIndent = 0;
  const scores = new Array<number>(MAX_TAB_SIZE_GUESS + 1).fill(0);

  for (const line of lines) {
    let indent = 0;
    let tabs = 0;
    while (indent < line.length) {
      const code = line.charCodeAt(indent);
      if (code !== SPACE && code !== TAB) break;
      if (code === TAB) tabs += 1;
      indent += 1;
    }
    if (indent === line.length) continue; // blank

    if (tabs > 0) withTabs += 1;
    else if (indent > 1) withSpaces += 1;

    const { diff, alignment } = spacesDiff(previous, previousIndent, line, indent);
    if (alignment && !(defaults.insertSpaces && defaults.tabSize === diff)) continue;
    if (diff <= MAX_TAB_SIZE_GUESS) scores[diff] += 1;
    previous = line;
    previousIndent = indent;
  }

  const insertSpaces =
    withTabs !== withSpaces ? withTabs < withSpaces : defaults.insertSpaces;
  if (!insertSpaces) return { tabSize: defaults.tabSize, insertSpaces };

  let tabSize = defaults.tabSize;
  let best = 0;
  for (const guess of TAB_SIZE_GUESSES) {
    if (scores[guess] > best) {
      best = scores[guess];
      tabSize = guess;
    }
  }
  // VS Code prefers 2 when it is nearly as frequent as 4.
  if (tabSize === 4 && scores[4] > 0 && scores[2] > 0 && scores[2] >= (scores[4] * 2) / 3) {
    tabSize = 2;
  }
  return { tabSize, insertSpaces };
}
