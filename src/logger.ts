export interface LogEntry {
  ts: string;
  line: string;
}

const buffer: LogEntry[] = [];
const MAX = 800;

/** Append a line to the in-memory activity log (shown in the UI) and the console. */
export function logLine(line: string): void {
  buffer.push({ ts: new Date().toISOString(), line });
  if (buffer.length > MAX) buffer.splice(0, buffer.length - MAX);
  console.log(line);
}

export function getLogs(): LogEntry[] {
  return buffer;
}
