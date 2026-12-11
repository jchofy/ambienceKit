import fs from 'node:fs'
import path from 'node:path'

const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:Bearer|bearer)\s+[A-Za-z0-9._~+/=-]{12,}/g,
  /("?(?:access_token|refresh_token|id_token|api_key|apikey|token|password|secret)"?\s*[:=]\s*)("[^"]*"|[^\s,}]+)/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
]

/** Strips anything that looks like a credential before it reaches disk or the UI. */
export function redactSecrets(text: string): string {
  let out = text
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, prefix?: string) =>
      typeof prefix === 'string' && match.startsWith(prefix) ? `${prefix}[REDACTED]` : '[REDACTED]',
    )
  }
  return out
}

type Level = 'debug' | 'info' | 'warn' | 'error'

export class Logger {
  private dir: string | null = null

  setDirectory(dir: string): void {
    this.dir = dir
    fs.mkdirSync(dir, { recursive: true })
  }

  get directory(): string | null {
    return this.dir
  }

  debug(scope: string, message: string, extra?: unknown): void {
    this.write('debug', scope, message, extra)
  }
  info(scope: string, message: string, extra?: unknown): void {
    this.write('info', scope, message, extra)
  }
  warn(scope: string, message: string, extra?: unknown): void {
    this.write('warn', scope, message, extra)
  }
  error(scope: string, message: string, extra?: unknown): void {
    this.write('error', scope, message, extra)
  }

  private write(level: Level, scope: string, message: string, extra?: unknown): void {
    const ts = new Date().toISOString()
    const detail =
      extra === undefined ? '' : ` ${extra instanceof Error ? (extra.stack ?? extra.message) : JSON.stringify(extra)}`
    const line = redactSecrets(`${ts} [${level}] [${scope}] ${message}${detail}`)
    if (level === 'error') console.error(line)
    else if (level !== 'debug') console.log(line)
    if (!this.dir) return
    const file = path.join(this.dir, `ambience-${ts.slice(0, 10)}.log`)
    fs.appendFile(file, `${line}\n`, () => undefined)
  }
}

export const logger = new Logger()
