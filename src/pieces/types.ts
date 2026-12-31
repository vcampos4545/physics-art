/** A piece of the series: a self-contained artwork mounted into the page. */
export interface PieceDefinition {
  /** URL id, e.g. ?piece=fluid */
  id: string;
  title: string;
  description: string;
  mount(root: HTMLElement, params: URLSearchParams): PieceInstance;
}

export interface PieceInstance {
  dispose(): void;
}

declare global {
  interface Window {
    /** Debug handle for the running piece (its stats, settings and panel). */
    __physicsArt?: { piece: object; panel: object | null };
  }
}
