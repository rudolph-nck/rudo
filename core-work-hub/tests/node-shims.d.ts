// Minimal types for the Node built-ins a few tests use (the app itself never runs in Node).
declare module 'node:child_process' {
  export function execFileSync(file: string, args: string[], opts: { encoding: 'utf8' }): string;
}
