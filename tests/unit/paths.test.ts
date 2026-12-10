import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseRange } from '../../src/main/services/httpRange'
import { PathEscapeError, resolveInside, sanitizeFileName, toPortableRelative } from '../../src/main/services/paths'
import { relativePathSchema } from '../../src/shared/schemas/project'

describe('resolveInside', () => {
  const root = '/data/projects'
  it('resolves nested relative paths', () => {
    expect(resolveInside(root, 'abc/images/x.png')).toBe(path.resolve('/data/projects/abc/images/x.png'))
  })
  it.each(['../secret', 'abc/../../etc/passwd', '/etc/passwd', 'C:/Windows', '', '.', 'abc/..'])('rejects %s', (p) => {
    expect(() => resolveInside(root, p)).toThrow(PathEscapeError)
  })
  it('does not confuse sibling prefixes', () => {
    expect(() => resolveInside(root, '../projects-evil/x')).toThrow(PathEscapeError)
  })
})

describe('toPortableRelative', () => {
  it('returns posix relative paths', () => {
    expect(toPortableRelative('/a/b', '/a/b/c/d.png')).toBe('c/d.png')
  })
  it('rejects paths outside root', () => {
    expect(() => toPortableRelative('/a/b', '/a/x.png')).toThrow(PathEscapeError)
  })
})

describe('relativePathSchema', () => {
  it('accepts relative paths and rejects traversal or absolute ones', () => {
    expect(relativePathSchema.safeParse('images/original/a.png').success).toBe(true)
    expect(relativePathSchema.safeParse('../a.png').success).toBe(false)
    expect(relativePathSchema.safeParse('/a.png').success).toBe(false)
    expect(relativePathSchema.safeParse('a\\..\\..\\b').success).toBe(false)
  })
})

describe('sanitizeFileName', () => {
  it('keeps extension and strips unsafe characters', () => {
    expect(sanitizeFileName('Cabaña lluviosa (v2).PNG')).toBe('Cabana-lluviosa-v2.png')
    expect(sanitizeFileName('../../evil.png')).toBe('evil.png')
    expect(sanitizeFileName('***.jpg')).toBe('file.jpg')
  })
})

describe('parseRange', () => {
  it('parses byte ranges', () => {
    expect(parseRange(null, 100)).toBeNull()
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 })
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 })
    expect(parseRange('bytes=100-', 100)).toBe('invalid')
    expect(parseRange('items=0-1', 100)).toBe('invalid')
  })
})
