import { expect, it } from 'vitest'
import { parseRepositoryUrl, repositoryHost, DEFAULT_REPOSITORY_URL } from '../src/source.ts'

it('uses the public GitHub repository by default and rejects unconfigured self-hosted origins including gitlab.example.com', () => {
  expect(DEFAULT_REPOSITORY_URL).toBe('https://github.com/shamcleren/dsh-plugins')
  expect(() => parseRepositoryUrl('https://gitlab.example.com/shamcleren/dsh-plugin')).toThrow(/self-hosted GitLab/)
  try {
    parseRepositoryUrl('https://gitlab.example.com/shamcleren/dsh-plugin')
    expect.unreachable()
  } catch (error) {
    expect(error).toMatchObject({ code: 'source-untrusted' })
  }
  expect(repositoryHost('https://gitlab.example.com/shamcleren/dsh-plugin')).toBeUndefined()

  const origin = 'https://code.company.example/'
  expect(parseRepositoryUrl(origin + 'team/plugins.git', origin)).toMatchObject({ host: 'gongfeng', baseUrl: origin, repository: 'team/plugins' })
  expect(repositoryHost(origin + 'team/plugins', origin)).toBe('gongfeng')
  expect(() => parseRepositoryUrl('https://other.company.example/team/plugins', origin)).toThrow()
  expect(() => parseRepositoryUrl(origin + 'team/plugins')).toThrow()
})

it.each(['https://code.company.example/team/plugins', ' https://code.company.example/team/plugins.git/ '])('normalizes one configured self-hosted GitLab repository URL: %s', value => {
  const origin = 'https://code.company.example/'
  expect(parseRepositoryUrl(value, origin)).toEqual({
    host: 'gongfeng',
    baseUrl: origin,
    repository: 'team/plugins',
    repositoryUrl: 'https://code.company.example/team/plugins',
  })
})

it.each(['https://github.com/shamcleren/dsh-plugins', ' https://github.com/shamcleren/dsh-plugins.git/ '])('normalizes one GitHub repository URL: %s', value => {
  expect(parseRepositoryUrl(value)).toEqual({
    host: 'github',
    baseUrl: 'https://github.com/',
    repository: 'shamcleren/dsh-plugins',
    repositoryUrl: 'https://github.com/shamcleren/dsh-plugins',
  })
})

it.each([
  'http://code.company.example/a/b',
  'https://other.example/a/b',
  'https://code.company.example.evil.test/a/b',
  'https://user:secret@code.company.example/a/b',
  'https://code.company.example:444/a/b',
  'https://code.company.example/a/b?ref=main',
  'https://code.company.example/a/b#readme',
  'https://code.company.example/a/../b/c',
  'https://code.company.example/a/%2e%2e/b',
  'https://code.company.example/a',
  'git@code.company.example:a/b.git',
  'https://github.com/only-owner',
  'https://github.com/owner/repo/tree/main',
  'https://gist.github.com/owner/repo',
])('rejects unsupported or unsafe repository address: %s', value => {
  expect(() => parseRepositoryUrl(value, 'https://code.company.example/')).toThrow()
})
