#!/usr/bin/env node
// Test double for `codex`: mimics the JSONL protocol observed with codex-cli 0.163.
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const mode = process.env.FAKE_CODEX_MODE ?? 'ok'
const home = process.env.CODEX_HOME
if (args[0] === '--version') {
  console.log('codex-cli 0.163.0')
  process.exit(0)
}
if (args[0] === 'features') {
  console.log('image_generation                         stable             true')
  process.exit(0)
}
if (args[0] !== 'exec') process.exit(2)
if (process.env.FAKE_ARGS_FILE) fs.writeFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify(args))
const n = Number(/exactly (\d+)/.exec(args.at(-1) ?? '')?.[1] ?? 1)
const thread = `thread-${process.pid}`
const emit = (e) => process.stdout.write(`${JSON.stringify(e)}\n`)
emit({ type: 'thread.started', thread_id: thread })
emit({ type: 'turn.started' })
if (mode === 'hang') setInterval(() => undefined, 1000)
else if (mode === 'fail') {
  emit({ type: 'turn.failed', error: { message: 'usage limit reached' } })
  process.stderr.write('Error: usage limit reached\n')
  process.exit(1)
} else {
  const dir = path.join(home, 'generated_images', thread)
  fs.mkdirSync(dir, { recursive: true })
  if (mode === 'ok') {
    for (let i = 0; i < n; i++) fs.copyFileSync(process.env.FAKE_IMAGE, path.join(dir, `exec-${i}.png`))
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored')
  }
  emit({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: path.join(dir, 'exec-0.png') } })
  emit({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } })
}
