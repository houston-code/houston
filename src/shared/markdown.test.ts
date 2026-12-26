import { describe, expect, it } from 'vitest'
import { MAX_BLOCK_NESTING, parseInline, parseMarkdown, safeHref, type Block, type Inline } from './markdown'

/** Collapse an inline tree to a compact string for readable assertions. */
function inlineStr(nodes: Inline[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case 'text':
          return n.value
        case 'code':
          return `\`${n.value}\``
        case 'strong':
          return `**${inlineStr(n.children)}**`
        case 'em':
          return `*${inlineStr(n.children)}*`
        case 'del':
          return `~~${inlineStr(n.children)}~~`
        case 'link':
          return `[${inlineStr(n.children)}](${n.href})`
        case 'br':
          return '\\n'
      }
    })
    .join('')
}

describe('parseInline', () => {
  it('renders plain text unchanged', () => {
    expect(inlineStr(parseInline('hello world'))).toBe('hello world')
  })

  it('parses bold and italic', () => {
    expect(inlineStr(parseInline('**bold** and *italic*'))).toBe('**bold** and *italic*')
    expect(inlineStr(parseInline('__bold__ and _italic_'))).toBe('**bold** and *italic*')
  })

  it('parses bold-italic combos', () => {
    const nodes = parseInline('***wow***')
    expect(nodes).toEqual([
      { type: 'strong', children: [{ type: 'em', children: [{ type: 'text', value: 'wow' }] }] }
    ])
  })

  it('parses strikethrough', () => {
    expect(inlineStr(parseInline('~~gone~~'))).toBe('~~gone~~')
  })

  it('does not treat intra-word underscores as emphasis', () => {
    expect(inlineStr(parseInline('some_var_name here'))).toBe('some_var_name here')
  })

  it('does not open emphasis across a space', () => {
    expect(inlineStr(parseInline('a * b * c'))).toBe('a * b * c')
  })

  it('parses inline code and leaves its contents literal', () => {
    const nodes = parseInline('use `npm **run** test` now')
    expect(nodes[1]).toEqual({ type: 'code', value: 'npm **run** test' })
  })

  it('does not parse emphasis inside code spans', () => {
    expect(inlineStr(parseInline('`*not italic*`'))).toBe('`*not italic*`')
  })

  it('parses links', () => {
    const nodes = parseInline('see [the docs](https://example.com/x)')
    expect(nodes.find((n) => n.type === 'link')).toEqual({
      type: 'link',
      href: 'https://example.com/x',
      children: [{ type: 'text', value: 'the docs' }]
    })
  })

  it('parses emphasis inside link text', () => {
    expect(inlineStr(parseInline('[**bold link**](https://a.com)'))).toBe('[**bold link**](https://a.com)')
  })

  it('linkifies bare and angle-bracket urls', () => {
    expect(inlineStr(parseInline('go to https://x.com.'))).toBe('go to [https://x.com](https://x.com).')
    expect(inlineStr(parseInline('go to <https://x.com>'))).toBe('go to [https://x.com](https://x.com)')
  })

  it('honors backslash escapes', () => {
    expect(inlineStr(parseInline('not \\*italic\\*'))).toBe('not *italic*')
  })

  it('keeps a balanced closing paren but strips unmatched ones in linear time', () => {
    // A matched paren is part of the URL (wiki-link style).
    expect(inlineStr(parseInline('http://x.com/foo_(bar)'))).toBe(
      '[http://x.com/foo_(bar)](http://x.com/foo_(bar))'
    )
    // A long run of unmatched trailing ')' is stripped without the old O(n^2) scan —
    // under the quadratic version this input froze for ~a minute (test would time out).
    const out = inlineStr(parseInline('http://a.com' + ')'.repeat(100_000)))
    expect(out.startsWith('[http://a.com](http://a.com)')).toBe(true)
  })

  it('keeps a code span with double backticks containing a backtick', () => {
    expect(parseInline('`` a`b ``')[0]).toEqual({ type: 'code', value: 'a`b' })
  })
})

describe('parseMarkdown blocks', () => {
  it('parses headings at each level', () => {
    const blocks = parseMarkdown('# H1\n## H2\n###### H6')
    expect(blocks.map((b) => (b.type === 'heading' ? b.level : null))).toEqual([1, 2, 6])
  })

  it('parses a paragraph and joins soft-wrapped lines', () => {
    const blocks = parseMarkdown('one two\nthree four')
    expect(blocks).toHaveLength(1)
    expect(blocks[0].type).toBe('paragraph')
    expect(inlineStr((blocks[0] as Extract<Block, { type: 'paragraph' }>).children)).toBe(
      'one two three four'
    )
  })

  it('separates paragraphs on a blank line', () => {
    const blocks = parseMarkdown('first\n\nsecond')
    expect(blocks).toHaveLength(2)
    expect(blocks.every((b) => b.type === 'paragraph')).toBe(true)
  })

  it('parses a fenced code block with a language and preserves contents verbatim', () => {
    const blocks = parseMarkdown('```ts\nconst x = 1\n# not a heading\n```')
    expect(blocks[0]).toEqual({ type: 'code', lang: 'ts', value: 'const x = 1\n# not a heading', info: 'ts', closed: true })
  })

  it('keeps the whole info string and marks the fence closed', () => {
    const [b] = parseMarkdown('```html  visual \n<p>x</p>\n```')
    expect(b).toMatchObject({ type: 'code', lang: 'html', info: 'html  visual', closed: true })
    const [t] = parseMarkdown('~~~mermaid\nflowchart LR\n~~~')
    expect(t).toMatchObject({ lang: 'mermaid', closed: true })
  })

  it('treats a shorter inner fence as content, so a nested block stays open until its own fence', () => {
    const [b] = parseMarkdown('````md\n```svg\n<svg/>\n```\n````')
    expect(b).toMatchObject({ lang: 'md', closed: true, value: '```svg\n<svg/>\n```' })
  })

  it('parses an unfinished fence to end of input', () => {
    const blocks = parseMarkdown('```\nstill code')
    expect(blocks[0]).toEqual({ type: 'code', lang: '', value: 'still code', info: '', closed: false })
  })

  it('parses an unordered list', () => {
    const blocks = parseMarkdown('- a\n- b\n- c')
    expect(blocks[0].type).toBe('list')
    const list = blocks[0] as Extract<Block, { type: 'list' }>
    expect(list.ordered).toBe(false)
    expect(list.items).toHaveLength(3)
  })

  it('parses GFM task items, dropping the box from the text', () => {
    const list = parseMarkdown('- [ ] write it\n- [x] test it\n- [X] ship it\n- plain')[0] as Extract<
      Block,
      { type: 'list' }
    >
    expect(list.items.map((i) => i.checked)).toEqual([false, true, true, undefined])
    expect(list.items[0].blocks).toEqual([{ type: 'paragraph', children: [{ type: 'text', value: 'write it' }] }])
  })

  it('reads task boxes in ordered and nested lists', () => {
    const list = parseMarkdown('1. [x] first\n   - [ ] sub').at(0) as Extract<Block, { type: 'list' }>
    expect(list.items[0].checked).toBe(true)
    const nested = list.items[0].blocks[1] as Extract<Block, { type: 'list' }>
    expect(nested.items[0].checked).toBe(false)
  })

  it('leaves bracket text that is not a task box alone', () => {
    for (const src of ['- [link](https://x.dev)', '- [ ]', '- [x]no-space', '- [y] maybe']) {
      const list = parseMarkdown(src)[0] as Extract<Block, { type: 'list' }>
      expect(list.items[0].checked, src).toBeUndefined()
    }
  })

  it('parses an ordered list with a custom start', () => {
    const blocks = parseMarkdown('3. third\n4. fourth')
    const list = blocks[0] as Extract<Block, { type: 'list' }>
    expect(list.ordered).toBe(true)
    expect(list.start).toBe(3)
    expect(list.items).toHaveLength(2)
  })

  it('parses nested lists', () => {
    const blocks = parseMarkdown('- top\n  - nested a\n  - nested b\n- top2')
    const list = blocks[0] as Extract<Block, { type: 'list' }>
    expect(list.items).toHaveLength(2)
    const nested = list.items[0].blocks.find((b) => b.type === 'list')
    expect(nested).toBeDefined()
    expect((nested as Extract<Block, { type: 'list' }>).items).toHaveLength(2)
  })

  it('slices ordered-list nested content at the delimiter-aware column', () => {
    // The fenced block sits at the content column of "1. " (column 3). The old indent
    // (marker digits + 1, missing the "." delimiter) sliced one column short, leaving a
    // spurious leading space on every code line.
    const blocks = parseMarkdown('1. Run this:\n\n   ```\n   npm test\n   ```')
    const list = blocks[0] as Extract<Block, { type: 'list' }>
    const code = list.items[0].blocks.find((b) => b.type === 'code') as
      | Extract<Block, { type: 'code' }>
      | undefined
    expect(code?.value).toBe('npm test')
  })

  it('parses a blockquote with nested markdown', () => {
    const blocks = parseMarkdown('> quoted **bold**\n> more')
    expect(blocks[0].type).toBe('blockquote')
    const inner = (blocks[0] as Extract<Block, { type: 'blockquote' }>).children
    expect(inner[0].type).toBe('paragraph')
  })

  it('parses a thematic break', () => {
    expect(parseMarkdown('a\n\n---\n\nb').map((b) => b.type)).toEqual([
      'paragraph',
      'hr',
      'paragraph'
    ])
  })

  it('parses a GFM table with alignment', () => {
    const md = '| Name | Age |\n| :--- | ---: |\n| Bob | 9 |\n| Sue | 12 |'
    const blocks = parseMarkdown(md)
    expect(blocks[0].type).toBe('table')
    const table = blocks[0] as Extract<Block, { type: 'table' }>
    expect(table.align).toEqual(['left', 'right'])
    expect(table.header).toHaveLength(2)
    expect(table.rows).toHaveLength(2)
    expect(inlineStr(table.rows[0][0])).toBe('Bob')
  })

  it('keeps a pipe line without a delimiter row as a paragraph', () => {
    const blocks = parseMarkdown('a | b | c')
    expect(blocks[0].type).toBe('paragraph')
  })

  it('handles a realistic mixed document', () => {
    const md = [
      '# Title',
      '',
      'Intro with `code` and **bold**.',
      '',
      '- one',
      '- two',
      '',
      '```js',
      'foo()',
      '```'
    ].join('\n')
    const types = parseMarkdown(md).map((b) => b.type)
    expect(types).toEqual(['heading', 'paragraph', 'list', 'code'])
  })
})

describe('safeHref', () => {
  it('allows http, https and mailto', () => {
    expect(safeHref('https://x.com')).toBe('https://x.com')
    expect(safeHref('http://x.com')).toBe('http://x.com')
    expect(safeHref('mailto:a@b.com')).toBe('mailto:a@b.com')
  })

  it('rejects javascript, data, file and protocol-relative urls', () => {
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('data:text/html,evil')).toBeNull()
    expect(safeHref('file:///etc/passwd')).toBeNull()
    expect(safeHref('//evil.com')).toBeNull()
    expect(safeHref('docs/readme.md')).toBeNull()
  })

  it('allows in-document anchors', () => {
    expect(safeHref('#section')).toBe('#section')
  })
})

describe('parser is bounded on adversarial input (no O(n^2) freeze)', () => {
  // The inline scanners (links, code, emphasis, autolinks) scan forward to find a
  // close; thousands of unclosed constructs used to compound to O(n^2) and freeze
  // the renderer. A shared scan budget caps the work to O(n).
  const fast = (label: string, src: string): void => {
    const t0 = performance.now()
    const blocks = parseMarkdown(src)
    const ms = performance.now() - t0
    expect(Array.isArray(blocks)).toBe(true)
    // Generous bound: the fixed parser does this in ~30ms; the quadratic version
    // would take many seconds at this size.
    expect(ms, `${label} took ${ms.toFixed(0)}ms`).toBeLessThan(2000)
  }

  it('handles a flood of unclosed links quickly', () => {
    fast('unclosed-links', '[a]('.repeat(80_000))
  })
  it('handles a flood of unclosed angle brackets quickly', () => {
    fast('angle-brackets', '<'.repeat(300_000))
  })
  it('handles a flood of emphasis delimiters quickly', () => {
    fast('emphasis', '*_~'.repeat(100_000))
  })

  it('still parses a normal link/bold/code after the budget guard', () => {
    const blocks = parseMarkdown('See [docs](https://example.com) for **bold** and `code`.')
    const para = blocks[0] as Extract<Block, { type: 'paragraph' }>
    expect(para.type).toBe('paragraph')
    const kinds = para.children.map((c) => c.type)
    expect(kinds).toContain('link')
    expect(kinds).toContain('strong')
    expect(kinds).toContain('code')
  })
})

describe('block nesting is capped (no stack overflow, linear work)', () => {
  // Each blockquote / list level recursed with no limit, so a deep enough reply threw
  // RangeError (crashing the row in the app and the turn in the TUI), and a few
  // thousand nested quote lines took seconds, redone on every streamed delta.
  const time = (src: string): { blocks: Block[]; ms: number } => {
    const t0 = performance.now()
    const blocks = parseMarkdown(src)
    return { blocks, ms: performance.now() - t0 }
  }

  /** How deep the tree goes through blockquotes and list items. */
  const depthOf = (blocks: Block[]): number => {
    let max = 0
    for (const b of blocks) {
      if (b.type === 'blockquote') max = Math.max(max, 1 + depthOf(b.children))
      if (b.type === 'list') for (const it of b.items) max = Math.max(max, 1 + depthOf(it.blocks))
    }
    return max
  }

  it.each([
    ['one line of nested bullets', '- '.repeat(1954) + 'x'],
    ['ten thousand nested bullets', '- '.repeat(10_000) + 'x'],
    ['nested ordered items', '1. '.repeat(5000) + 'x'],
    ['one line of nested quote markers', '>'.repeat(6122) + ' x'],
    ['alternating quotes and bullets', '> - '.repeat(5000) + 'x']
  ])('%s parses without throwing, quickly, and no deeper than the cap', (_label, src) => {
    // The fastest of five runs: a busy machine only ever adds time, so one stall can't fail it.
    const runs = Array.from({ length: 5 }, () => time(src))
    const { blocks } = runs[0]
    expect(Math.min(...runs.map((r) => r.ms))).toBeLessThan(100)
    expect(depthOf(blocks)).toBe(MAX_BLOCK_NESTING)
  })

  it('keeps the text past the cap as a paragraph', () => {
    const { blocks } = time('>'.repeat(MAX_BLOCK_NESTING + 3) + ' deep')
    let cur: Block = blocks[0]
    for (let d = 0; d < MAX_BLOCK_NESTING; d++) {
      expect(cur.type).toBe('blockquote')
      cur = (cur as Extract<Block, { type: 'blockquote' }>).children[0]
    }
    expect(cur).toEqual({ type: 'paragraph', children: [{ type: 'text', value: '>>> deep' }] })
  })

  /**
   * Parse time of `nested` over that of `flat`, an input of the same size and line
   * lengths with no markers. A ratio, not a wall-clock bound, so a slow CI runner slows
   * both sides alike. The two sides take turns and each keeps its fastest of five runs:
   * noise only ever adds time, so a busy spell cannot land on one side's result alone.
   */
  const costOverFlat = (nested: string, flat: string): number => {
    expect(flat.length).toBe(nested.length)
    // Warm the JIT before timing either side.
    time(flat)
    time(nested)
    let nestedMs = Infinity
    let flatMs = Infinity
    for (let i = 0; i < 5; i++) {
      flatMs = Math.min(flatMs, time(flat).ms)
      nestedMs = Math.min(nestedMs, time(nested).ms)
    }
    return nestedMs / Math.max(flatMs, 1)
  }

  // The ratio is the assertion. This only stops a slow runner, or one collecting
  // coverage, from hitting the default 5 s limit across a test's twelve parses.
  const RATIO_TEST_TIMEOUT_MS = 30_000

  it(
    'stays linear on a thousand increasingly nested quote lines (500 KB)',
    () => {
      const lines = (marker: string): string =>
        Array.from({ length: 1000 }, (_, i) => marker.repeat(i + 1) + ' x').join('\n')
      // About 1.1x the flat text; without the nesting cap it was about 5x.
      const ratio = costOverFlat(lines('>'), lines('a'))
      expect(ratio, `nested quotes took ${ratio.toFixed(1)}x as long as flat text`).toBeLessThan(2.5)
    },
    RATIO_TEST_TIMEOUT_MS
  )

  it(
    'stays linear on deeply indented list lines',
    () => {
      const lines = (indent: string): string =>
        Array.from({ length: 700 }, (_, i) => indent.repeat(i * 2) + '- x').join('\n')
      // About 2x the flat text; without the nesting cap it was about 9x.
      const ratio = costOverFlat(lines(' '), lines('a'))
      expect(ratio, `nested lists took ${ratio.toFixed(1)}x as long as flat text`).toBeLessThan(4)
    },
    RATIO_TEST_TIMEOUT_MS
  )

  it('still nests to the cap normally', () => {
    const { blocks } = time('> > > quoted\n\n- a\n  - b\n    - c')
    expect(depthOf([blocks[0]])).toBe(3)
    expect(depthOf([blocks[1]])).toBe(3)
  })
})
