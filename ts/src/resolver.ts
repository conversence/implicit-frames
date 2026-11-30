import type { NamedNode, Quad } from "@rdfjs/types";
import type { Store } from "n3";

/** Fetches what is stored about a subject (a record, or a subframe IRI). */
export interface Resolver {
  describe(subject: NamedNode): Promise<Quad[]>;
}

/** Resolver over an in-memory N3 store. */
export class StoreResolver implements Resolver {
  readonly store: Store;
  constructor(store: Store) {
    this.store = store;
  }
  async describe(subject: NamedNode): Promise<Quad[]> {
    return this.store.getQuads(subject, null, null, null);
  }
}
