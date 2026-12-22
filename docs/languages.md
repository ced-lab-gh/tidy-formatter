# Languages

[Back to the README](../README.md)

Every language is formatted when you run *Format Document*, *Format Selection* or *Tidy: Preview Format (Diff)*. The list of engines and checks is in the [README](../README.md#supported-languages).

## HTML

Tidy re-indents tags, normalises attribute spacing and wraps long attribute lists as set by `tidy.wrap_attributes`.

**Templating syntax** (`{{ … }}`, `{% … %}` and `<% … %>`) is preserved **byte-for-byte**: each template tag is masked before formatting and restored afterwards. Embedded `<script>` and `<style>` bodies are **not** left alone: they are reformatted too, as set by `tidy.indent_scripts`, and the check covers them: a `<style>` body is compared as a PostCSS tree, a JavaScript `<script>` body as a syntax tree.

Two kinds of body are kept exactly as written while the rest of the page is formatted: template scripts (`text/template`, `text/x-template`, `text/x-handlebars-template`), and `<script>` or `<style>` bodies that hold `{{ }}`, `{% %}` or `<% %>` outside a string or comment.

Common inline elements stay on their line, including `font`, `nobr`, `slot`, `picture`, `tspan`, ruby annotations and components written with a capital (`<Icon>`). Add your own tag names with `tidy.inline_elements`.

Known limits: a `<script>` or `<style>` written glued between two inline items, a `<picture>` with a `<source>` glued after inline content, and an unknown lower-case tag without a hyphen glued to inline content make the format refused.

## HTML templates

Tidy can format Handlebars, Django, Jinja, Twig, Nunjucks, EJS, ERB and Liquid templates. It is off by default: turn on `tidy.templates.enable`. It is opt-in because when Tidy is the only formatter of a language and format on save is on, VS Code uses it on its own.

- Languages: `handlebars`, `django-html`, `jinja-html`, `twig`, `nunjucks`, `ejs`, `erb`, `html.erb` and `liquid`, and `jinja` files named `*.html.j2`, `*.html.jinja`, `*.html.jinja2` or `*.htm.*`. Except for Handlebars, they come from other extensions; Tidy does not define them.
- VS Code already formats Handlebars itself. To use Tidy there, run *Format Document With...* and choose *Configure Default Formatter...*.
- The HTML options apply, including the `html` section of `.soukformatrc`. Indentation follows the HTML tags: a `for` or `if` tag does not add a level.
- Template tags, template comments and blocks such as `raw`, `verbatim`, `comment`, `blocktranslate`, `capture` or `schema` come back byte for byte.
- Whole documents only, not selections. *Preview Format (Diff)*, *Show Effective Configuration*, *Use Tidy as My Formatter* and the multi-file commands do not cover templates.

Tidy only formats a template that starts with HTML markup and whose tags nest. It leaves the others as they are and says why: templates that produce YAML, CSS, JavaScript, SQL, XML or plain text; front matter; a tag opened in one branch of a condition and closed in another; partials that open a tag closed elsewhere; `<li{% if x %}>` (no space before the template tag); Jinja `#` line statements and ERB `%` lines; Markdown and preformatted helper blocks.

`tidy.html.enable` does not govern templates.

## CSS, SCSS and LESS

Collapsed rules become readable blocks. `tidy.css.brace_style`, `tidy.selector_separator_newline`, `tidy.newline_between_rules` and `tidy.space_around_combinator` control the layout. If js-beautify's result fails the check, Tidy tries Prettier's PostCSS printer once, and writes only a result that passes.

## Vue single-file components

Tidy formats the `<template>`, `<style>` and `<script>` blocks of a `.vue` file, each one checked before anything is written. Scripts (`<script>` and `<script setup>`, with `lang` absent, `js`, `ts`, `jsx` or `tsx`) are formatted like the matching file and start in column 0. Set `tidy.vue.formatScript` to `false` to leave scripts untouched. Scripts with a `src` attribute or another `lang`, custom blocks, and everything between blocks are kept byte for byte. Templates in another language (such as Pug) and styles Tidy cannot verify (such as Stylus) leave the whole file unchanged.

The `vue` language comes from your Vue extension (for example Volar): without one, VS Code does not open `.vue` files with Tidy.

Limits:

- The template is checked the way Vue compiles it with `whitespace: 'condense'`. A reformat that would change what Vue renders leaves the whole `<template>` block as written and still formats the other blocks. A template that HTML parsing has to repair, or that uses `<Html>`, `<Head>` or `<Body>` components, is also left as written.
- If your build sets `compilerOptions.whitespace: 'preserve'`, the check does not protect the template: turn Tidy off for those files (`tidy.vue.enable`, or `<!-- tidy-ignore-file -->` at the top).
- A block that does not parse, or whose result fails the check, is kept as it is.
- `tabWidth` and `useTabs` from `.prettierrc` are not applied to `.vue` files.
- *Format Selection* is not available for `.vue`.

## JavaScript and TypeScript

JavaScript is formatted by js-beautify, TypeScript by Prettier. A `.js` file that contains JSX is sent to Prettier. Quoted object keys keep their quotes. The syntax tree is compared before and after, so optional chaining (`?.`), nullish coalescing (`??`) and BigInt literals (`1n`) are preserved.

## JSX and TSX

Formatted by Prettier, then checked by the syntax tree compare and the JSX tag-boundary check.

## JSON and JSONC

Tidy re-indents them and keeps JSONC comments. The parsed value is compared before and after. JSON has its own size cap, `tidy.json.maxFileSizeKB`, so large files such as `package-lock.json` are not skipped by the general cap.

## Format Selection

*Format Selection* keeps the indentation of the block the selection sits in. In CSS, SCSS, LESS, HTML and JavaScript without JSX, that base indentation is applied in whole indent levels.

If the selection covers code protected by a `// prettier-ignore` comment outside it, Tidy extends the selection to that comment. It writes nothing if the extended selection cannot be formatted or would change code outside what you selected.

In a `.js` file that contains JSX, the selection must be something Prettier can read on its own (whole statements). A fragment such as a single object property is refused.

## Before and after

These are inputs from the [`samples/`](../samples) folder, run through *Format Document* at the default tab size of 4.

```css
/* before, samples/messy.css */
.card{display:flex;padding:8px;color:red}
   #main   >   .item:nth-child(2n){margin:calc(100% - 20px);background:blue}
a:hover{text-decoration:underline}    .footer    {   gap : 12px  }
```

```css
/* after, at the default tab size of 4 */
.card {
    display: flex;
    padding: 8px;
    color: red
}

#main>.item:nth-child(2n) {
    margin: calc(100% - 20px);
    background: blue
}

a:hover {
    text-decoration: underline
}

.footer {
    gap: 12px
}
```

```tsx
// before, samples/messy.tsx
import {useState,useEffect} from "react"
type Props={title:string,count?:number}
export function Widget({title,count=0}:Props){
const [n,setN]=useState(count);useEffect(()=>{console.log(n?.toString()??"none")},[n])
return <div className="card"   onClick={()=>setN(n+1)}><h1>{title}</h1><span>{n}</span></div>
}
```

```tsx
// after
import { useState, useEffect } from "react";
type Props = { title: string; count?: number };
export function Widget({ title, count = 0 }: Props) {
    const [n, setN] = useState(count);
    useEffect(() => {
        console.log(n?.toString() ?? "none");
    }, [n]);
    return (
        <div className="card" onClick={() => setN(n + 1)}>
            <h1>{title}</h1>
            <span>{n}</span>
        </div>
    );
}
```
