import http from 'node:http'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './launch'
import { startMockProvider, useMockProvider } from './mock-provider'

const MODEL = 'e2e-model'
/** The page's background, so a blank (white) capture can't pass for it. */
const PAGE_RGB = { r: 0x1e, g: 0x88, b: 0xe5 }

/** A loopback dev server whose page is styled by a stylesheet, as a real one is. */
function startPageServer(): Promise<{ url: string; close: () => void }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/styles.css') {
        res.writeHead(200, { 'content-type': 'text/css' })
        res.end('body{margin:0;background:#1e88e5;color:#fff;font:700 40px system-ui}')
        return
      }
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(
        '<!doctype html><meta charset=utf-8><link rel=stylesheet href=/styles.css><title>probe</title><body><h1>View localhost probe</h1></body>'
      )
    })
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      resolve({
        url: `http://127.0.0.1:${port}/`,
        close: () => {
          server.closeAllConnections()
          server.close()
        }
      })
    })
  })
}

/**
 * The first view_localhost capture of a run once came back as a blank white PNG while
 * a second capture of the same page was fine. Every capture the model gets, the first
 * included, must show the page.
 */
test('every view_localhost capture in a run shows the page, the first included', async () => {
  test.setTimeout(120_000)
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'houston-e2e-ws-')))
  const site = await startPageServer()
  const mock = await startMockProvider(MODEL, [
    { tool: 'view_localhost', args: { url: site.url } },
    { tool: 'view_localhost', args: { url: site.url } },
    { text: 'Captured twice.' }
  ])
  // The mock keychain keeps a local macOS run from stopping at a keychain prompt.
  const { app, close } = await launchApp({ switches: ['--use-mock-keychain'] })

  try {
    const page = await app.firstWindow()
    await expect(page.locator('.app')).toBeVisible()
    await useMockProvider(page, { baseUrl: mock.baseUrl, model: MODEL, workspace })
    // Let the captures run back to back with no approval prompt between them.
    await page.evaluate(async () => {
      type Api = { getSettings(): Promise<Record<string, unknown>>; saveSettings(s: unknown): Promise<unknown> }
      const api = (globalThis as unknown as { api: Api }).api
      const s = await api.getSettings()
      s.approvalPolicy = 'full-auto'
      s.permissionRules = [{ action: 'allow', tool: 'view_localhost', match: '*' }]
      await api.saveSettings(s)
    })
    await page.reload()
    await expect(page.locator('.app')).toBeVisible()

    const composer = page.locator('textarea.composer__input')
    await expect(composer).toBeEnabled()
    await composer.fill('Look at the page twice.')
    await composer.press('Enter')
    await expect(page.getByText('Captured twice.')).toBeVisible({ timeout: 60_000 })

    expect(mock.images, 'one screenshot per capture').toHaveLength(2)
    // Decode each PNG in the app's own runtime and read its center pixel.
    const centers = await app.evaluate(({ nativeImage }, urls) => {
      return urls.map((u) => {
        const img = nativeImage.createFromDataURL(u)
        const { width, height } = img.getSize()
        const bmp = img.toBitmap()
        const at = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4
        // toBitmap is BGRA.
        return { r: bmp[at + 2], g: bmp[at + 1], b: bmp[at] }
      })
    }, mock.images)
    for (const [i, c] of centers.entries()) {
      expect(c, `capture ${i + 1} shows the page, not a blank surface`).toEqual(PAGE_RGB)
    }
  } finally {
    await close()
    await mock.close()
    site.close()
    rmSync(workspace, { recursive: true, force: true })
  }
})
