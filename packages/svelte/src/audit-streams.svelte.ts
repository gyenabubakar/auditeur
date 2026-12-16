import type {
  AuditStreamsSource,
  CreateStreamInputValue,
  StreamDTO,
  StreamTestResult,
  StreamUpdateInput,
} from 'auditeur';
import { errorOf } from './error.js';

/**
 * The state of the stream management screen. Each action reloads or replaces the stream it
 * changed. A failed action keeps its error in `error` and returns `undefined`, so a form can
 * show it.
 */
export class AuditStreamsState {
  readonly source: AuditStreamsSource;
  streams = $state.raw<StreamDTO[]>([]);
  loading = $state(false);
  loaded = $state(false);
  error = $state.raw<Error | null>(null);
  /** Where `error` came from: a stream's id, `'new'` for a create, or `null` for the list. */
  failedOn = $state<string | null>(null);
  /** The ids of the streams an action is running on, with `'new'` while a stream is created. */
  busy = $state.raw<readonly string[]>([]);
  /** The last test result of each stream, by id. */
  tests = $state.raw<Record<string, StreamTestResult>>({});

  constructor(source: AuditStreamsSource) {
    this.source = source;
  }

  async refresh(): Promise<void> {
    this.loading = true;
    this.error = null;

    try {
      this.streams = await this.source.list();
    } catch (error) {
      this.error = errorOf(error);
      this.failedOn = null;
    } finally {
      this.loading = false;
      this.loaded = true;
    }
  }

  create(input: CreateStreamInputValue): Promise<StreamDTO | undefined> {
    return this.#run('new', async () => {
      const stream = await this.source.create(input);

      this.streams = [...this.streams, stream];
      return stream;
    });
  }

  update(id: string, input: StreamUpdateInput): Promise<StreamDTO | undefined> {
    return this.#run(id, async () => {
      const stream = await this.source.update(id, input);

      this.#replace(stream);
      return stream;
    });
  }

  pause(id: string): Promise<boolean | undefined> {
    return this.#run(id, async () => {
      await this.source.pause(id);
      await this.#reload();
      return true;
    });
  }

  resume(id: string): Promise<boolean | undefined> {
    return this.#run(id, async () => {
      await this.source.resume(id);
      await this.#reload();
      return true;
    });
  }

  remove(id: string): Promise<boolean | undefined> {
    return this.#run(id, async () => {
      await this.source.remove(id);
      this.streams = this.streams.filter((stream) => stream.streamId !== id);
      return true;
    });
  }

  /** Sends one sample entry. A failed send is a result with `ok: false`, not an error. */
  test(id: string): Promise<StreamTestResult | undefined> {
    return this.#run(id, async () => {
      const result = await this.source.test(id);

      this.tests = { ...this.tests, [id]: result };
      return result;
    });
  }

  async #reload(): Promise<void> {
    this.streams = await this.source.list();
  }

  #replace(stream: StreamDTO): void {
    this.streams = this.streams.map((old) => (old.streamId === stream.streamId ? stream : old));
  }

  async #run<T>(id: string, action: () => Promise<T>): Promise<T | undefined> {
    this.busy = [...this.busy, id];
    this.error = null;

    try {
      return await action();
    } catch (error) {
      this.error = errorOf(error);
      this.failedOn = id;
      return undefined;
    } finally {
      const index = this.busy.indexOf(id);

      this.busy = this.busy.filter((_, at) => at !== index);
    }
  }
}
