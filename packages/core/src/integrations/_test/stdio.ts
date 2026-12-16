import { PassThrough } from 'node:stream';

/** A JSON-RPC message the server wrote, as far as the tests read it. */
interface Reply {
  id?: number;
  result: { isError?: boolean };
  error?: unknown;
}

export interface StdioPair {
  /** What the server reads. */
  stdin: PassThrough;
  /** What the server writes. */
  stdout: PassThrough;
  /** Sends one JSON-RPC message, from outside any async context the server was started in. */
  send(message: Record<string, unknown>): void;
  /** The next message the server wrote. */
  next(): Promise<Reply>;
}

/** The two ends of a stdio connection, as lines of JSON. */
export function stdioPair(): StdioPair {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const queue: Reply[] = [];
  const waiting: ((message: Reply) => void)[] = [];
  let buffer = '';

  stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();

    for (let end = buffer.indexOf('\n'); end !== -1; end = buffer.indexOf('\n')) {
      const message = JSON.parse(buffer.slice(0, end)) as Reply;

      buffer = buffer.slice(end + 1);

      const resolve = waiting.shift();

      if (resolve === undefined) queue.push(message);
      else resolve(message);
    }
  });

  return {
    stdin,
    stdout,
    send(message) {
      setImmediate(() => stdin.write(`${JSON.stringify(message)}\n`));
    },
    next() {
      return new Promise((resolve) => {
        const message = queue.shift();

        if (message === undefined) waiting.push(resolve);
        else resolve(message);
      });
    },
  };
}
