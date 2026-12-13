// Older Node runtimes can still collect these tests and skip the SQLite cases
// locally. CI must exercise those cases.
export function loadTestSqlite<Db>() {
  const sqlite = (
    process as unknown as {
      getBuiltinModule?: (
        id: string
      ) => { DatabaseSync: new (path: string) => Db } | undefined
    }
  ).getBuiltinModule?.('node:sqlite')
  if (!sqlite && process.env.CI)
    throw new Error('node:sqlite is missing: the D1 suites would be skipped')
  return sqlite
}
