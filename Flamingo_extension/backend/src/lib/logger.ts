// A tiny structured logger. One place decides the format, so every line is
// consistent and timestamped — enough for this service without a dependency.

type Sink = (...args: unknown[]) => void;

function emit(sink: Sink, level: string, args: unknown[]): void {
  sink(`[${new Date().toISOString()}] ${level}`, ...args);
}

export const log = {
  info: (...args: unknown[]) => emit(console.log, 'INFO ', args),
  warn: (...args: unknown[]) => emit(console.warn, 'WARN ', args),
  error: (...args: unknown[]) => emit(console.error, 'ERROR', args),
};
