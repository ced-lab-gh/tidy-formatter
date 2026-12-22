// A line break written between two inline elements is a drawn space. The tree
// comparison drops blank text nodes, so it could not see one appear or vanish.
import assert from 'node:assert/strict';
import { htmlTreeEqual } from '../../../src/safety/guard';

const REFUSED: ReadonlyArray<[string, string, string]> = [
  ['font', '<p><span>$</span><font color="red">99</font></p>', '<p><span>$</span>\n  <font color="red">99</font>\n</p>'],
  ['slot', '<p><span>a</span><slot name="x"></slot></p>', '<p><span>a</span>\n  <slot name="x"></slot>\n</p>'],
  ['component', '<p><span>Save</span><Icon></Icon></p>', '<p><span>Save</span>\n  <Icon></Icon>\n</p>'],
  ['picture', '<p><img src="a"><picture><img src="b"></picture></p>', '<p><img src="a">\n  <picture><img src="b"></picture>\n</p>'],
  ['tspan', '<svg><text><tspan>Total:</tspan><tspan>42</tspan></text></svg>', '<svg><text><tspan>Total:</tspan>\n<tspan>42</tspan></text></svg>'],
  ['textPath', '<svg><text>a<textPath href="#p">b</textPath></text></svg>', '<svg><text>a\n<textPath href="#p">b</textPath></text></svg>'],
  ['script', '<p><span>a</span><script>x()</script><span>b</span></p>', '<p><span>a</span>\n<script>x()</script>\n<span>b</span></p>'],
  ['style', '<p><span>a</span><style>i{}</style><span>b</span></p>', '<p><span>a</span>\n<style>i{}</style>\n<span>b</span></p>'],
  ['nobr', '<p><b>a</b><nobr>b</nobr></p>', '<p><b>a</b>\n<nobr>b</nobr></p>'],
  ['dialog', '<div><b>a</b><dialog>x</dialog><b>b</b></div>', '<div><b>a</b>\n<dialog>x</dialog>\n<b>b</b></div>'],
  ['space removed', '<p><b>a</b>\n<font>b</font></p>', '<p><b>a</b><font>b</font></p>'],
  ['box with inner space', '<p>a<textarea> x</textarea></p>', '<p>a\n<textarea> x</textarea></p>'],
  ['button with inner space', '<p>a<button> x </button></p>', '<p>a\n<button> x </button></p>'],
  ['empty icon', '<p>a<i class="icon"></i>b</p>', '<p>a\n<i class="icon"></i>b</p>'],
  ['space inside empty span', '<p>a<span> </span>b</p>', '<p>a<span></span>b</p>'],
  ['wbr', '<p>a<wbr>b</p>', '<p>a\n<wbr>b</p>'],
  ['inside template', '<template><b>a</b><font>b</font></template>', '<template><b>a</b>\n<font>b</font></template>'],
  ['inline-block divs', '<div style="display:inline-block;width:50%">A</div><div style="display:inline-block;width:50%">B</div>', '<div style="display:inline-block;width:50%">A</div>\n<div style="display:inline-block;width:50%">B</div>'],
  ['inline li', '<ul><li style="display: inline">a</li><li style="DISPLAY:INLINE !important">b</li></ul>', '<ul>\n  <li style="display: inline">a</li>\n  <li style="DISPLAY:INLINE !important">b</li>\n</ul>'],
  ['inline-flex after a word', '<div>a<div style="color:red;display:inline-flex">b</div></div>', '<div>a\n  <div style="color:red;display:inline-flex">b</div>\n</div>'],
  ['foreignObject', '<svg><foreignObject><b>a</b><font>b</font></foreignObject></svg>', '<svg><foreignObject><b>a</b>\n<font>b</font></foreignObject></svg>']
];

const ACCEPTED: ReadonlyArray<[string, string, string]> = [
  ['blocks', '<div><p>a</p><p>b</p></div>', '<div>\n  <p>a</p>\n  <p>b</p>\n</div>'],
  ['reflowed words', '<p>one <b>two</b> three</p>', '<p>one\n  <b>two</b>\n  three</p>'],
  ['br', '<p>a<br><font>b</font></p>', '<p>a<br>\n  <font>b</font></p>'],
  ['box edges', '<p><button>Save</button></p>', '<p><button>\n    Save\n  </button></p>'],
  ['select options', '<select><option>a</option><option>b</option></select>', '<select>\n  <option>a</option>\n  <option>b</option>\n</select>'],
  ['svg shapes', '<svg><g><path d="M0"/><path d="M1"/></g></svg>', '<svg>\n  <g>\n    <path d="M0" />\n    <path d="M1" />\n  </g>\n</svg>'],
  ['svg text elements', '<svg><text>a</text><text>b</text></svg>', '<svg>\n  <text>a</text>\n  <text>b</text>\n</svg>'],
  ['script between blocks', '<div></div><script>x()</script><div></div>', '<div></div>\n<script>x()</script>\n<div></div>'],
  ['display block again', '<div style="display:inline;display:block">a</div><div>b</div>', '<div style="display:inline;display:block">a</div>\n<div>b</div>'],
  ['other property', '<div style="--display:inline">a</div><div>b</div>', '<div style="--display:inline">a</div>\n<div>b</div>'],
  ['comment', '<p><b>a</b><!-- c --> <b>b</b></p>', '<p><b>a</b>\n  <!-- c -->\n  <b>b</b></p>'],
  ['head', '<html><head><meta charset="utf-8"><title>t</title></head><body></body></html>', '<html>\n<head>\n  <meta charset="utf-8">\n  <title>t</title>\n</head>\n<body></body>\n</html>']
];

describe('guard : the joins between inline content', () => {
  for (const [name, input, output] of REFUSED) {
    it(`refuses a join that changed (${name})`, () => {
      assert.equal(htmlTreeEqual(input, output).equivalent, false);
    });
  }

  for (const [name, input, output] of ACCEPTED) {
    it(`accepts a layout that draws the same (${name})`, () => {
      assert.deepEqual(htmlTreeEqual(input, output), { equivalent: true });
    });
  }
});
