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
