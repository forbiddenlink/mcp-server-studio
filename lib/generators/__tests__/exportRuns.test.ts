// @vitest-environment node
import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import type { MCPServerConfig, TransportType } from '../../types'
import { createExportBundle } from '../exportBundler'

// Installs, compiles and starts a real export, then talks to it with the MCP SDK client.
// Needs network access to the npm registry.

const run = promisify(execFile)
const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function buildConfig(transport: TransportType, httpPort: number): MCPServerConfig {
  return {
    name: 'My "Test" Server */',
    version: '1.0',
    transport,
    httpPort,
    tools: [
      {
        id: 'tool-1',
        name: 'Search Users',
        description: 'Finds "users" */ by\nquery',
        icon: 'Search',
        parameters: [
          {
            name: 'query',
            type: 'string',
            description: 'Query',
            required: true,
            pattern: '^"?\\w+',
          },
          {
            name: 'max-results',
            type: 'number',
            description: 'Limit',
            required: false,
            default: 5,
          },
          { name: 'class', type: 'object', description: 'Reserved word', required: false },
          { name: 'tags', type: 'array', description: 'Tags', required: false, uniqueItems: true },
        ],
      },
      {
        id: 'tool-2',
        name: 'Search Users',
        description: 'Same name',
        icon: 'Search',
        parameters: [],
      },
      {
        id: 'tool-3',
        name: 'Ask Model',
        description: 'Uses sampling',
        icon: 'Bot',
        parameters: [],
        sampling: { enabled: true, maxTokens: 50, temperature: 0.5, modelHint: 'fastest' },
      },
      {
        id: 'tool-4',
        name: 'Ask Form',
        description: 'Uses a form',
        icon: 'Form',
        parameters: [],
        elicitation: {
          enabled: true,
          mode: 'form',
          message: 'Confirm?',
          formFields: [
            { name: 'is-ok', type: 'boolean', description: 'OK?', required: true },
            { name: 'note', type: 'string', description: 'Note', required: false },
          ],
        },
      },
      {
        id: 'tool-5',
        name: 'Ask Url',
        description: 'Uses a URL',
        icon: 'Link',
        parameters: [],
        elicitation: { enabled: true, mode: 'url', message: 'Visit', url: 'https://example.com' },
      },
    ],
    resources: [
      {
        id: 'resource-1',
        name: 'Schema',
        description: 'The */ schema',
        uri: 'db://users/schema',
        mimeType: 'application/json',
      },
    ],
    prompts: [
      {
        id: 'prompt-1',
        name: 'Code Review',
        description: 'Review code',
        arguments: [
          { name: 'code', type: 'string', description: 'Code', required: true },
          { name: 'depth', type: 'number', description: 'Depth', required: false },
        ],
      },
    ],
  }
}

// Runs inside the exported project, so it uses the SDK version the export installs.
const CLIENT = `
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CreateMessageRequestSchema, ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js'

const [url, token] = process.argv.slice(2)
const headers = { authorization: 'Bearer ' + token }
async function connect() {
  const seen = []
  const client = new Client(
    { name: 'test', version: '1.0.0' },
    { capabilities: { sampling: {}, elicitation: { form: {}, url: {} } } }
  )
  client.setRequestHandler(CreateMessageRequestSchema, async () => {
    seen.push('sampling')
    return { model: 'm', role: 'assistant', content: { type: 'text', text: 'hi' } }
  })
  client.setRequestHandler(ElicitRequestSchema, async (r) => {
    seen.push('elicit:' + (r.params.mode ?? 'form'))
    return r.params.mode === 'url'
      ? { action: 'accept' }
      : { action: 'accept', content: { 'is-ok': true } }
  })
  await client.connect(
    url
      ? new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } })
      : new StdioClientTransport({ command: 'node', args: ['build/index.js'], stderr: 'ignore' })
  )
  return { client, seen }
}

const a = await connect()
const b = await connect()
const call = (c, name, args = {}) => c.client.callTool({ name, arguments: args })
const { tools } = await a.client.listTools()
const out = {
  tools: tools.map((t) => [t.name, t.description]),
  properties: Object.keys(tools[0].inputSchema.properties),
  search: await call(a, 'search_users', { query: 'liz', 'max-results': 3 }),
  invalid: await call(a, 'search_users', { query: '!' }),
  // The second client asks first: its requests must not reach the first client.
  form: await call(b, 'ask_form'),
  link: await call(b, 'ask_url'),
  sampling: await call(a, 'ask_model'),
  seenA: a.seen,
  seenB: b.seen,
  resource: await a.client.readResource({ uri: 'db://users/schema' }),
  prompt: await a.client.getPrompt({ name: 'code_review', arguments: { code: 'x', depth: '2' } }),
}
await a.client.close()
await b.client.close()
console.log(JSON.stringify(out))
process.exit(0)
`

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, () => {
      const address = probe.address()
      probe.close(() => resolve(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

async function waitForHealth(port: number, server: ChildProcess): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(`Server exited with ${server.exitCode}`)
    const ok = await run('curl', ['-fsS', `http://localhost:${port}/health`]).then(
      () => true,
      () => false
    )
    if (ok) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('Server did not become healthy')
}

async function postStatus(port: number, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers },
      (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      }
    )
    req.once('error', reject)
    req.end()
  })
}

async function exportAndBuild(config: MCPServerConfig): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'studio-export-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  for (const file of createExportBundle(config, 'docker').files) {
    const path = join(dir, file.name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, file.content)
  }
  await writeFile(join(dir, 'client.mjs'), CLIENT)
  const steps = [
    ['install', '--no-audit', '--no-fund', '--prefer-offline'],
    ['run', 'build'],
  ]
  for (const args of steps) {
    await run('npm', args, { cwd: dir }).catch((error) => {
      throw new Error(`npm ${args[0]} failed:\n${error.stdout}\n${error.stderr}`)
    })
  }
  return dir
}

describe('exported server', () => {
  it.each<TransportType>(['stdio', 'http'])(
    'installs, compiles, starts and answers an MCP client over %s',
    async (transport) => {
      const port = await freePort()
      const dir = await exportAndBuild(buildConfig(transport, port))
      const args = ['client.mjs']

      if (transport === 'http') {
        const server = spawn('node', ['build/index.js'], {
          cwd: dir,
          stdio: 'ignore',
          env: { ...process.env, ALLOWED_ORIGINS: 'https://ok.example', MCP_AUTH_TOKEN: 'secret' },
        })
        cleanups.push(() => {
          server.kill()
        })
        await waitForHealth(port, server)
        // Another website, and a hostname rebound to this machine, are refused
        expect(await postStatus(port, { origin: 'https://evil.example' })).toBe(403)
        expect(await postStatus(port, { host: 'evil.example' })).toBe(403)
        // The access token is required; with it, an allowed page reaches the missing-session error
        const origin = 'https://ok.example'
        expect(await postStatus(port, { origin })).toBe(401)
        expect(await postStatus(port, { origin, authorization: 'Bearer wrong' })).toBe(401)
        expect(await postStatus(port, { origin, authorization: 'Bearer secret' })).toBe(400)
        // Open to other machines without a token: refuses to start
        const env = { ...process.env, HOST: '0.0.0.0', PORT: '0', MCP_AUTH_TOKEN: '' }
        await expect(
          run('node', ['build/index.js'], { cwd: dir, env, timeout: 10_000 })
        ).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('MCP_AUTH_TOKEN') })
        args.push(`http://localhost:${port}/mcp`, 'secret')
      }

      const { stdout } = await run('node', args, { cwd: dir, timeout: 30_000 })
      const result = JSON.parse(stdout)

      expect(result.tools).toEqual([
        ['search_users', 'Finds "users" */ by\nquery'],
        ['search_users_2', 'Same name'],
        ['ask_model', 'Uses sampling'],
        ['ask_form', 'Uses a form'],
        ['ask_url', 'Uses a URL'],
      ])
      expect(result.properties).toEqual(['query', 'max-results', 'class', 'tags'])
      expect(result.search.isError).toBeFalsy()
      expect(result.invalid.isError).toBe(true)
      for (const reply of [result.form, result.link, result.sampling]) {
        expect(reply.isError, JSON.stringify(reply)).toBeFalsy()
      }
      expect(result.seenA).toEqual(['sampling'])
      expect(result.seenB).toEqual(['elicit:form', 'elicit:url'])
      expect(result.resource.contents[0].mimeType).toBe('application/json')
      expect(result.prompt.messages[0].content.text).toBe('Review code')
    },
    180_000
  )
})
