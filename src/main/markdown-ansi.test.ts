import { describe, it, expect } from 'vitest'
import { makePainter } from './tui'
import { renderMarkdownAnsi, splitFinalizedBlocks, MarkdownStream } from './markdown-ansi'

const paint = makePainter(false)
const render = (src: string, width = 0): string => renderMarkdownAnsi(src, { paint, width })

describe('renderMarkdownAnsi', () => {
  it('renders headings, keeping the # markers', () => {
    expect(render('# Title')).toContain('# Title')
  })

  it('renders inline emphasis and code without the markdown punctuation', () => {
    const out = render('a **bold** and `code` and *em* word')
    expect(out).toContain('bold')
    expect(out).toContain('code')
    expect(out).toContain('em')
    expect(out).not.toContain('**')
    expect(out).not.toContain('`')
  })

  it('separates top-level blocks with a blank line, keeping list items tight', () => {
    const out = render('```ts\nconst x = 1\n```\n> a quote\n\n## Next\n- one\n- two')
    expect(out.split('\n')).toEqual(['┌ ts', '│ const x = 1', '', '│ a quote', '', '## Next', '', '• one', '• two'])
  })

  it('renders a bulleted list with bullets', () => {
    const out = render('- one\n- two')
    expect(out).toContain('• one')
    expect(out).toContain('• two')
  })

  it('renders GFM task items with their box after the bullet', () => {
    const out = render('- [ ] write it\n- [x] test it')
    expect(out).toContain('• [ ] write it')
    expect(out).toContain('• [x] test it')
    const colored = renderMarkdownAnsi('- [x] done', { paint: makePainter(true), width: 0 })
    expect(colored).toContain('\x1b[32m[x]')
  })

  it('wraps a task item under its text, past the box', () => {
    const out = render('- [ ] alpha beta gamma delta', 14)
    expect(out.split('\n')).toEqual(['• [ ] alpha', '      beta', '      gamma', '      delta'])
  })

  it('renders an ordered list with numbers', () => {
    const out = render('1. first\n2. second')
    expect(out).toContain('1. first')
    expect(out).toContain('2. second')
  })

  it('renders a fenced code block with a gutter and no fence lines', () => {
    const out = render('```ts\nconst x = 1\n```')
    expect(out).toContain('const x = 1')
    expect(out).not.toContain('```')
    expect(out).toContain('│ ') // gutter
  })

  it('renders a blockquote with a gutter', () => {
    expect(render('> quoted')).toContain('│ quoted')
  })

  it('renders a link as text plus its url', () => {
    const out = render('[docs](https://example.com)')
    expect(out).toContain('docs')
    expect(out).toContain('(https://example.com)')
  })

  it('renders a table with aligned columns', () => {
    const out = render('| a | b |\n| - | - |\n| 1 | 2 |')
    expect(out).toContain('a')
    expect(out).toContain('b')
    expect(out).toContain('1')
    expect(out).toContain('2')
  })

  // A link or colour cut across two lines of a cell ran on over the cell beside it.
  it('closes a link and colour at the end of each wrapped cell line and reopens them', () => {
    const ESC = '\x1b'
    const out = renderMarkdownAnsi(
      '| File | Purpose |\n| - | - |\n| `src/main/agent/a/very/long/path/to/tools.ts` | the tool implementations |',
      { paint: makePainter(true), width: 50, links: { href: () => null, path: (p) => `file:///repo/${p}` } }
    )
    const lines = out.split('\n')
    const opens = (l: string): number => (l.match(new RegExp(`${ESC}\\]8;;[^${ESC}]+${ESC}\\\\`, 'g')) ?? []).length
    const closes = (l: string): number => l.split(`${ESC}]8;;${ESC}\\`).length - 1
    const linked = lines.filter((l) => opens(l) > 0)
    expect(linked.length).toBeGreaterThan(1) // the path did wrap
    for (const l of lines) expect(opens(l)).toBe(closes(l))
    // The neighbouring cell's text sits outside the link.
    const first = linked[0]
    const close = first.indexOf(`${ESC}]8;;${ESC}\\`)
    expect(first.indexOf('the tool')).toBeGreaterThan(close)
  })

  it('keeps wrapped list items inside the width, indent included', () => {
    const long = 'another nested bullet with a very long line that should wrap inside the column'
    for (const src of [`- ${long}`, `1. ${long}`, `- top\n  - ${long}`, `1. top\n2. second\n   - ${long}`]) {
      const lines = render(src, 30).split('\n')
      expect(lines.every((l) => l.length <= 30)).toBe(true)
      // No word is split across lines: every word of the item survives intact.
      for (const word of long.split(' ')) expect(lines.some((l) => l.includes(word))).toBe(true)
    }
  })

  it('wraps paragraphs at the given width', () => {
    const out = render('the quick brown fox jumps', 9)
    expect(out.split('\n').every((l) => l.length <= 9)).toBe(true)
  })

  it('uses an injected highlighter for code blocks when provided', () => {
    const out = renderMarkdownAnsi('```ts\ncode\n```', {
      paint,
      highlight: (lang, code) => `[${lang}]${code.trim().toUpperCase()}`
    })
    expect(out).toContain('[ts]CODE')
  })
})

describe('splitFinalizedBlocks', () => {
  it('finalizes blocks up to the last blank line', () => {
    const { complete, rest } = splitFinalizedBlocks('para one\n\npara two')
    expect(complete).toBe('para one')
    expect(rest).toBe('para two')
  })

  it('keeps everything buffered when no blank line yet', () => {
    const { complete, rest } = splitFinalizedBlocks('still typing a paragraph')
    expect(complete).toBe('')
    expect(rest).toBe('still typing a paragraph')
  })

  it('does not split inside an open code fence', () => {
    // The blank line is inside the fence, so nothing is finalized yet.
    const { complete } = splitFinalizedBlocks('```\ncode\n\nmore code')
    expect(complete).toBe('')
  })

  it('finalizes a closed fence followed by a blank line', () => {
    const { complete, rest } = splitFinalizedBlocks('```\ncode\n```\n\nnext')
    expect(complete).toContain('```')
    expect(rest).toBe('next')
  })

  it('does not close a ``` fence on an inner ~~~ line', () => {
    // The ~~~ is content inside the ``` block (different fence char), so the following
    // blank line must NOT split the buffer mid-code-block.
    const { complete } = splitFinalizedBlocks('```\ncode\n~~~\n\nstill code')
    expect(complete).toBe('')
  })
})

describe('MarkdownStream', () => {
  it('keeps the reply\'s blank lines between streamed blocks, with none before the first', () => {
    const s = new MarkdownStream({ paint, width: 0 })
    const out = s.push('```\ncode\n```\n\n') + s.push('> quote\n\n') + s.flush() + s.push('tail') + s.flush()
    expect(out).toBe('│ code\n\n│ quote\n\ntail\n')
  })

  it('emits finalized blocks on push and the remainder on flush', () => {
    const s = new MarkdownStream({ paint, width: 0 })
    // No blank line yet → nothing emitted.
    expect(s.push('# Heading\n')).toBe('')
    // A blank line finalizes the heading block.
    const emitted = s.push('\nnext paragraph')
    expect(emitted).toContain('# Heading')
    expect(emitted).not.toContain('next paragraph')
    // flush renders the trailing incomplete block.
    expect(s.flush()).toContain('next paragraph')
    expect(s.empty).toBe(true)
  })

  it('does not emit an unclosed code fence until it closes', () => {
    const s = new MarkdownStream({ paint, width: 0 })
    expect(s.push('```ts\nconst x = 1\n')).toBe('') // fence still open
    const out = s.flush()
    expect(out).toContain('const x = 1')
  })

  // A reply is the model's text: an escape in it could move the cursor, rewrite the
  // transcript above or write the clipboard. Only the renderer's own colour survives;
  // every other control character is shown as a <U+XXXX> code, so none is hidden.
  it('shows the control characters a reply carries as codes, keeping its lines and tabs', () => {
    const s = new MarkdownStream({ paint: makePainter(true), width: 0 })
    const out =
      s.push('Done\x1b]52;c;ZXZpbA==\x07.\r\n\n') + s.push('```\n\tcode\x1b[2J\n```\n\n') + s.push('**b**\x9b') + s.flush()
    // Nothing but colour: no other escape, and no other control character.
    // eslint-disable-next-line no-control-regex -- asserting no control characters survive
    expect(out).not.toMatch(/\x1b\[(?![0-9;]*m)|\x1b\]|[\x00-\x08\x0b-\x1a\x1c-\x1f\x7f-\x9f]/)
    expect(out).toContain('Done<U+001B>]52;c;ZXZpbA==<U+0007>.')
    expect(out).toContain('\tcode<U+001B>[2J')
    expect(out).toContain('\x1b[1m') // the bold it renders
    expect(renderMarkdownAnsi('a\x1b[2Kb\rc', { paint, width: 0 })).toBe('a<U+001B>[2Kb<U+000D>c')
  })
})

describe('MarkdownStream chunking', () => {
  // The stream keeps its boundary scan between pushes; how a reply is cut into deltas
  // must never change what it prints. `Reference` is the stream as it was before the
  // scan was kept: it re-splits the whole buffer on every push.
  class Reference {
    private buf = ''
    private printed = false
    push(delta: string): string {
      this.buf += delta
      const { complete, rest } = splitFinalizedBlocks(this.buf)
      if (!complete.trim()) {
        this.buf = rest.length < this.buf.length ? rest : this.buf
        return ''
      }
      this.buf = rest
      return this.emit(complete)
    }
    flush(): string {
      const out = this.buf.trim() ? this.emit(this.buf) : ''
      this.buf = ''
      return out
    }
    private emit(src: string): string {
      const out = `${this.printed ? '\n' : ''}${renderMarkdownAnsi(src, { paint, width: 40 })}\n`
      this.printed = true
      return out
    }
  }

  const samples = [
    '# Title\n\nSome *prose* with `code` and a [link](https://example.com).\nSecond line.\n\n',
    '```ts\nconst a = 1\n\nconst b = 2\n```\n\nAfter the fence.\n',
    '- one\n- two\n  - nested\n\n1. first\n2. second\n\n> quoted\n> more\n\n',
    '| a | b |\n|---|--:|\n| 1 | 22 |\n| 333 | 4 |\n\nTrailing paragraph',
    '````md\n```\ninner\n```\n\nstill inside\n````\n\n~~~\ntilde\n```\n\nstill tilde\n~~~\n\ndone\n',
    '\n\n  \nleading blanks\n\n\n\nmany blanks\n   \n\n',
    'line one\r\n\r\nline two\r\n```\r\ncode\r\n\r\n```\r\n\r\nend'
  ]
  const all = samples.join('\n')

  /** A small seeded PRNG (mulberry32), so a failure reproduces. */
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  const chunk = (text: string, next: () => number): string[] => {
    const out: string[] = []
    for (let i = 0; i < text.length; ) {
      const n = next() < 0.2 ? 1 : 1 + Math.floor(next() * 12)
      out.push(text.slice(i, i + n))
      i += n
    }
    return out
  }

  it.each([...samples.map((s, i) => [`sample ${i}`, s]), ['all samples', all]])(
    '%s prints the same however it is chunked',
    (_name, text) => {
      const whole = new MarkdownStream({ paint, width: 40 })
      const expected = whole.push(text) + whole.flush()
      for (let seed = 1; seed <= 60; seed++) {
        const next = rng(seed)
        const s = new MarkdownStream({ paint, width: 40 })
        const ref = new Reference()
        let got = ''
        for (const piece of chunk(text, next)) {
          const out = s.push(piece)
          // Each push prints what the full re-split printed, not just the same total.
          expect(out).toBe(ref.push(piece))
          got += out
        }
        const tail = s.flush()
        expect(tail).toBe(ref.flush())
        got += tail
        expect(got).toBe(expected)
        expect(s.empty).toBe(true)
      }
    }
  )

  it('starts clean after a flush or a discard', () => {
    const s = new MarkdownStream({ paint, width: 0 })
    s.push('```\nopen fence\n')
    s.discard()
    // The discarded fence must not swallow the next reply's blank line.
    expect(s.push('para\n\nnext')).toContain('para')
    s.flush()
    s.push('~~~\nanother open fence\n')
    s.flush()
    expect(s.push('again\n\n')).toContain('again')
  })
})

describe('visual blocks in the terminal', () => {
  const paint = (s: string): string => s
  it('adds a hint under diagram and interactive visual blocks', () => {
    expect(renderMarkdownAnsi('```mermaid\nflowchart LR\n```', { paint })).toContain(
      '↳ diagram: open this chat in the Houston app to see it drawn'
    )
    expect(renderMarkdownAnsi('```svg\n<svg/>\n```', { paint })).toContain('↳ diagram')
    expect(renderMarkdownAnsi('```html visual\n<p>x</p>\n```', { paint })).toContain('↳ interactive visual')
  })

  it('leaves ordinary code, and plain html, without a hint', () => {
    expect(renderMarkdownAnsi('```ts\nconst x = 1\n```', { paint })).not.toContain('↳')
    expect(renderMarkdownAnsi('```html\n<p>x</p>\n```', { paint })).not.toContain('↳')
  })
})

describe('renderMarkdownAnsi on hostile nesting', () => {
  it.each([
    ['nested bullets', '- '.repeat(5000) + 'x'],
    ['nested quotes', '>'.repeat(8000) + ' x'],
    ['nested ordered items', '1. '.repeat(5000) + 'x']
  ])(
    'renders %s without throwing',
    (_label, src) => {
      expect(() => render(src)).not.toThrow()
      expect(() => render(src, 80)).not.toThrow()
      expect(render(src)).toContain('x')
    },
    // Not a speed test: a stalled CI runner once took 6 s here, past the default 5 s limit.
    30_000
  )
})
